// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { HTTPFacilitatorClient, type FacilitatorClient } from "@x402/core/server";
import { logger } from "./logger";

/** `/verify` is read-only, so it gives up quickly and tries the next peer. */
export const FACILITATOR_VERIFY_TIMEOUT_MS = 4_000;
/** `/settle` waits longer so a valid Base confirmation is not cut off. */
export const FACILITATOR_SETTLE_TIMEOUT_MS = 15_000;
export const FACILITATOR_COOLDOWN_MS = 30_000;

export type FacilitatorName = "cdp" | "payai" | "custom" | "x402.org";

export type FacilitatorPeer = {
  name: FacilitatorName;
  config: NonNullable<ConstructorParameters<typeof HTTPFacilitatorClient>[0]>;
};

export type FacilitatorRouterOptions = {
  /** True for network, timeout, HTTP 408/429/5xx; false for payment verdicts. */
  isTransient: (error: unknown) => boolean;
  describe: (error: unknown) => { httpStatus?: number; errName: string };
  settleTimeoutMs?: number;
  verifyTimeoutMs?: number;
  cooldownMs?: number;
  now?: () => number;
};

/** HTTP 401/403 means the facilitator refused our own credentials before it
 * looked at the payment, so it says nothing about the buyer or the chain. */
const isAuthStatus = (status: number | undefined): boolean =>
  status === 401 || status === 403;

/** Marks an error thrown by a facilitator's settle call as indeterminate unless
 * it is an explicit 4xx rejection that names no transaction. The SDK later
 * wraps a 2xx `success: false` verdict in its own error, which stays unmarked. */
export function markUncertainSettlement(error: unknown): unknown {
  if (!error || typeof error !== "object") return error;
  const { statusCode, errorReason, transaction } = error as {
    statusCode?: number;
    errorReason?: unknown;
    transaction?: unknown;
  };
  const rejected =
    Boolean(errorReason) &&
    !transaction &&
    typeof statusCode === "number" &&
    statusCode >= 400 &&
    statusCode < 500 &&
    !isAuthStatus(statusCode) &&
    statusCode !== 408 &&
    statusCode !== 429;
  if (!rejected) Object.assign(error, { settlementUncertain: true });
  return error;
}

/** Failure raised while building auth headers, i.e. before anything was sent. */
class FacilitatorAuthError extends Error {
  constructor() {
    super("Facilitator authentication could not be prepared");
    this.name = "FacilitatorAuthError";
  }
}

const NEVER_CONNECTED_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "UND_ERR_CONNECT_TIMEOUT",
]);

function causeCode(error: unknown): string {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === "string" ? cause.code : "";
}

/**
 * Ordered failover across facilitators. `/verify` is read-only, so any
 * transient failure moves to the next peer. `/settle` moves funds: it moves on
 * only when nothing can have been submitted (never connected, HTTP 401/403/429, or a
 * 502/503 settlement answer that carries an empty transaction). A timeout or
 * any other 5xx after sending is indeterminate and is never replayed.
 * A payment rejection is final on both.
 */
export function createFacilitatorRouter(
  peers: readonly FacilitatorPeer[],
  options: FacilitatorRouterOptions,
): FacilitatorClient {
  const now = options.now ?? Date.now;
  const cooldownMs = options.cooldownMs ?? FACILITATOR_COOLDOWN_MS;
  const entries = peers.map(({ name, config }) => {
    const createAuthHeaders = config.createAuthHeaders;
    const guarded = {
      ...config,
      ...(createAuthHeaders
        ? {
            createAuthHeaders: async () => {
              try {
                return await createAuthHeaders();
              } catch {
                throw new FacilitatorAuthError();
              }
            },
          }
        : {}),
    };
    return {
      name,
      coolUntil: 0,
      verifier: new HTTPFacilitatorClient({
        ...guarded,
        timeoutMs: options.verifyTimeoutMs ?? FACILITATOR_VERIFY_TIMEOUT_MS,
      }),
      settler: new HTTPFacilitatorClient({
        ...guarded,
        timeoutMs: options.settleTimeoutMs ?? FACILITATOR_SETTLE_TIMEOUT_MS,
      }),
    };
  });
  type Entry = (typeof entries)[number];
  const verifiedBy = new WeakMap<object, Entry>();

  /** Healthy peers in configured order; cooling peers go last, not away. */
  const ordered = (preferred?: Entry): Entry[] => {
    const at = now();
    const rank = (entry: Entry) =>
      entry.coolUntil > at ? 2 : entry === preferred ? 0 : 1;
    return [...entries].sort((a, b) => rank(a) - rank(b));
  };

  const isAuthRejection = (error: unknown): boolean =>
    isAuthStatus(options.describe(error).httpStatus) &&
    !(error as { transaction?: unknown }).transaction;

  async function attempt<T>(
    operation: "verify" | "settle" | "supported",
    order: Entry[],
    call: (entry: Entry) => Promise<T>,
    mayFailOver: (error: unknown) => boolean,
  ): Promise<{ value: T; entry: Entry }> {
    let lastError: unknown;
    for (const entry of order) {
      try {
        const value = await call(entry);
        entry.coolUntil = 0;
        return { value, entry };
      } catch (error) {
        lastError = error;
        const authRejected = isAuthRejection(error);
        const unhealthy =
          authRejected ||
          error instanceof FacilitatorAuthError ||
          options.isTransient(error);
        if (unhealthy) entry.coolUntil = now() + cooldownMs;
        const failOver = mayFailOver(error);
        const { errName, httpStatus } = options.describe(error);
        // Names and status only: error messages can echo upstream bodies.
        logger.warn(
          { facilitator: entry.name, operation, errName, httpStatus, failOver },
          authRejected
            ? "x402 facilitator rejected our credentials; check its API key configuration"
            : "x402 facilitator attempt failed",
        );
        if (!failOver) break;
      }
    }
    throw lastError;
  }

  const readOnlyFailover = (error: unknown) =>
    error instanceof FacilitatorAuthError ||
    isAuthRejection(error) ||
    options.isTransient(error);
  const settleFailover = (error: unknown) => {
    if (error instanceof FacilitatorAuthError || isAuthRejection(error)) return true;
    if (NEVER_CONNECTED_CODES.has(causeCode(error))) return true;
    const { httpStatus } = options.describe(error);
    if (httpStatus === 429) return true;
    // A bare gateway 502/503 may follow a broadcast; require the facilitator's
    // own statement that no transaction exists.
    return (
      (httpStatus === 502 || httpStatus === 503) &&
      (error as { transaction?: unknown }).transaction === ""
    );
  };

  return {
    async verify(payload, requirements) {
      const { value, entry } = await attempt(
        "verify",
        ordered(),
        (peer) => peer.verifier.verify(payload, requirements),
        readOnlyFailover,
      );
      verifiedBy.set(payload, entry);
      return value;
    },
    async settle(payload, requirements) {
      try {
        const { value } = await attempt(
          "settle",
          ordered(verifiedBy.get(payload)),
          (peer) => peer.settler.settle(payload, requirements),
          settleFailover,
        );
        return value;
      } catch (error) {
        throw markUncertainSettlement(error);
      }
    },
    async getSupported() {
      const { value } = await attempt(
        "supported",
        ordered(),
        (peer) => peer.verifier.getSupported(),
        () => true,
      );
      return value;
    },
  };
}
