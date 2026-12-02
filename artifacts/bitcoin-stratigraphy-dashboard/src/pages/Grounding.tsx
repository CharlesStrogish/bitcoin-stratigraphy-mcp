// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, FlaskConical, Loader2, RefreshCw, ShieldCheck, Upload, X } from "lucide-react";
import { CopyTextButton } from "@/components/command-center/copy-text-button";
import {
  verifySignedArtifactOffline,
  type ArtifactVerificationResult,
} from "@/lib/grounding-verifier";
import "@/components/command-center/command-center.css";
import "./grounding.css";
import { DISCOVERY, SNIP_BEACON, SNIP_DISCOVERY, SNIP_INSTALL } from "./grounding-content";

const BASE = import.meta.env.BASE_URL;
const FETCH_TIMEOUT_MS = 12_000;

/* ---------- guards: never coerce objects/undefined into text ---------- */
type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const scalar = (v: unknown): string | null =>
  typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "boolean" ? (v ? "true" : "false") : null;
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const truncHash = (h: string) => (h.length > 22 ? `${h.slice(0, 10)}…${h.slice(-10)}` : h);
const sf = (r: ArtifactVerificationResult | null, k: string) => (r ? scalar(r.summaryFields[k]) : null);

/* ---------- live fetch ---------- */
type Slot<T> = { state: "loading" } | { state: "ok"; value: T } | { state: "error"; reason: string };
type Live = { beacon: Slot<string>; skills: Slot<string>; skill: Slot<string>; jwks: Slot<string> };
const LOADING: Live = { beacon: { state: "loading" }, skills: { state: "loading" }, skill: { state: "loading" }, jwks: { state: "loading" } };

async function getText(path: string, signal: AbortSignal, json: boolean): Promise<Slot<string>> {
  try {
    const res = await fetch(`${BASE}${path}`, {
      method: "GET",
      cache: "no-store",
      signal,
      credentials: "same-origin",
      mode: "same-origin",
      redirect: "error",
      headers: { Accept: json ? "application/json" : "text/markdown, text/plain" },
    });
    if (!res.ok) return { state: "error", reason: `HTTP ${res.status}` };
    const text = await res.text();
    if (json) {
      try {
        if (!isRec(JSON.parse(text))) return { state: "error", reason: "Response is not a JSON object" };
      } catch {
        return { state: "error", reason: "Response is not valid JSON" };
      }
    }
    return { state: "ok", value: text };
  } catch (e) {
    return { state: "error", reason: signal.aborted ? "Timed out or cancelled" : e instanceof Error ? e.message : "Network error" };
  }
}

function pretty(text: string): string {
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}

function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function Badge({ tone, children, testId }: { tone: "ok" | "fail" | "warn" | "idle"; children: ReactNode; testId?: string }) {
  return <span className="gr-badge" data-tone={tone} data-testid={testId}>{children}</span>;
}

function Skel() {
  return <div aria-hidden="true" style={{ display: "grid", gap: 7 }}><div className="gr-skel" style={{ width: "80%" }} /><div className="gr-skel" style={{ width: "55%" }} /><div className="gr-skel" style={{ width: "68%" }} /></div>;
}

export default function GroundingPage() {
  useEffect(() => { document.documentElement.classList.add("dark"); }, []);

  /* live */
  const [live, setLive] = useState<Live>(LOADING);
  const [beaconRes, setBeaconRes] = useState<ArtifactVerificationResult | null>(null);
  const [skillsRes, setSkillsRes] = useState<ArtifactVerificationResult | null>(null);
  const [liveVerifyError, setLiveVerifyError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(true);
  const [lastVerified, setLastVerified] = useState<string | null>(null);
  const liveGen = useRef(0);

  const loadLive = useCallback(() => {
    const gen = ++liveGen.current;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    setLive(LOADING);
    setBeaconRes(null);
    setSkillsRes(null);
    setLiveVerifyError(null);
    setRefreshing(true);
    setLastVerified(null);
    (async () => {
      const [beacon, skills, skill, jwks] = await Promise.all([
        getText("api/v1/grounding/daily", ctrl.signal, true),
        getText(".well-known/agent-skills.json", ctrl.signal, true),
        getText("SKILL.md", ctrl.signal, false),
        getText(".well-known/jwks.json", ctrl.signal, true),
      ]);
      window.clearTimeout(timer);
      if (gen !== liveGen.current) return;
      setLive({ beacon, skills, skill, jwks });
      if (jwks.state !== "ok") { setRefreshing(false); return; }
      try {
        const [b, s] = await Promise.all([
          beacon.state === "ok" ? verifySignedArtifactOffline({ artifactJson: beacon.value, jwks: jwks.value }) : Promise.resolve(null),
          skills.state === "ok"
            ? verifySignedArtifactOffline({ artifactJson: skills.value, jwks: jwks.value, rawSkillText: skill.state === "ok" ? skill.value : undefined })
            : Promise.resolve(null),
        ]);
        if (gen !== liveGen.current) return;
        setBeaconRes(b);
        setSkillsRes(s);
        if (b?.valid && s?.valid && s.skillHashValid === true) {
          setLastVerified(new Date().toISOString().slice(11, 19));
        }
      } catch (e) {
        if (gen === liveGen.current) setLiveVerifyError(e instanceof Error ? e.message : "Verifier unavailable");
      } finally {
        if (gen === liveGen.current) setRefreshing(false);
      }
    })();
    return () => { ctrl.abort(); window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
    const cancel = loadLive();
    return () => { liveGen.current += 1; cancel(); };
  }, [loadLive]);

  const anyLoading = Object.values(live).some((s) => s.state === "loading");
  const beaconVerified = beaconRes?.valid === true && beaconRes.protocol === "daily-beacon";
  const skillsVerified = skillsRes?.valid === true && skillsRes.protocol === "agent-skills";
  const verifiedBeacon: Rec | null = (() => {
    if (!beaconVerified || live.beacon.state !== "ok") return null;
    try { const p: unknown = JSON.parse(live.beacon.value); return isRec(p) ? p : null; } catch { return null; }
  })();
  const verifiedSkills: Rec | null = (() => {
    if (!skillsVerified || live.skills.state !== "ok") return null;
    try { const p: unknown = JSON.parse(live.skills.value); return isRec(p) ? p : null; } catch { return null; }
  })();

  /* ---------- verifier workbench ---------- */
  const [artifact, setArtifact] = useState("");
  const [useCustom, setUseCustom] = useState(false);
  const [customJwks, setCustomJwks] = useState("");
  const [rawSkill, setRawSkill] = useState("");
  const rawSkillTouched = useRef(false);
  const [result, setResult] = useState<ArtifactVerificationResult | null>(null);
  const [resultTrust, setResultTrust] = useState<"canonical" | "custom">("canonical");
  const [running, setRunning] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const runGen = useRef(0);

  useEffect(() => {
    runGen.current += 1;
    setResult(null);
    setRunning(false);
    if (!rawSkillTouched.current && live.skill.state === "ok") setRawSkill(live.skill.value);
  }, [live.skill, live.jwks]);

  const invalidate = () => { runGen.current += 1; setResult(null); setRunning(false); setLatencyMs(null); };
  const editArtifact = (v: string) => { invalidate(); setNotice(null); setArtifact(v); };

  const canonicalJwks = live.jwks.state === "ok" ? live.jwks.value : null;
  const jwksForRun = useCustom ? customJwks : canonicalJwks;

  const run = async (input = artifact) => {
    const gen = ++runGen.current;
    setResult(null);
    setNotice(null);
    setLatencyMs(null);
    setRunning(false);
    if (!input.trim()) { setNotice("Paste a signed JSON receipt or manifest first."); return; }
    if (!jwksForRun || !jwksForRun.trim()) {
      setNotice(useCustom ? "Custom trust selected but no JWKS JSON was pasted." : "Canonical JWKS is unavailable. Retry the live fetch or supply a custom offline JWKS.");
      return;
    }
    setRunning(true);
    const trust = useCustom ? "custom" : "canonical";
    const started = performance.now();
    try {
      const r = await verifySignedArtifactOffline({ artifactJson: input, jwks: jwksForRun, rawSkillText: rawSkill });
      if (gen !== runGen.current) return;
      setResult(r);
      setResultTrust(trust);
      setLatencyMs(performance.now() - started);
    } catch (e) {
      if (gen !== runGen.current) return;
      setNotice(`Verifier error — fail-closed: ${e instanceof Error ? e.message : "unknown"}`);
    } finally {
      if (gen === runGen.current) setRunning(false);
    }
  };

  const loadBeacon = () => {
    if (live.beacon.state !== "ok") { setNotice("Live daily beacon is unavailable."); return; }
    const input = pretty(live.beacon.value);
    editArtifact(input);
    void run(input);
  };
  const loadSkills = () => {
    if (live.skills.state !== "ok") { setNotice("Live agent-skills manifest is unavailable."); return; }
    const input = pretty(live.skills.value);
    editArtifact(input);
    void run(input);
  };
  const tamper = () => {
    let parsed: unknown;
    const input = artifact.trim() ? artifact : live.beacon.state === "ok" ? live.beacon.value : "";
    try { parsed = JSON.parse(input); } catch { setNotice("Tamper test needs valid JSON in the receipt field."); return; }
    if (!isRec(parsed)) { setNotice("Tamper test needs a JSON object."); return; }
    const candidates: unknown[] = [parsed];
    let flipped = false;
    for (let index = 0; index < candidates.length && index < 100_000 && !flipped; index++) {
      const node = candidates[index];
      if (Array.isArray(node)) { candidates.push(...node.slice(0, 4096)); continue; }
      if (!isRec(node)) continue;
      for (const key of ["server_id", "source_id", "session_id", "description", "instruction"]) {
        const value = node[key];
        if (typeof value !== "string") continue;
        const pos = value.search(/[A-Za-z0-9]/);
        if (pos < 0) continue;
        node[key] = value.slice(0, pos) + (value[pos] === "a" ? "b" : "a") + value.slice(pos + 1);
        flipped = true;
        break;
      }
      if (!flipped) candidates.push(...Object.values(node).slice(0, 4096));
    }
    if (!flipped) { setNotice("No supported ASCII payload byte found to flip."); return; }
    const changed = JSON.stringify(parsed, null, 2);
    editArtifact(changed);
    void run(changed);
    setNotice("Flipped one ASCII payload byte. Hashes and signature were left untouched — verification must now fail closed.");
  };
  const clearAll = () => {
    invalidate();
    setArtifact("");
    setNotice(null);
  };

  /* ---------- derived live card data (verified only) ---------- */
  const beaconDate = sf(beaconRes, "beacon_date_utc");
  const height = num(beaconRes?.summaryFields.bitcoin_height);
  const blockHash = sf(beaconRes, "bitcoin_block_hash");
  const anchorStatus = sf(beaconRes, "bitcoin_anchor_status");
  const issuedAt = sf(beaconRes, "issued_at");
  const stale = beaconVerified && beaconDate !== null && beaconDate !== utcToday();
  const degraded = beaconVerified && anchorStatus !== null && !/^(confirmed|anchored|ok|live)$/i.test(anchorStatus);
  const steps = verifiedBeacon && Array.isArray(verifiedBeacon.pre_flight_protocol)
    ? verifiedBeacon.pre_flight_protocol.filter(isRec).map((s, i) => ({
        n: num(s.step) ?? i + 1,
        id: str(s.id) ?? str(s.action) ?? `step_${i + 1}`,
        action: str(s.action),
        instruction: str(s.instruction),
      }))
    : [];
  const policy = verifiedBeacon && isRec(verifiedBeacon.active_defense_policy) ? verifiedBeacon.active_defense_policy : null;
  const activeCodes = policy ? strList(policy.active_finding_codes) : [];
  const contextCodes = policy ? strList(policy.context_finding_codes) : [];
  const guardEndpoints = verifiedBeacon && isRec(verifiedBeacon.guard_endpoints) ? verifiedBeacon.guard_endpoints : null;
  const rails = guardEndpoints && isRec(guardEndpoints.payment_rails) ? guardEndpoints.payment_rails : null;
  const x402 = rails && isRec(rails.x402) ? rails.x402 : null;
  const l402 = rails && isRec(rails.l402) ? rails.l402 : null;
  const paidRoutes = guardEndpoints
    ? [["pin", "manifest/pin"], ["verify", "manifest/verify"], ["context_verify", "context/verify"]]
      .filter(([key]) => str(guardEndpoints[key!])).map(([, route]) => route)
    : [];
  const skill0 = verifiedSkills && Array.isArray(verifiedSkills.skills) && isRec(verifiedSkills.skills[0]) ? verifiedSkills.skills[0] : null;
  const skillBytes = num(skillsRes?.summaryFields.content_bytes) ?? (skill0 ? num(skill0.content_bytes) : null);
  const skillSha = sf(skillsRes, "skill_sha256") ?? (skill0 ? str(skill0.skill_sha256) : null);

  const unavailable = (slot: Slot<string>) => slot.state === "error" ? slot.reason : null;
  const verifierMissing = liveVerifyError !== null;

  return (
    <div className="app-shell" data-testid="page-grounding">
      <div className="grain" />
      <div className="shell-inner">
        <header className="topbar">
          <div className="eyebrow"><span className="eyebrow-line" /> LIVE SECURITY HUB / ZERO-SERVER VERIFIER</div>
          <div className="header-main">
            <div style={{ minWidth: 0 }}>
              <h1 data-testid="text-grounding-headline">Daily AI Agent <span>Security Grounding</span></h1>
              <p className="gr-lede">
                A free Bitcoin-anchored daily beacon, a signed <code>SKILL.md</code> distribution, and fail-closed
                $0.005 Base USDC x402 MCP manifest and context-poisoning guards. Every card below is re-verified in
                this browser with WebCrypto Ed25519 before a single live field is shown.
              </p>
            </div>
            <div className="header-actions">
              <div className="gr-refresh" aria-live="polite">
                <button type="button" className="control-button" onClick={loadLive} disabled={refreshing} data-testid="button-retry-live">
                  <RefreshCw size={14} className={refreshing ? "spin" : undefined} aria-hidden="true" /> {refreshing ? "Fetching & verifying…" : "Re-fetch live data"}
                </button>
                {lastVerified && <span className="gr-freshness" data-testid="text-last-verified">Last verified {lastVerified} UTC</span>}
              </div>
            </div>
          </div>

          <div className="gr-cards" aria-live="polite">
            {/* Beacon signature */}
            <article className="stat-card stat-gold gr-card" data-testid="card-beacon-signature">
              <div className="stat-label">Beacon signature</div>
              {live.beacon.state === "loading" || (live.beacon.state === "ok" && live.jwks.state === "loading") ? <Skel /> : beaconVerified ? (
                <>
                  <Badge tone="ok" testId="badge-beacon-verified"><ShieldCheck size={12} aria-hidden="true" /> VERIFIED IN BROWSER</Badge>
                  <dl>
                    <div className="gr-card-stacked"><dt>Issued (UTC)</dt><dd data-testid="text-issued" title={issuedAt ? `Local time: ${new Date(issuedAt).toLocaleString()}` : undefined}>{issuedAt ? `${issuedAt} UTC` : "not provided"}</dd></div>
                    <div><dt>Issuer kid</dt><dd data-testid="text-issuer-kid" title={beaconRes?.issuerKid ?? undefined}>{beaconRes?.issuerKid ? truncHash(beaconRes.issuerKid) : "not provided"}</dd></div>
                  </dl>
                </>
              ) : (
                <>
                  <Badge tone="fail" testId="badge-beacon-failed">FAIL-CLOSED</Badge>
                  <p className="gr-note">
                    {unavailable(live.beacon) ? `Beacon unavailable: ${unavailable(live.beacon)}`
                      : unavailable(live.jwks) ? `JWKS unavailable: ${unavailable(live.jwks)}`
                      : verifierMissing ? `Browser verifier unsupported: ${liveVerifyError}`
                      : beaconRes?.failureReason ?? "Signature did not verify against the canonical JWKS."}
                  </p>
                </>
              )}
            </article>

            {/* Anchor */}
            <article className="stat-card stat-rust gr-card" data-testid="card-bitcoin-anchor">
              <div className="stat-label">Live Bitcoin L1 anchor</div>
              {live.beacon.state === "loading" ? <Skel /> : beaconVerified ? (
                <>
                  <div className="stat-value" data-testid="text-anchor-height">{height !== null ? height.toLocaleString("en-US") : "—"}</div>
                  <dl>
                    <div><dt>Block</dt><dd data-testid="text-anchor-hash" title={blockHash ?? undefined}>{blockHash ? truncHash(blockHash) : "not provided"}</dd></div>
                    <div><dt>Beacon date (UTC)</dt><dd data-testid="text-beacon-date">{beaconDate ? `${beaconDate} UTC` : "not provided"}</dd></div>
                    <div><dt>Status</dt><dd data-testid="text-anchor-status"><span className="gr-anchor-status" data-tone={degraded ? "warn" : "ok"}>{anchorStatus === "anchored" ? "Anchored" : anchorStatus === "degraded" ? "Degraded" : "not provided"}</span></dd></div>
                  </dl>
                  {stale && <Badge tone="warn" testId="badge-beacon-expired"><AlertTriangle size={12} aria-hidden="true" /> EXPIRED — NOT TODAY (UTC {utcToday()})</Badge>}
                  {degraded && <Badge tone="warn" testId="badge-anchor-degraded">DEGRADED ANCHOR</Badge>}
                </>
              ) : (
                <><Badge tone="idle">UNVERIFIED — HIDDEN</Badge><p className="gr-note">Anchor fields appear only after the beacon signature verifies.</p></>
              )}
            </article>

            {/* SKILL.md */}
            <article className="stat-card stat-teal gr-card" data-testid="card-skill-binding">
              <div className="stat-label">SKILL.md SHA-256 + manifest</div>
              {live.skills.state === "loading" || live.skill.state === "loading" ? <Skel /> : skillsVerified && skillsRes?.skillHashValid === true ? (
                <>
                  <Badge tone="ok" testId="badge-skill-verified"><ShieldCheck size={12} aria-hidden="true" /> VERIFIED IN BROWSER</Badge>
                  <div className="stat-value" data-testid="text-skill-bytes">{skillBytes !== null ? `${skillBytes.toLocaleString("en-US")} bytes` : "—"}</div>
                  <dl><div><dt>sha256</dt><dd title={skillSha ?? undefined}>{skillSha ? truncHash(skillSha) : "not provided"}</dd></div></dl>
                </>
              ) : (
                <>
                  <Badge tone="fail" testId="badge-skill-failed">FAIL-CLOSED</Badge>
                  <p className="gr-note">
                    {unavailable(live.skills) ? `Manifest unavailable: ${unavailable(live.skills)}`
                      : unavailable(live.skill) ? `SKILL.md unavailable: ${unavailable(live.skill)} — hash binding not checked`
                      : unavailable(live.jwks) ? `JWKS unavailable: ${unavailable(live.jwks)}`
                      : verifierMissing ? `Browser verifier unsupported: ${liveVerifyError}`
                      : skillsRes?.failureReason ?? "Manifest signature or SKILL.md hash binding failed."}
                  </p>
                </>
              )}
            </article>

            {/* Rails */}
            <article className="stat-card stat-slate gr-card" data-testid="card-payment-rails">
              <div className="stat-label">Active payment rails</div>
              {anyLoading ? <Skel /> : beaconVerified ? (
                <dl>
                  <div className="gr-card-stacked"><dt>X402 v2 (Base USDC)</dt><dd data-testid="text-x402">{x402?.enabled === true ? `Active · ${str(x402.network)} · ${str(x402.scheme)}` : "Inactive"}</dd></div>
                  <div className="gr-card-stacked"><dt>L402 (Lightning)</dt><dd data-testid="text-l402">{l402?.enabled === true ? `Active · ${str(l402.protocol)}` : "Inactive"}</dd></div>
                  <div className="gr-card-stacked"><dt>Paid guard endpoints</dt><dd data-testid="text-guard-routes">{paidRoutes.length} routes ({paidRoutes.join(", ")})</dd></div>
                  <div className="gr-card-stacked"><dt>Daily beacon</dt><dd>Free · public read-only</dd></div>
                </dl>
              ) : (
                <><Badge tone="idle">UNVERIFIED — HIDDEN</Badge><p className="gr-note">Rail availability is shown only from a verified beacon.</p></>
              )}
            </article>
          </div>
          <p className="gr-note">Signature validity proves issuer authorship only. It is not freshness, Bitcoin consensus, or a guarantee that any tool is safe to execute.</p>
        </header>

        <main className="gr-main">
          {/* Section 2 */}
          <section className="panel gr-sec" aria-labelledby="gr-preflight" data-testid="section-preflight">
            <div className="panel-heading"><div><div className="section-kicker">From the verified beacon</div><h2 id="gr-preflight">5-Step Pre-Flight Protocol &amp; Active Defense Matrix</h2></div>
              <span className="row-indicator">{beaconDate ? `BEACON ${beaconDate} UTC` : "AWAITING VERIFIED BEACON"}</span></div>
            <div className="gr-sec-body">
              {live.beacon.state === "loading" ? <Skel /> : !beaconVerified ? (
                <div className="error-state" style={{ padding: "36px 12px" }}>
                  <div className="empty-glyph"><AlertTriangle size={18} aria-hidden="true" /></div>
                  <strong>Protocol withheld — beacon not verified</strong>
                  <span>Steps and finding codes render only from a beacon that passes Ed25519 verification.</span>
                  <button type="button" className="reset-button" onClick={loadLive} data-testid="button-retry-preflight">Retry live fetch</button>
                </div>
              ) : (
                <div className="gr-matrix">
                  <ol className="gr-steps" data-testid="list-preflight-steps">
                    {steps.length === 0 && <li><span className="gr-step-n">0</span><div><strong>No steps returned</strong></div></li>}
                    {steps.map((s, i) => (
                      <li key={`${s.id}-${i}`} data-testid={`step-${s.id}`}>
                        <span className="gr-step-n">{String(s.n).padStart(2, "0")}</span>
                        <div><strong>{s.id}</strong>{s.action && s.action !== s.id && <p>{s.action}</p>}{s.instruction && <p>{s.instruction}</p>}</div>
                      </li>
                    ))}
                  </ol>
                  <div>
                    <div className="section-kicker">MCP manifest finding codes ({activeCodes.length})</div>
                    <div className="gr-codes" data-testid="list-active-codes">{activeCodes.length ? activeCodes.map((c) => <code key={c}>{c}</code>) : <span className="gr-note">None returned.</span>}</div>
                    <div className="section-kicker" style={{ marginTop: 18 }}>Zero-echo context finding codes ({contextCodes.length})</div>
                    <div className="gr-codes" data-testid="list-context-codes">{contextCodes.length ? contextCodes.map((c) => <code key={c}>{c}</code>) : <span className="gr-note">None returned.</span>}</div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Section 3 */}
          <section className="panel gr-sec" aria-labelledby="gr-onboard" data-testid="section-onboarding">
            <div className="panel-heading"><div><div className="section-kicker">Copy-ready</div><h2 id="gr-onboard">One-Click Agent Onboarding</h2></div></div>
            <div className="gr-sec-body gr-snips">
              <div className="gr-snip">
                <div className="gr-snip-head"><span>Install &amp; Verify SKILL.md</span>
                  <CopyTextButton text={SNIP_INSTALL} label="Copy" context="SKILL.md install commands" description="Copy SKILL.md install and verify commands" testId="button-copy-install" variant="compact" /></div>
                <pre data-copy-text={SNIP_INSTALL} data-testid="snippet-install">{SNIP_INSTALL}</pre>
              </div>
              <div className="gr-snip">
                <div className="gr-snip-head"><span>Fetch Daily Beacon</span>
                  <CopyTextButton text={SNIP_BEACON} label="Copy" context="daily beacon command" description="Copy daily beacon curl command" testId="button-copy-beacon" variant="compact" /></div>
                <pre data-copy-text={SNIP_BEACON} data-testid="snippet-beacon">{SNIP_BEACON}</pre>
              </div>
              <div className="gr-snip">
                <div className="gr-snip-head"><span>Agent Discovery Endpoints</span>
                  <CopyTextButton text={SNIP_DISCOVERY} label="Copy" context="discovery endpoint URLs" description="Copy agent discovery endpoint URLs" testId="button-copy-discovery" variant="compact" /></div>
                <ul className="gr-links" data-copy-text={SNIP_DISCOVERY}>
                  {DISCOVERY.map((d) => <li key={d.path}><a href={`${BASE}${d.path}`} data-testid={`link-discovery-${d.path.replace(/[^a-z]/gi, "-")}`}>{d.label}</a></li>)}
                </ul>
              </div>
            </div>
          </section>

          {/* Section 4 */}
          <section className="panel gr-sec" aria-labelledby="gr-verify" data-testid="section-verifier">
            <div className="panel-heading"><div><div className="section-kicker">WebCrypto Ed25519 · SHA-256</div><h2 id="gr-verify">Universal Zero-Server Browser Receipt Verifier</h2></div></div>
            <div className="gr-sec-body">
              <p className="gr-note" style={{ marginTop: 0 }} data-testid="text-local-note">
                Verification executes 100% locally in this browser via WebCrypto. Zero receipt data is transmitted to any server; pasted text is never executed.
                Supports daily beacons, MCP manifest pin/verify receipts, context-poisoning guard receipts and agent-skills manifests.
              </p>
              <div className="gr-quick">
                <button type="button" className="control-button" onClick={loadBeacon} disabled={live.beacon.state !== "ok"} data-testid="button-load-beacon"><Upload size={14} aria-hidden="true" /> Load Live Daily Beacon</button>
                <button type="button" className="control-button" onClick={loadSkills} disabled={live.skills.state !== "ok"} data-testid="button-load-skills"><Upload size={14} aria-hidden="true" /> Load Live Agent-Skills Manifest</button>
                <button type="button" className="control-button" onClick={tamper} disabled={!artifact.trim() && live.beacon.state !== "ok"} data-testid="button-tamper"><FlaskConical size={14} aria-hidden="true" /> Tamper Test (Flip 1 Byte)</button>
                <button type="button" className="control-button" onClick={clearAll} data-testid="button-clear"><X size={14} aria-hidden="true" /> Clear</button>
              </div>

              <label className="gr-label" htmlFor="gr-artifact">Signed JSON receipt or manifest</label>
              <textarea id="gr-artifact" className="gr-text" rows={12} spellCheck={false} value={artifact} onChange={(e) => editArtifact(e.target.value)} placeholder='{"receipt_type": "...", "signature_ed25519": "..."}' data-testid="input-artifact" />

              <div className="gr-split">
                <details className="gr-details">
                  <summary data-testid="toggle-custom-jwks">Trust anchor: {useCustom ? "CUSTOM OFFLINE JWKS" : "canonical /.well-known/jwks.json"}</summary>
                  <label className="gr-check">
                    <input type="checkbox" checked={useCustom} onChange={(e) => { invalidate(); setUseCustom(e.target.checked); }} data-testid="checkbox-custom-jwks" />
                    <span>Use custom offline JWKS (custom trust — results are not the canonical live verdict)</span>
                  </label>
                  <textarea className="gr-text" rows={6} spellCheck={false} disabled={!useCustom} aria-label="Custom offline JWKS JSON" value={customJwks} onChange={(e) => { invalidate(); setCustomJwks(e.target.value); }} placeholder='{"keys":[{"kty":"OKP","crv":"Ed25519","kid":"...","x":"..."}]}' data-testid="input-custom-jwks" />
                  {!useCustom && <p className="gr-note">{canonicalJwks ? "Canonical JWKS loaded from this origin." : live.jwks.state === "loading" ? "Loading canonical JWKS…" : "Canonical JWKS unavailable."}</p>}
                </details>
                <details className="gr-details">
                  <summary data-testid="toggle-raw-skill">Raw SKILL.md text for skill binding ({new TextEncoder().encode(rawSkill).length.toLocaleString("en-US")} bytes)</summary>
                  <textarea className="gr-text" rows={6} spellCheck={false} aria-label="Raw SKILL.md text" value={rawSkill} onChange={(e) => { invalidate(); rawSkillTouched.current = true; setRawSkill(e.target.value); }} data-testid="input-raw-skill" />
                  <p className="gr-note">{live.skill.state === "ok" ? "Defaults to the fetched /SKILL.md. Any edit invalidates the current result." : "Fetched SKILL.md unavailable; paste it to check the hash binding."}</p>
                </details>
              </div>

              <button type="button" className="gr-primary" onClick={() => void run()} disabled={running || !artifact.trim()} data-testid="button-verify">
                {running ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />} {running ? "Verifying…" : "Verify offline"}
              </button>
              {notice && <p className="gr-note" role="status" data-testid="text-verifier-notice">{notice}</p>}

              {result && (
                <div className="gr-readout" aria-live="polite" data-testid="panel-verification-result">
                  <div className="gr-verdict" data-tone={result.valid ? "ok" : "fail"} data-testid="status-verdict">
                    {result.valid ? <ShieldCheck size={16} aria-hidden="true" /> : <AlertTriangle size={16} aria-hidden="true" />}
                    {result.valid ? "CRYPTOGRAPHICALLY VERIFIED" : "VERIFICATION FAILED — FAIL-CLOSED"}
                    {resultTrust === "custom" && <Badge tone="warn" testId="badge-custom-trust">CUSTOM TRUST</Badge>}
                  </div>
                  <dl className="gr-rows">
                    <div><dt>Protocol</dt><dd data-testid="text-result-protocol">{result.protocol ?? "unsupported / undetected"}</dd></div>
                    <div><dt>Ed25519 domain prefix</dt><dd data-testid="text-result-domain">{result.domainPrefix !== null ? JSON.stringify(result.domainPrefix) : "—"}</dd></div>
                    <div><dt>issuer_kid match</dt><dd data-testid="text-result-kid" title={result.issuerKid ?? undefined}>{result.issuerKeyValid ? "PASS" : "FAIL / not checked"} · {resultTrust === "custom" ? "custom JWKS" : "pinned JWKS"}{result.issuerKid ? ` · ${truncHash(result.issuerKid)}` : ""}</dd></div>
                    <div><dt>payload_sha256 integrity</dt><dd data-testid="text-result-payload">{result.payloadHashValid ? "PASS" : "FAIL / not checked"}</dd></div>
                    <div><dt>Ed25519 signature</dt><dd data-testid="text-result-signature">{result.signatureValid ? "PASS" : "FAIL / not checked"}</dd></div>
                    <div><dt>SKILL.md SHA-256 &amp; byte length</dt><dd data-testid="text-result-skill">{result.skillHashValid === null ? "N/A" : result.skillHashValid ? "PASS (hash + byte length)" : "FAIL"}</dd></div>
                    <div><dt>Execution latency</dt><dd data-testid="text-result-latency">{latencyMs?.toFixed(1)} ms local WebCrypto</dd></div>
                    {result.failureReason && <div><dt>Failure reason</dt><dd data-testid="text-result-failure">{result.failureReason}</dd></div>}
                    {result.valid && Object.entries(result.summaryFields).map(([k, v]) => {
                      const s = scalar(v);
                      return <div key={k}><dt>{k}</dt><dd data-testid={`text-summary-${k}`}>{s ?? "null"}</dd></div>;
                    })}
                  </dl>
                  {result.valid && <p className="gr-note" style={{ padding: "0 14px 12px" }}>Valid signature ≠ fresh, Bitcoin-final, or safe to execute. Check dates, anchor status and verdict fields above.</p>}
                </div>
              )}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
