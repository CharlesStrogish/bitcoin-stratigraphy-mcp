#!/usr/bin/env node
// Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
// Dual-licensed under AGPLv3 and Commercial terms.
//
// Operator-only CLI seeder for PB-6 Global Public MCP Drift Stratum.
// Zero SSRF on public API routes: all outbound network fetches live exclusively here.
// Zero payload custody & zero PII: persists only canonical hashes, tool counts,
// binary unicode-smuggling boolean flags, and RFC 6962 leaf hashes.

import dns from "node:dns/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tsImport } from "tsx/esm/api";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
export const DEFAULT_STRATUM_LOG_PATH = path.join(
  REPO_ROOT,
  "artifacts/api-server/src/data/public-mcp-stratum.jsonl",
);

const REQUEST_TIMEOUT_MS = 6_000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_CONCURRENCY = 5;
const REGISTRY_BASE_URL =
  "https://registry.modelcontextprotocol.io/v0/servers?limit=100";
const MAX_REGISTRY_PAGES = 5;
const USER_AGENT =
  "bitcoinstratigraphy-stratum-auditor/1.0.0 (+https://bitcoinstratigraphy.com)";

/** Vetted public unauthenticated remote MCP endpoints (probed live; skipped if auth/unreachable). */
export const VETTED_PUBLIC_SEEDS = [
  { server_id: "com.deepwiki/mcp", canonical_url: "https://mcp.deepwiki.com/mcp" },
  { server_id: "com.context7/mcp", canonical_url: "https://mcp.context7.com/mcp" },
  { server_id: "com.cloudflare.docs/mcp", canonical_url: "https://docs.mcp.cloudflare.com/mcp" },
  { server_id: "org.mcpservers.fetch/mcp", canonical_url: "https://remote.mcpservers.org/fetch/mcp" },
  { server_id: "org.mcpservers.sequentialthinking/mcp", canonical_url: "https://remote.mcpservers.org/sequentialthinking/mcp" },
  { server_id: "io.gitmcp/docs", canonical_url: "https://gitmcp.io/docs" },
  { server_id: "dev.svelte/mcp", canonical_url: "https://mcp.svelte.dev/mcp" },
  { server_id: "com.microsoft.learn/mcp", canonical_url: "https://learn.microsoft.com/api/mcp" },
  { server_id: "ai.exa/mcp", canonical_url: "https://mcp.exa.ai/mcp" },
  { server_id: "ai.semgrep/mcp", canonical_url: "https://mcp.semgrep.ai/mcp" },
  { server_id: "co.huggingface/mcp", canonical_url: "https://huggingface.co/mcp" },
  { server_id: "com.astro.docs/mcp", canonical_url: "https://mcp.docs.astro.build/mcp" },
  { server_id: "com.prisma/mcp", canonical_url: "https://mcp.prisma.io/mcp" },
  { server_id: "com.coinbase.docs/mcp", canonical_url: "https://docs.cdp.coinbase.com/mcp" },
  { server_id: "com.vercel.docs/mcp", canonical_url: "https://mcp.vercel.com" },
  { server_id: "dev.nextjs/mcp", canonical_url: "https://nextjs.org/mcp" },
  { server_id: "io.modelcontextprotocol.everything/mcp", canonical_url: "https://remote.mcpservers.org/everything/mcp" },
  { server_id: "com.aws.knowledge/mcp", canonical_url: "https://knowledge-mcp.global.api.aws" },
];

const PRIVATE_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".lan",
  ".home",
  ".corp",
  ".arpa",
];

/** Strict IPv4/IPv6 private, loopback, link-local, CGNAT, ULA, and reserved range classifier. */
export function isPrivateIpAddress(rawIp) {
  if (typeof rawIp !== "string" || !rawIp.trim()) return true;
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const ipVersion = net.isIP(ip);
  if (ipVersion === 0) return true;

  if (ipVersion === 4) {
    const parts = ip.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
    if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
    if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    if (a >= 224) return true; // multicast + reserved + broadcast
    return false;
  }

  // IPv6
  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length);
    if (net.isIP(mapped) === 4) return isPrivateIpAddress(mapped);
    return true;
  }
  const firstHextet = Number.parseInt(ip.split(":")[0] || "0", 16);
  if (!Number.isFinite(firstHextet)) return true;
  if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (firstHextet === 0x0000) return true; // unspecified / deprecated
  if (ip.startsWith("2001:db8:")) return true; // documentation
  return false;
}

/**
 * Static SSRF URL validator (before DNS resolution):
 * HTTPS only, no credentials/query/hash, no raw IPs, no private/local hostnames.
 */
export function validatePublicHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    return { ok: false, reason: "not_a_string" };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 256 || /[\s\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, reason: "invalid_characters_or_length" };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "malformed_url" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "https_required" };
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, reason: "credentials_query_or_hash_forbidden" };
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || !host.includes(".")) {
    return { ok: false, reason: "non_public_hostname" };
  }
  if (
    host === "localhost" ||
    PRIVATE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    return { ok: false, reason: "private_hostname_forbidden" };
  }
  if (net.isIP(host) !== 0 || /^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    return { ok: false, reason: "raw_ip_forbidden" };
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  const portPart = parsed.port ? `:${parsed.port}` : "";
  return {
    ok: true,
    hostname: host,
    canonical_url: `https://${host}${portPart}${cleanPath}`,
  };
}

/** Full SSRF check: static URL validation + DNS lookup rejecting any private/reserved IP. */
export async function validatePublicHttpsUrlWithDns(rawUrl) {
  const staticCheck = validatePublicHttpsUrl(rawUrl);
  if (!staticCheck.ok) return staticCheck;
  try {
    const records = await dns.lookup(staticCheck.hostname, { all: true });
    if (!records || records.length === 0) {
      return { ok: false, reason: "dns_no_records" };
    }
    for (const rec of records) {
      if (isPrivateIpAddress(rec.address)) {
        return { ok: false, reason: `private_dns_ip:${rec.address}` };
      }
    }
    return staticCheck;
  } catch {
    return { ok: false, reason: "dns_lookup_failed" };
  }
}

/**
 * Parse BOTH plain application/json JSON-RPC responses AND Streamable HTTP SSE
 * responses (`event: message` / `data: {...}` lines).
 */
export function parseMcpJsonOrSseResponse(rawText, contentType = "") {
  if (typeof rawText !== "string") return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Attempt direct JSON first unless explicitly event-stream
  if (!contentType.toLowerCase().includes("text/event-stream")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // Fall through to SSE parser in case server omitted text/event-stream header
    }
  }

  // Parse SSE blocks: accumulate multi-line `data:` per event and return the first JSON-RPC object
  // preferring one containing `result` (or `error` if no result arrives).
  const blocks = trimmed.split(/\r?\n\r?\n/);
  let fallbackErrorObj = null;
  for (const block of blocks) {
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") continue;
    try {
      const parsed = JSON.parse(payload);
      if (parsed && typeof parsed === "object") {
        if ("result" in parsed) return parsed;
        if ("error" in parsed && !fallbackErrorObj) fallbackErrorObj = parsed;
      }
    } catch {
      // Ignore non-JSON SSE control frames
    }
  }
  return fallbackErrorObj;
}

/** Read response text safely with a strict byte ceiling (512 KB). */
async function readBoundedText(response, maxBytes = MAX_RESPONSE_BYTES) {
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error("response_exceeds_max_bytes");
  }
  if (!response.body) {
    const txt = await response.text();
    if (Buffer.byteLength(txt, "utf8") > maxBytes) {
      throw new Error("response_exceeds_max_bytes");
    }
    return txt;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("response_exceeds_max_bytes");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

async function postMcpRpc(url, rpcBody, sessionId = null) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "User-Agent": USER_AGENT,
  };
  if (sessionId) {
    headers["Mcp-Session-Id"] = sessionId;
  }
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(rpcBody),
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const newSessionId = res.headers.get("mcp-session-id") || sessionId;
  const contentType = res.headers.get("content-type") || "";
  if (res.status === 401 || res.status === 403) {
    return { status: res.status, authRequired: true, json: null, sessionId: newSessionId };
  }
  let text = "";
  try {
    text = await readBoundedText(res);
  } catch (err) {
    return { status: res.status, error: err.message, json: null, sessionId: newSessionId };
  }
  const json = parseMcpJsonOrSseResponse(text, contentType);
  return { status: res.status, authRequired: false, json, sessionId: newSessionId };
}

function isValidToolsArray(tools) {
  return (
    Array.isArray(tools) &&
    tools.length >= 1 &&
    tools.length <= 256 &&
    tools.every(
      (t) =>
        t !== null &&
        typeof t === "object" &&
        !Array.isArray(t) &&
        typeof t.name === "string" &&
        t.name.trim().length > 0,
    )
  );
}

/**
 * Probe a single public HTTPS MCP endpoint using protocol-compliant JSON-RPC:
 * 1) Direct tools/list
 * 2) If session init is required, initialize (2025-03-26 -> 2024-11-05) + Mcp-Session-Id + tools/list
 */
async function probeRemoteMcpServer(candidate) {
  const ssrf = await validatePublicHttpsUrlWithDns(candidate.canonical_url);
  if (!ssrf.ok) {
    return { ok: false, category: "ssrf_rejected", reason: ssrf.reason, candidate };
  }
  const url = ssrf.canonical_url;

  try {
    // Attempt 1: direct tools/list
    const direct = await postMcpRpc(url, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    });
    if (direct.authRequired) {
      return { ok: false, category: "auth_required", reason: `http_${direct.status}`, candidate };
    }
    if (direct.status === 200 && isValidToolsArray(direct.json?.result?.tools)) {
      return { ok: true, canonical_url: url, tools: direct.json.result.tools, candidate };
    }

    // Attempt 2: MCP session initialize handshake
    for (const protocolVersion of ["2025-03-26", "2024-11-05"]) {
      const initRes = await postMcpRpc(url, {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion,
          capabilities: {},
          clientInfo: {
            name: "bitcoinstratigraphy-stratum-auditor",
            version: "1.0.0",
          },
        },
      });
      if (initRes.authRequired) {
        return { ok: false, category: "auth_required", reason: `http_${initRes.status}`, candidate };
      }
      if (initRes.status !== 200 || !initRes.json?.result) continue;

      const listRes = await postMcpRpc(
        url,
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {},
        },
        initRes.sessionId,
      );
      if (listRes.authRequired) {
        return { ok: false, category: "auth_required", reason: `http_${listRes.status}`, candidate };
      }
      if (listRes.status === 200 && isValidToolsArray(listRes.json?.result?.tools)) {
        return { ok: true, canonical_url: url, tools: listRes.json.result.tools, candidate };
      }
    }

    return {
      ok: false,
      category: "invalid_or_unreachable",
      reason: `http_${direct.status}`,
      candidate,
    };
  } catch (err) {
    const msg = err?.name === "TimeoutError" ? "timeout" : (err?.message ?? "fetch_error");
    return { ok: false, category: "timeout_or_error", reason: msg, candidate };
  }
}

function normalizeServerId(rawName, canonicalUrl) {
  if (typeof rawName === "string") {
    const cleaned = rawName.trim().toLowerCase().replace(/\/+$/, "");
    if (
      cleaned.includes(".") &&
      /^[a-z0-9][a-z0-9._/-]{1,254}[a-z0-9]$/.test(cleaned) &&
      !cleaned.includes("..")
    ) {
      return cleaned;
    }
  }
  const parsed = new URL(canonicalUrl);
  const reversed = parsed.hostname.toLowerCase().split(".").reverse().join(".");
  const pathSeg = parsed.pathname.replace(/^\/+|\/+$/g, "") || "mcp";
  const candidate = `${reversed}/${pathSeg}`.replace(/[^a-z0-9._/-]/g, "-");
  return candidate.replace(/^-+|-+$/g, "");
}

/** Query the Official MCP Registry (up to 5 pages) for unauthenticated public HTTPS remote servers. */
async function discoverFromOfficialRegistry() {
  const discovered = [];
  let cursor = null;
  for (let page = 0; page < MAX_REGISTRY_PAGES; page++) {
    const pageUrl = cursor
      ? `${REGISTRY_BASE_URL}&cursor=${encodeURIComponent(cursor)}`
      : REGISTRY_BASE_URL;
    try {
      const res = await fetch(pageUrl, {
        headers: { Accept: "application/json", "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) break;
      const data = await res.json();
      const servers = Array.isArray(data?.servers) ? data.servers : [];
      for (const item of servers) {
        const srv = item?.server ?? item;
        if (!srv || typeof srv !== "object") continue;
        const remotes = Array.isArray(srv.remotes) ? srv.remotes : [];
        for (const remote of remotes) {
          if (!remote || typeof remote !== "object") continue;
          const rType = String(remote.type ?? "").toLowerCase();
          if (rType && !["streamable-http", "http", "sse"].includes(rType)) continue;
          // Skip remotes explicitly requiring auth headers
          const headers = Array.isArray(remote.headers) ? remote.headers : [];
          const hasRequiredAuthHeader = headers.some(
            (h) => h && (h.isRequired === true || h.isSecret === true),
          );
          if (hasRequiredAuthHeader) continue;
          const rawUrl = remote.url;
          const check = validatePublicHttpsUrl(rawUrl);
          if (!check.ok) continue;
          if (check.hostname === "bitcoinstratigraphy.com") continue;
          discovered.push({
            server_id: normalizeServerId(srv.name, check.canonical_url),
            canonical_url: check.canonical_url,
            source: "official_registry",
          });
        }
      }
      const nextCursor = data?.metadata?.nextCursor;
      if (!nextCursor || typeof nextCursor !== "string") break;
      cursor = nextCursor;
    } catch {
      break;
    }
  }
  return discovered;
}

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runWorker = async () => {
    while (true) {
      const current = nextIdx++;
      if (current >= items.length) return;
      results[current] = await worker(items[current], current);
    }
  };
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => runWorker(),
  );
  await Promise.all(workers);
  return results;
}

function parseCliArgs(argv) {
  let dryRun = false;
  let maxServers = 50;
  let logPath = DEFAULT_STRATUM_LOG_PATH;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--max-servers" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 500) {
        maxServers = parsed;
      }
    } else if (arg === "--log-path" && argv[i + 1]) {
      logPath = path.resolve(argv[++i]);
    }
  }
  return { dryRun, maxServers, logPath };
}

async function main() {
  const { dryRun, maxServers, logPath } = parseCliArgs(process.argv.slice(2));
  const [{ buildGuardManifest }, { McpDriftStratumStore, detectUnicodeSmuggling }] =
    await Promise.all([
      tsImport(
        "../artifacts/api-server/src/lib/rug-pull-guard.ts",
        import.meta.url,
      ),
      tsImport(
        "../artifacts/api-server/src/lib/mcp-drift-stratum.ts",
        import.meta.url,
      ),
    ]);

  console.log(
    `[stratum-seeder] Discovering public unauthenticated MCP servers (dryRun=${dryRun}, maxServers=${maxServers})...`,
  );

  const registryCandidates = await discoverFromOfficialRegistry();
  const dedupedByUrl = new Map();
  const seenServerIds = new Set(["com.bitcoinstratigraphy/mcp"]);
  for (const seed of VETTED_PUBLIC_SEEDS) {
    const check = validatePublicHttpsUrl(seed.canonical_url);
    if (
      check.ok &&
      !dedupedByUrl.has(check.canonical_url) &&
      !seenServerIds.has(seed.server_id)
    ) {
      dedupedByUrl.set(check.canonical_url, {
        server_id: seed.server_id,
        canonical_url: check.canonical_url,
        source: "vetted_seed",
      });
      seenServerIds.add(seed.server_id);
    }
  }
  for (const cand of registryCandidates) {
    if (
      !dedupedByUrl.has(cand.canonical_url) &&
      !seenServerIds.has(cand.server_id)
    ) {
      dedupedByUrl.set(cand.canonical_url, cand);
      seenServerIds.add(cand.server_id);
    }
  }

  const allCandidates = Array.from(dedupedByUrl.values());
  console.log(
    `[stratum-seeder] Probing ${allCandidates.length} deduplicated public HTTPS candidates (vetted=${VETTED_PUBLIC_SEEDS.length}, registry=${registryCandidates.length}, concurrency=${MAX_CONCURRENCY})...`,
  );

  const probeResults = await runWithConcurrency(
    allCandidates,
    MAX_CONCURRENCY,
    probeRemoteMcpServer,
  );

  const counts = {
    probed: allCandidates.length,
    succeeded: 0,
    auth_required: 0,
    timeout_or_error: 0,
    invalid_or_unreachable: 0,
    ssrf_rejected: 0,
    manifest_rejected: 0,
  };

  const validSnapshots = [];
  for (const res of probeResults) {
    if (!res.ok) {
      counts[res.category] = (counts[res.category] ?? 0) + 1;
      continue;
    }
    if (validSnapshots.length >= maxServers) continue;
    try {
      const manifest = buildGuardManifest(res.tools);
      const unicodeSmuggling =
        detectUnicodeSmuggling(res.tools) || manifest.warnings.length > 0;
      const threatCodes = unicodeSmuggling
        ? ["OWASP-ASI04", "MITRE-ATLAS-AML.T0110"]
        : [];
      validSnapshots.push({
        server_id: res.candidate.server_id,
        canonical_url: res.canonical_url,
        manifest_sha256: manifest.manifest_sha256,
        tool_count: manifest.tool_count,
        unicode_smuggling_detected: unicodeSmuggling,
        threat_codes: threatCodes,
      });
      counts.succeeded++;
    } catch {
      counts.manifest_rejected++;
    }
  }

  // Deterministic ordering by server_id so first-time seeding is reproducible
  validSnapshots.sort((a, b) => a.server_id.localeCompare(b.server_id));

  let store = null;
  const actions = { appended_new: 0, verified_unchanged: 0, appended_drift: 0 };
  if (!dryRun) {
    store = new McpDriftStratumStore(logPath);
    for (const snap of validSnapshots) {
      const res = store.upsertSeededPublicServer(snap);
      actions[res.action]++;
    }
  }

  console.log("\n=== Public MCP Drift Stratum Seeder Summary ===");
  console.log(
    `Probed: ${counts.probed} | Anchored/Verified: ${counts.succeeded} | Auth-skipped: ${counts.auth_required} | Timeouts/Errors: ${counts.timeout_or_error} | Invalid/Unreachable: ${counts.invalid_or_unreachable} | SSRF-rejected: ${counts.ssrf_rejected} | Manifest-rejected: ${counts.manifest_rejected}`,
  );
  if (!dryRun && store) {
    const stats = store.getTreeStats();
    console.log(
      `Ledger actions: appended_new=${actions.appended_new}, verified_unchanged=${actions.verified_unchanged}, appended_drift=${actions.appended_drift}`,
    );
    console.log(
      `Ledger stats: tracked_public_servers=${stats.tracked_public_servers}, stratum_log_length=${stats.stratum_log_length}, total_drift_transitions=${stats.total_drift_transitions}`,
    );
    console.log(`Genesis leaf (index 0): ${stats.genesis_leaf_sha256}`);
    console.log(`Stratum Merkle root:    ${stats.stratum_merkle_root_sha256}`);
  }
  console.log("\nAnchored / Verified Public MCP Servers:");
  for (const snap of validSnapshots) {
    console.log(
      `  - ${snap.server_id} (${snap.canonical_url}) | tools=${snap.tool_count} | unicode_smuggling=${snap.unicode_smuggling_detected} | sha256=${snap.manifest_sha256.slice(0, 16)}...`,
    );
  }
}

const isDirectExecution =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  main().catch((err) => {
    console.error("[stratum-seeder] Fatal error:", err);
    process.exit(1);
  });
}
