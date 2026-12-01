// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
import { fetchCurrentBitcoinTip, type BitcoinTip } from "./epistemicGrounding";
import {
  BITCOIN_ANCHOR_SOURCE,
  degradedBitcoinAnchor,
  type BitcoinTimeAnchor,
} from "../lib/daily-grounding-beacon";

/** Reuse the existing mainnet tip reader; resolve time for that exact hash.
 * One in-flight lookup per process, bounded reads, and 60s success/failure TTL.
 * Never reuse an expired successful anchor after an upstream failure.
 */
export function createDailyGroundingAnchorReader(
  options: {
    readTip?: () => Promise<BitcoinTip>;
    fetchImpl?: typeof fetch;
    now?: () => number;
  } = {},
): () => Promise<BitcoinTimeAnchor> {
  const now = options.now ?? Date.now;
  let cached: BitcoinTimeAnchor | undefined;
  let expiresAt = 0;
  let pending: Promise<BitcoinTimeAnchor> | undefined;
  const read = async (): Promise<BitcoinTimeAnchor> => {
    try {
      const tip = await (options.readTip ?? fetchCurrentBitcoinTip)();
      if (
        !Number.isSafeInteger(tip.height) ||
        tip.height <= 0 ||
        !/^[a-f0-9]{64}$/.test(tip.hash) ||
        tip.source !== BITCOIN_ANCHOR_SOURCE
      )
        throw new Error("Invalid Bitcoin tip");
      const response = await (options.fetchImpl ?? fetch)(
        `${BITCOIN_ANCHOR_SOURCE}/block/${tip.hash}`,
        {
          signal: AbortSignal.timeout(5_000),
          headers: { accept: "application/json" },
        },
      );
      if (
        !response.ok ||
        Number(response.headers.get("content-length")) > 4096 ||
        !response.body
      ) {
        await response.body?.cancel();
        throw new Error("Bitcoin block details unavailable");
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 4096) throw new Error("Bitcoin block details too large");
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      const block = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (
        block.id !== tip.hash ||
        block.height !== tip.height ||
        !Number.isSafeInteger(block.timestamp) ||
        block.timestamp <= 0 ||
        block.timestamp * 1000 > now() + 2 * 60 * 60_000
      )
        throw new Error("Inconsistent Bitcoin block details");
      return {
        status: "anchored",
        network: "bitcoin-mainnet",
        height: tip.height,
        block_hash: tip.hash,
        block_time_utc: new Date(block.timestamp * 1000).toISOString(),
        source: BITCOIN_ANCHOR_SOURCE,
      };
    } catch {
      return degradedBitcoinAnchor();
    }
  };
  return async () => {
    if (cached && now() < expiresAt) return { ...cached };
    if (!pending) {
      pending = read()
        .then((anchor) => {
          cached = anchor;
          expiresAt = now() + 60_000;
          return anchor;
        })
        .finally(() => {
          pending = undefined;
        });
    }
    return { ...(await pending) };
  };
}
