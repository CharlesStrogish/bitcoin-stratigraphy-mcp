// Copyright (c) 2026 Charles R. Strogish.
// Licensed under the MIT License.
// Strictly opt-in live x402 witness wedge (@bitcoinstratigraphy/verify/live).
// NEVER imported by src/core.ts so offline verification remains 100% network-free.
import {
  verifyAnyArtifact,
  type VerificationKeyOptions,
  type VerifyAnyArtifactResult,
} from "./core.js";

export type LiveWitnessEndpoint =
  | "/api/v1/guard/preflight/seal"
  | "/api/v1/witness/mandate/seal";

export interface PreparedWitnessRequest {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

export function prepareX402WitnessRequest(options: {
  baseUrl?: string;
  endpoint: LiveWitnessEndpoint;
  payload: Record<string, unknown>;
  idempotencyKey?: string;
  paymentSignature?: string;
}): PreparedWitnessRequest {
  const origin = (options.baseUrl ?? "https://bitcoinstratigraphy.com").replace(
    /\/+$/,
    "",
  );
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (options.idempotencyKey) {
    headers["Idempotency-Key"] = options.idempotencyKey;
  }
  if (options.paymentSignature) {
    headers["PAYMENT-SIGNATURE"] = options.paymentSignature;
  }
  return {
    url: `${origin}${options.endpoint}`,
    method: "POST",
    headers,
    body: JSON.stringify(options.payload),
  };
}

export type LiveWitnessInvocationResult =
  | {
      status: 402;
      payment_required: Record<string, unknown> | null;
      body: unknown;
    }
  | {
      status: 200;
      response: unknown;
      verification: VerifyAnyArtifactResult | null;
    }
  | {
      status: number;
      body: unknown;
    };

export async function invokeLiveWitness(options: {
  baseUrl?: string;
  endpoint: LiveWitnessEndpoint;
  payload: Record<string, unknown>;
  paymentSignature?: string;
  idempotencyKey?: string;
  verificationKeys?: VerificationKeyOptions;
  fetchImpl?: typeof fetch;
}): Promise<LiveWitnessInvocationResult> {
  const req = prepareX402WitnessRequest(options);
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  if (typeof doFetch !== "function") {
    throw new Error("fetch implementation is required for opt-in live witness");
  }
  const res = await doFetch(req.url, {
    method: req.method,
    headers: req.headers,
    body: req.body,
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep raw text
  }
  if (res.status === 402) {
    const rawHeader = res.headers.get("payment-required");
    let decoded: Record<string, unknown> | null = null;
    if (rawHeader) {
      try {
        decoded = JSON.parse(atob(rawHeader)) as Record<string, unknown>;
      } catch {
        decoded = null;
      }
    }
    return { status: 402, payment_required: decoded, body };
  }
  if (res.status === 200) {
    const verification = options.verificationKeys
      ? await verifyAnyArtifact(body, options.verificationKeys)
      : null;
    return { status: 200, response: body, verification };
  }
  return { status: res.status, body };
}
