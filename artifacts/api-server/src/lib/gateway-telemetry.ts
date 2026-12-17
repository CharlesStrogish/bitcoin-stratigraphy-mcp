// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import type { RequestHandler } from "express";

export interface GatewayRouteCounters {
  total_requests: number;
  status_200: number;
  status_402: number;
  status_409: number;
  status_4xx: number;
  status_5xx: number;
  x402_v2_header_requests: number;
  x402_v1_header_requests: number;
  idempotency_replays: number;
  idempotency_conflicts: number;
  sample_route_hits: number;
  aws_billing_x402_quotes: number;
  aws_billing_x402_attempts: number;
  circle_batch_quotes: number;
  circle_batch_attempts: number;
  causal_chained_calls: number;
  yield_receipts_issued: number;
  yield_receipts_eligible: number;
  yield_receipts_ineligible: number;
  mandate_witness_seals: number;
  mandate_counterparty_verified: number;
  stratum_drift_queries: number;
  stratum_observations_recorded: number;
  stratum_drift_transitions_detected: number;
}

export interface GatewayTelemetrySnapshot {
  ok: true;
  pii_collected: false;
  payload_custody: false;
  process_started_at: string;
  totals: GatewayRouteCounters;
  routes: Record<string, GatewayRouteCounters>;
}

const KNOWN_ROUTES = [
  "/api/v1/guard/context/verify",
  "/api/v1/guard/context/sample",
  "/api/v1/guard/manifest/pin",
  "/api/v1/guard/manifest/verify",
  "/api/v1/guard/pqc/attest",
  "/api/v1/guard/preflight/seal",
  "/api/v1/witness/mandate/seal",
  "/api/v1/stratum/head",
  "/api/v1/stratum/drift/query",
  "/api/v1/billing/aws-x402/quote",
  "/api/v1/settlement/circle-batch/quote",
  "/api/v1/settlement/circle-batch/status",
  "/.well-known/x402.json",
  "/.well-known/paycheck.json",
  "/.well-known/agent-card.json",
  "/.well-known/covenant.json",
  "/.well-known/covenant-rules.json",
] as const;

function emptyCounters(): GatewayRouteCounters {
  return {
    total_requests: 0,
    status_200: 0,
    status_402: 0,
    status_409: 0,
    status_4xx: 0,
    status_5xx: 0,
    x402_v2_header_requests: 0,
    x402_v1_header_requests: 0,
    idempotency_replays: 0,
    idempotency_conflicts: 0,
    sample_route_hits: 0,
    aws_billing_x402_quotes: 0,
    aws_billing_x402_attempts: 0,
    circle_batch_quotes: 0,
    circle_batch_attempts: 0,
    causal_chained_calls: 0,
    yield_receipts_issued: 0,
    yield_receipts_eligible: 0,
    yield_receipts_ineligible: 0,
    mandate_witness_seals: 0,
    mandate_counterparty_verified: 0,
    stratum_drift_queries: 0,
    stratum_observations_recorded: 0,
    stratum_drift_transitions_detected: 0,
  };
}

class ZeroPiiGatewayTelemetry {
  private readonly startedAt = new Date().toISOString();
  private readonly routes = new Map<string, GatewayRouteCounters>();

  constructor() {
    for (const route of KNOWN_ROUTES) {
      this.routes.set(route, emptyCounters());
    }
  }

  private bucket(routePath: string): GatewayRouteCounters {
    let entry = this.routes.get(routePath);
    if (!entry) {
      entry = emptyCounters();
      this.routes.set(routePath, entry);
    }
    return entry;
  }

  recordResponseStatus(routePath: string, statusCode: number): void {
    const entry = this.bucket(routePath);
    entry.total_requests += 1;
    if (statusCode === 200) {
      entry.status_200 += 1;
    } else if (statusCode === 402) {
      entry.status_402 += 1;
      entry.status_4xx += 1;
    } else if (statusCode === 409) {
      entry.status_409 += 1;
      entry.status_4xx += 1;
    } else if (statusCode >= 400 && statusCode < 500) {
      entry.status_4xx += 1;
    } else if (statusCode >= 500) {
      entry.status_5xx += 1;
    }
  }

  recordX402Header(routePath: string, version: "v1" | "v2"): void {
    const entry = this.bucket(routePath);
    if (version === "v2") entry.x402_v2_header_requests += 1;
    else entry.x402_v1_header_requests += 1;
  }

  recordIdempotencyReplay(routePath: string): void {
    this.bucket(routePath).idempotency_replays += 1;
  }

  recordIdempotencyConflict(routePath: string): void {
    this.bucket(routePath).idempotency_conflicts += 1;
  }

  recordSampleRouteHit(routePath = "/api/v1/guard/context/sample"): void {
    this.bucket(routePath).sample_route_hits += 1;
  }

  recordAwsBillingQuote(routePath = "/api/v1/billing/aws-x402/quote"): void {
    this.bucket(routePath).aws_billing_x402_quotes += 1;
  }

  recordAwsBillingAttempt(routePath: string): void {
    this.bucket(routePath).aws_billing_x402_attempts += 1;
  }

  recordCircleBatchQuote(
    routePath = "/api/v1/settlement/circle-batch/quote",
  ): void {
    this.bucket(routePath).circle_batch_quotes += 1;
  }

  recordCircleBatchAttempt(routePath: string): void {
    this.bucket(routePath).circle_batch_attempts += 1;
  }

  recordCausalChainedCall(routePath: string): void {
    this.bucket(routePath).causal_chained_calls += 1;
  }

  recordYieldReceipt(routePath: string, eligible: boolean): void {
    const entry = this.bucket(routePath);
    entry.yield_receipts_issued += 1;
    if (eligible) entry.yield_receipts_eligible += 1;
    else entry.yield_receipts_ineligible += 1;
  }

  recordMandateWitnessSeal(
    counterpartyVerified: boolean,
    routePath = "/api/v1/witness/mandate/seal",
  ): void {
    const entry = this.bucket(routePath);
    entry.mandate_witness_seals += 1;
    if (counterpartyVerified) entry.mandate_counterparty_verified += 1;
  }

  recordStratumEvent(
    event: {
      query?: boolean;
      observationRecorded?: boolean;
      driftTransitionDetected?: boolean;
    },
    routePath = "/api/v1/stratum/drift/query",
  ): void {
    const entry = this.bucket(routePath);
    if (event.query) entry.stratum_drift_queries += 1;
    if (event.observationRecorded) entry.stratum_observations_recorded += 1;
    if (event.driftTransitionDetected) entry.stratum_drift_transitions_detected += 1;
  }

  snapshot(): GatewayTelemetrySnapshot {
    const totals = emptyCounters();
    const routes: Record<string, GatewayRouteCounters> = {};
    for (const [routePath, counters] of this.routes.entries()) {
      routes[routePath] = { ...counters };
      totals.total_requests += counters.total_requests;
      totals.status_200 += counters.status_200;
      totals.status_402 += counters.status_402;
      totals.status_409 += counters.status_409;
      totals.status_4xx += counters.status_4xx;
      totals.status_5xx += counters.status_5xx;
      totals.x402_v2_header_requests += counters.x402_v2_header_requests;
      totals.x402_v1_header_requests += counters.x402_v1_header_requests;
      totals.idempotency_replays += counters.idempotency_replays;
      totals.idempotency_conflicts += counters.idempotency_conflicts;
      totals.sample_route_hits += counters.sample_route_hits;
      totals.aws_billing_x402_quotes += counters.aws_billing_x402_quotes;
      totals.aws_billing_x402_attempts += counters.aws_billing_x402_attempts;
      totals.circle_batch_quotes += counters.circle_batch_quotes;
      totals.circle_batch_attempts += counters.circle_batch_attempts;
      totals.causal_chained_calls += counters.causal_chained_calls;
      totals.yield_receipts_issued += counters.yield_receipts_issued;
      totals.yield_receipts_eligible += counters.yield_receipts_eligible;
      totals.yield_receipts_ineligible += counters.yield_receipts_ineligible;
      totals.mandate_witness_seals += counters.mandate_witness_seals;
      totals.mandate_counterparty_verified += counters.mandate_counterparty_verified;
      totals.stratum_drift_queries += counters.stratum_drift_queries;
      totals.stratum_observations_recorded += counters.stratum_observations_recorded;
      totals.stratum_drift_transitions_detected += counters.stratum_drift_transitions_detected;
    }
    return {
      ok: true,
      pii_collected: false,
      payload_custody: false,
      process_started_at: this.startedAt,
      totals,
      routes,
    };
  }

  resetForTesting(): void {
    this.routes.clear();
    for (const route of KNOWN_ROUTES) {
      this.routes.set(route, emptyCounters());
    }
  }
}

const TELEMETRY_SINGLETON_KEY = Symbol.for(
  "bitcoin-stratigraphy.gateway-telemetry.v1",
);

const globalStore = globalThis as Record<symbol, ZeroPiiGatewayTelemetry | undefined>;
export const gatewayTelemetry: ZeroPiiGatewayTelemetry =
  globalStore[TELEMETRY_SINGLETON_KEY] ??
  (globalStore[TELEMETRY_SINGLETON_KEY] = new ZeroPiiGatewayTelemetry());

/**
 * Zero-PII per-route status counter middleware. Never reads or stores request
 * bodies, client IP addresses, auth headers, wallets, or any PII.
 */
export function createGatewayTelemetryMiddleware(
  routePath: string,
): RequestHandler {
  return (_req, res, next) => {
    res.once("finish", () => {
      gatewayTelemetry.recordResponseStatus(routePath, res.statusCode);
    });
    next();
  };
}
