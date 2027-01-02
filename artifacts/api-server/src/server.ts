// Application startup, bundled as dist/server.mjs. The bootstrap entry
// (index.ts) imports this module only after the HTTP port is bound, so the
// cost of evaluating the application never leaves the port closed.
import type { StartupServer } from "./lib/startup-server";
import app, { escrowRecovery, provenanceAnchoring } from "./app";
import { logger } from "./lib/logger";
import { startInvoicePowCleanup } from "./lib/postgres-invoice-pow-store";
import { startFiatMintWorker } from "./services/fiatMintRuntime";
import { startNostrHeartbeat } from "./lib/nostr-heartbeat";
import { startNip90Dvm } from "./services/dvm";
import { albySettlementMode } from "./services/settlement/alby";
import { logWaiverSettlementStatus } from "./services/btcAddressDeriver";
import { isProductionClearing, loadProductionClearingKeys } from "./services/clearingKeys";
import {
  prewarmZkVerifier,
  shutdownZkVerifier,
} from "./services/zkProofService";

const ZK_PREWARM_TIMEOUT_MS = 60_000;
// The verifier warm-up runs on the verifier worker thread, but starting the
// worker and building its curve still costs CPU on a freshly booted machine.
// It runs at 2.5 minutes: after the OpenTimestamps CLI warm-up (90 seconds)
// and before the first stamp (5 minutes), so the three never overlap.
const ZK_PREWARM_DELAY_MS = 150 * 1_000;

const milliseconds = (value: number) => Number(value.toFixed(3));

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      timer.unref();
    }),
  ]).finally(() => clearTimeout(timer));
}

export function startApplication({
  startup,
  port,
  portBoundMs,
}: {
  startup: StartupServer;
  port: number;
  /** Milliseconds from process start until the port accepted connections. */
  portBoundMs: number;
}): void {
  logWaiverSettlementStatus(logger);
  // A self-hosted image without the proving key skips this boot check; any
  // clearing use still loads the keys and fails closed.
  if (isProductionClearing() && process.env.CLEARING_GENESIS !== "off") {
    const keys = loadProductionClearingKeys();
    logger.info(
      { verificationKeyId: keys.verificationKeyId, scheme: keys.scheme, payoutAvailable: false },
      "Genesis production clearing verifier ready",
    );
  }
  const applicationLoadedMs = performance.now();
  let stopping = false;
  let stopDvm: (() => Promise<void>) | undefined;
  let stopHeartbeat: (() => Promise<void>) | undefined;
  let stopAnchoring: (() => void) | undefined;
  let zkWarmupTimer: NodeJS.Timeout | undefined;
  const stopInvoicePowCleanup = startInvoicePowCleanup();
  const stopFiatMintWorker = startFiatMintWorker();

  // Escrow routes wait on this gate and answer 503 until the durable ledger
  // has been recovered; every other route is served as soon as it attaches.
  const firstRecovery = escrowRecovery.start();
  startup.attach(app);
  logger.info(
    {
      port,
      portBoundMs: milliseconds(portBoundMs),
      applicationLoadedMs: milliseconds(applicationLoadedMs),
    },
    "Server listening",
  );
  if (albySettlementMode() === "standby") {
    logger.warn(
      { settlementProvider: "alby", mode: "standby" },
      "Alby settlement fallback is in standby mode; set ALBY_NWC_URI to enable live failover",
    );
  }

  // Self-hosted deployments opt out of publishing to public Nostr relays.
  const publishToNostr = process.env.NOSTR_PUBLISHING !== "off";
  const heartbeatStartup = (publishToNostr ? startNostrHeartbeat() : Promise.resolve(async () => {}))
    .then(async (stop) => {
      if (stopping) {
        await stop();
        return;
      }
      stopHeartbeat = stop;
    })
    .catch((error) => {
      logger.warn({ err: error }, "Nostr heartbeat startup failed");
    });
  const dvmStartup = (publishToNostr ? startNip90Dvm() : Promise.resolve(async () => {}))
    .then(async (stop) => {
      if (stopping) {
        await stop();
        return;
      }
      stopDvm = stop;
    })
    .catch((error) => {
      logger.error({ err: error }, "NIP-90 DVM startup failed");
    });

  async function warmZkVerifier(): Promise<void> {
    if (stopping) return;
    const warmupStartedAt = performance.now();
    try {
      await withTimeout(
        prewarmZkVerifier(),
        ZK_PREWARM_TIMEOUT_MS,
        `zk verifier warm-up exceeded ${ZK_PREWARM_TIMEOUT_MS} ms`,
      );
      logger.info(
        { durationMs: milliseconds(performance.now() - warmupStartedAt) },
        "zk verifier pre-warmed",
      );
    } catch (error) {
      logger.warn(
        { err: error },
        "zk verifier warm-up failed; proofs are still verified on demand",
      );
    }
  }

  // Background work is scheduled only after the first recovery attempt, so it
  // never competes with it, and it is staggered once the boot has settled:
  // OpenTimestamps CLI warm-up at 90 seconds, zk verifier warm-up at 2.5
  // minutes, first stamp at 5 minutes. Until the warm-ups run, or if they
  // fail, the CLI and the verifier simply start on demand.
  void firstRecovery
    .then(() => {
      if (stopping) return;
      stopAnchoring = provenanceAnchoring.start();
      zkWarmupTimer = setTimeout(() => {
        zkWarmupTimer = undefined;
        void warmZkVerifier();
      }, ZK_PREWARM_DELAY_MS);
      zkWarmupTimer.unref();
    })
    .catch((error) => {
      logger.error({ err: error }, "Background startup tasks failed");
    });

  async function stopServer(signal: string) {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, "Stopping server");
    escrowRecovery.stop();
    stopAnchoring?.();
    clearTimeout(zkWarmupTimer);
    await stopInvoicePowCleanup();
    stopFiatMintWorker();
    await Promise.all([dvmStartup, heartbeatStartup]);
    await stopHeartbeat?.();
    await stopDvm?.();
    await new Promise<void>((resolve) => startup.server.close(() => resolve()));
    await shutdownZkVerifier();
  }

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      void stopServer(signal)
        .then(() => process.exit(0))
        .catch((error) => {
          logger.error({ err: error }, "Server shutdown failed");
          process.exit(1);
        });
    });
  }
}
