// Copyright (c) 2026 Charles R. Strogish. AGPL-3.0-only / Commercial.
import { BrevoClient } from "@getbrevo/brevo";

export const ENTERPRISE_SENDER = "licensing@bitcoinstratigraphy.com";
export const ENTERPRISE_SUBJECT =
  "Your Bitcoin Stratigraphy $500 Universal Prepaid Pass";

export function enterpriseEmailBody(pass: string): string {
  return `Hello,

Your $500 payment has cleared. It bought a 365-day Universal Prepaid Pass with a $500.00 balance (500,000,000 micro-USD).

Your pass: ${pass}

Where it works:
- Paid MCP tools at https://bitcoinstratigraphy.com/mcp (each call is debited at the current BTC spot value of the tool's sat price)
- The 7 paid REST guard routes ($0.005 to $0.018 per call)
- POST https://bitcoinstratigraphy.com/api/scanner ($4.50 per scan)

How to send it, for both MCP and REST:
Authorization: Bearer <pass>
or
X-BS-Pass: <pass>

Every successful pass call returns X-BS-Pass-Remaining-Micro-USD and X-BS-Pass-Expires-At. Request-rate limits still apply. MCP batch and pipeline methods do not accept the pass.

Treat the pass like cash: anyone who has it can spend it. If it leaks, reply to this email.

The service provides cryptographic telemetry, verification receipts and technical guardrails AS-IS, with no legal or regulatory compliance warranty.

Charles Strogish
BitcoinStratigraphy.com`;
}

export type EnterpriseMailer = (
  recipient: string,
  macaroon: string,
  deliveryId: string,
) => Promise<string>;

export type BrevoProxy = (
  path: string,
  options: { method: string; headers: Record<string, string>; body: string },
) => Promise<Response>;

/** No SDK retries: a lost send response must be reconciled, not blindly resent. */
export function createEnterpriseMailer(options: {
  apiKey?: string;
  fetcher?: typeof fetch;
  proxy?: BrevoProxy;
}): EnterpriseMailer {
  if (!options.apiKey && !options.proxy)
    throw new Error("Brevo configuration unavailable");
  const managedFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (
      url.origin !== "https://api.brevo.com" ||
      url.pathname !== "/v3/smtp/email" ||
      url.search ||
      init?.method?.toUpperCase() !== "POST" ||
      typeof init.body !== "string"
    ) {
      throw new Error("Unexpected Brevo request");
    }
    // The connector base already includes /v3. Never forward SDK credentials.
    // Its proxy cannot cancel an accepted send: bound our wait and retain the
    // existing durable 'sending' state on an uncertain outcome.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        options.proxy!("/smtp/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: init.body,
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error("Brevo delivery outcome unknown")),
            10_000,
          );
          timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  const brevo = new BrevoClient({
    timeoutInSeconds: 10,
    maxRetries: 0,
    ...(options.proxy
      ? { auth: false, fetch: managedFetch }
      : {
          apiKey: options.apiKey,
          ...(options.fetcher ? { fetch: options.fetcher } : {}),
        }),
  });
  return async (recipient, macaroon, deliveryId) => {
    const response = await brevo.transactionalEmails.sendTransacEmail({
      sender: { email: ENTERPRISE_SENDER },
      replyTo: { email: ENTERPRISE_SENDER },
      to: [{ email: recipient }],
      subject: ENTERPRISE_SUBJECT,
      textContent: enterpriseEmailBody(macaroon),
      // Provider deduplication supplements, but does not replace, durable state.
      headers: { idempotencyKey: deliveryId },
    });
    if (!response.messageId) throw new Error("Brevo acceptance unconfirmed");
    return response.messageId;
  };
}
