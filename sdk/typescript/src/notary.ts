// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import {
  canonicalJson,
  sha256,
  verifyHandshake,
  type TrustOptions,
  type VerifiedHandshake,
} from "./trust.js";
import { withInvoicePow } from "./invoice-pow.js";

export interface L402NextAction {
  schema_version: "1.0";
  action: "pay_l402_invoice";
  protocol: "L402";
  payment: {
    method: "lightning_bolt11";
    invoice: string;
    payment_hash: string;
    macaroon: string;
  };
  retry: {
    method: string;
    path: string;
    auth_header: "Authorization";
    auth_scheme: "L402";
    auth_format: "L402 <macaroon>:<preimage_hex>";
    persist_preimage_before_retry: true;
  };
}
export interface HandshakeOptions extends Omit<
  TrustOptions,
  "baseUrl" | "fetcher"
> {
  enforceHandshake?: boolean;
  l402Token?: string;
  payInvoice?: (
    bolt11: string,
    nextAction?: L402NextAction,
  ) => Promise<string | { preimage: string } | { payment_preimage: string }>;
  persistPreimage?: (
    paymentHash: string,
    preimage: string,
  ) => void | Promise<void>;
  onPreimage?: (paymentHash: string, preimage: string) => void | Promise<void>;
}
export function parseNextAction(
  data: any,
  challenge: { macaroon: string; invoice: string; payment_hash: string },
  url: string,
  method: string,
): L402NextAction | undefined {
  const action = data?.next_action ?? data?.error?.data?.next_action;
  if (action === undefined) return undefined; // Legacy L402 servers remain supported.
  if (
    action?.schema_version !== "1.0" ||
    action.action !== "pay_l402_invoice" ||
    action.protocol !== "L402" ||
    action.payment?.method !== "lightning_bolt11" ||
    action.payment.invoice !== challenge.invoice ||
    action.payment.macaroon !== challenge.macaroon ||
    action.payment.payment_hash !== challenge.payment_hash ||
    action.retry?.method !== method ||
    action.retry.path !== new URL(url).pathname ||
    action.retry.auth_header !== "Authorization" ||
    action.retry.auth_scheme !== "L402" ||
    action.retry.auth_format !== "L402 <macaroon>:<preimage_hex>" ||
    action.retry.persist_preimage_before_retry !== true
  )
    throw new Error(
      "Conflicting deterministic L402 next_action; no payment attempted",
    );
  return action;
}
export async function persistProof(
  options: HandshakeOptions,
  hash: string,
  preimage: string,
): Promise<void> {
  await options.persistPreimage?.(hash, preimage);
  if (options.onPreimage !== options.persistPreimage)
    await options.onPreimage?.(hash, preimage);
}
/** An existing-package convenience client; only a local digest leaves this API. */
export class NotaryClient {
  private handshake?: Promise<VerifiedHandshake>;
  private readonly payments = new Map<
    string,
    { binding: string; proof: Promise<string> }
  >();
  private id = 0;
  private readonly url: string;
  private readonly fetcher: typeof fetch;
  constructor(
    private readonly options: HandshakeOptions & {
      baseUrl?: string;
      fetcher?: typeof fetch;
    } = {},
  ) {
    this.fetcher = withInvoicePow(options.fetcher ?? globalThis.fetch, sha256);
    const base = new URL(options.baseUrl ?? "https://bitcoinstratigraphy.com");
    if (
      !["https:", "http:"].includes(base.protocol) ||
      base.username ||
      base.password
    )
      throw new Error("Invalid notary origin");
    this.url = new URL("/mcp", base.origin).href;
    if (
      options.l402Token !== undefined &&
      !/^[^\s:]+:[0-9a-fA-F]{64}$/.test(options.l402Token)
    )
      throw new Error("l402Token must be <macaroon>:<32-byte-hex-preimage>");
  }
  verifyHandshake(): Promise<VerifiedHandshake> {
    return (this.handshake ??= verifyHandshake({
      ...this.options,
      baseUrl: this.url,
    }));
  }
  async notarize(
    payload: unknown,
    { label }: { label?: string } = {},
  ): Promise<{
    result: unknown;
    payloadSha256: string;
    localLabel?: string;
  }> {
    const hash = sha256(canonicalJson(payload));
    if (this.options.enforceHandshake !== false) await this.verifyHandshake();
    const id = ++this.id;
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "proof.notarize", arguments: { hash } },
    });
    const send = (token?: string) =>
      this.fetcher(this.url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 65_000),
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "MCP-Protocol-Version": "2026-07-28",
          "Mcp-Method": "tools/call",
          "Mcp-Name": "proof.notarize",
          ...(token ? { Authorization: `L402 ${token}` } : {}),
        },
        body,
      });
    let response = await send(this.options.l402Token);
    if (response.status === 402) {
      if (this.options.l402Token)
        throw new Error(
          "Preconfigured L402 token rejected; not paying automatically",
        );
      const header =
        /^L402\s+macaroon="([^"\r\n]+)",\s*invoice="([^"\r\n]+)"$/i.exec(
          response.headers.get("WWW-Authenticate") ?? "",
        );
      const data = (await response.json()) as any;
      const challenge = data?.error?.data ?? data;
      if (
        !header ||
        challenge.macaroon !== header[1] ||
        challenge.invoice !== header[2] ||
        !challenge.invoice.startsWith("ln") ||
        !/^[0-9a-fA-F]{64}$/.test(challenge.payment_hash)
      )
        throw new Error("Invalid or conflicting L402 challenge");
      const action = parseNextAction(data, challenge, this.url, "POST");
      if (!this.options.payInvoice)
        throw new Error(
          "L402 requires payInvoice or a preconfigured l402Token",
        );
      const hash = challenge.payment_hash.toLowerCase();
      const binding = JSON.stringify([challenge.invoice, challenge.macaroon]);
      let prior = this.payments.get(hash);
      if (prior && prior.binding !== binding)
        throw new Error("Payment hash rebound to a different invoice");
      if (!prior) {
        const proof = Promise.resolve().then(async () => {
          const paid = await this.options.payInvoice!(
            challenge.invoice,
            action,
          );
          const preimage =
            typeof paid === "string"
              ? paid
              : "preimage" in paid
                ? paid.preimage
                : paid.payment_preimage;
          if (
            !/^[0-9a-fA-F]{64}$/.test(preimage) ||
            sha256(Buffer.from(preimage, "hex")) !== hash
          )
            throw new Error(
              "Payment preimage does not match the challenged hash",
            );
          await persistProof(this.options, hash, preimage.toLowerCase());
          return preimage.toLowerCase();
        });
        prior = { binding, proof };
        this.payments.set(hash, prior);
      }
      response = await send(`${challenge.macaroon}:${await prior.proof}`);
      if (response.status === 402)
        throw new Error("L402 retry rejected; not paying again");
    }
    if (!response.ok) throw new Error(`MCP HTTP ${response.status}`);
    const rpc = (await response.json()) as any;
    if (
      rpc.jsonrpc !== "2.0" ||
      rpc.id !== id ||
      rpc.error ||
      !rpc.result ||
      rpc.result.isError
    )
      throw new Error("Notarization RPC failed");
    return {
      result: rpc.result.structuredContent ?? rpc.result,
      payloadSha256: hash,
      ...(label === undefined ? {} : { localLabel: label }),
    };
  }
}
