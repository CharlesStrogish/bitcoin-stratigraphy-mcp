import { useEffect, useMemo, useRef, useState } from "react";
import { CodeBlock, CopyButton, fallbackCopy } from "@/components/code-block";
import {
  useMintSandboxNotaryReceipt,
  type SandboxNotaryResult,
} from "@workspace/api-client-react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  ShieldCheck,
  Stamp,
} from "lucide-react";
import { SandboxIntro, SandboxUpgradeStrip } from "@/pages/sandbox-content";
import {
  SANDBOX_COPY_LABEL,
  SANDBOX_DISCLAIMER,
  SANDBOX_DOWNLOAD_LABEL,
  SANDBOX_FILENAME,
  SANDBOX_MAX_BYTES,
  SANDBOX_MINT_LABEL,
  SANDBOX_VERIFIER_LABEL,
} from "@/lib/sandbox-seo";
import SandboxProofSections from "@/pages/sandbox-proof-sections";
import "@/pages/funnel.css";
import "@/pages/sandbox.css";

type VerifyOutcome = {
  verified: true;
  signature: true;
  merkle: true;
  evaluation_only: true;
  notice: string;
};
type Verifier = {
  verify: (bundle: unknown, pinnedPem?: string) => Promise<VerifyOutcome>;
};
declare global {
  // eslint-disable-next-line no-var
  var SandboxNotaryVerifier: Verifier | undefined;
}

const BASE = import.meta.env.BASE_URL;
const VERIFIER_SRC = `${BASE}static/sandbox-verifier.js`;
const encoder = new TextEncoder();

const DEFAULT_PAYLOAD = JSON.stringify(
  {
    event: "tool_execution.decision",
    agent: "underwriter-agent-07",
    model_version: "claims-risk-v3.4.1",
    policy_id: "POL-UW-2026-118",
    decision: "approve_with_review",
    decision_digest:
      "sha256:7f3c9a1e52b84d0c6e19a2f47b3d58c0e1a96d24f8b7c35e0d4a19b62c8e7f51",
    timestamp: "2026-11-24T09:41:17Z",
  },
  null,
  2,
);

let verifierPromise: Promise<Verifier> | null = null;
function loadVerifier(): Promise<Verifier> {
  if (globalThis.SandboxNotaryVerifier)
    return Promise.resolve(globalThis.SandboxNotaryVerifier);
  if (verifierPromise) return verifierPromise;
  verifierPromise = new Promise<Verifier>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = VERIFIER_SRC;
    script.async = true;
    script.onload = () =>
      globalThis.SandboxNotaryVerifier
        ? resolve(globalThis.SandboxNotaryVerifier)
        : reject(
            new Error(
              "Local verifier loaded but did not register SandboxNotaryVerifier.",
            ),
          );
    script.onerror = () =>
      reject(new Error("Local verifier script could not be loaded."));
    document.head.appendChild(script);
  }).catch((error) => {
    verifierPromise = null;
    throw error;
  });
  return verifierPromise;
}

type ErrorView = {
  title: string;
  detail: string;
  retryAfter?: string;
  links?: { docs?: string; licensing?: string };
};

function describeError(error: unknown): ErrorView {
  const e = error as {
    status?: number;
    data?: unknown;
    headers?: Headers;
    message?: string;
  };
  const data = (e?.data && typeof e.data === "object" ? e.data : {}) as Record<
    string,
    unknown
  >;
  const message =
    typeof data.error === "string"
      ? data.error
      : typeof data.message === "string"
        ? data.message
        : typeof data.detail === "string"
          ? data.detail
          : e?.message || "The request failed.";
  const links = {
    docs: typeof data.docs_url === "string" ? data.docs_url : undefined,
    licensing:
      typeof data.enterprise_licensing_url === "string"
        ? data.enterprise_licensing_url
        : undefined,
  };
  if (e?.status === 429) {
    const header = e.headers?.get?.("Retry-After") ?? undefined;
    const fromBody =
      typeof data.retry_after === "number" ||
      typeof data.retry_after === "string"
        ? String(data.retry_after)
        : undefined;
    return {
      title: "Rate limit reached (HTTP 429)",
      detail: message,
      retryAfter: header ?? fromBody,
      links,
    };
  }
  if (e?.status === 413 || e?.status === 400)
    return {
      title: `Payload rejected (HTTP ${e.status})`,
      detail: message,
      links,
    };
  if (typeof e?.status === "number" && e.status > 0)
    return { title: `Mint failed (HTTP ${e.status})`, detail: message, links };
  return { title: "Network error", detail: message };
}

function formatRetry(value: string): string {
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    const m = Math.floor(seconds / 60),
      s = Math.round(seconds % 60);
    return m > 0 ? `${m} min ${s} s` : `${s} s`;
  }
  return value;
}

type VerifyState =
  | { kind: "idle" }
  | { kind: "running" }
  | { kind: "ok"; outcome: VerifyOutcome }
  | { kind: "fail"; reason: string };

export default function SandboxPage() {
  const [payload, setPayload] = useState(DEFAULT_PAYLOAD);
  const [label, setLabel] = useState("");
  const [result, setResult] = useState<SandboxNotaryResult | null>(null);
  const [error, setError] = useState<ErrorView | null>(null);
  const [verify, setVerify] = useState<VerifyState>({ kind: "idle" });
  const [copyState, setCopyState] = useState<{
    kind: "ok" | "fail";
    text: string;
  } | null>(null);
  const generation = useRef(0);
  const resultRef = useRef<HTMLElement>(null);
  const mint = useMintSandboxNotaryReceipt();
  const resetMintRef = useRef(mint.reset);
  resetMintRef.current = mint.reset;

  useEffect(() => {
    document.documentElement.classList.add("dark");
    loadVerifier().catch(() => undefined);
  }, []);

  const bytes = useMemo(() => encoder.encode(payload).length, [payload]);
  const empty = payload.trim().length === 0;
  const over = bytes > SANDBOX_MAX_BYTES;
  const busy = mint.isPending || verify.kind === "running";
  const disabled = empty || over || busy;
  const bundleText = useMemo(
    () => (result ? JSON.stringify(result.receipt, null, 2) : ""),
    [result],
  );

  function invalidate() {
    generation.current += 1;
    setResult(null);
    setError(null);
    setVerify({ kind: "idle" });
    setCopyState(null);
    resetMintRef.current();
  }

  async function onMint() {
    if (disabled) return;
    invalidate();
    const id = generation.current;
    const trimmed = label.trim();
    try {
      const minted = await mint.mutateAsync({
        data: trimmed ? { payload, label: trimmed } : { payload },
      });
      if (id !== generation.current) return;
      setResult(minted);
      setVerify({ kind: "running" });
      requestAnimationFrame(() =>
        resultRef.current?.focus({ preventScroll: false }),
      );
      try {
        const verifier = await loadVerifier();
        const outcome = await verifier.verify(minted.receipt);
        if (id !== generation.current) return;
        if (
          outcome &&
          outcome.verified === true &&
          outcome.signature === true &&
          outcome.merkle === true
        ) {
          setVerify({ kind: "ok", outcome });
        } else {
          setVerify({
            kind: "fail",
            reason:
              "Verifier did not confirm both the signature and the Merkle proof.",
          });
        }
      } catch (err) {
        if (id !== generation.current) return;
        setVerify({
          kind: "fail",
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    } catch (err) {
      if (id !== generation.current) return;
      setError(describeError(err));
    }
  }

  function onDownload() {
    if (!result) return;
    const blob = new Blob([bundleText + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = SANDBOX_FILENAME;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function onCopy() {
    if (!result) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(bundleText);
        setCopyState({ kind: "ok", text: "Receipt JSON copied to clipboard." });
        return;
      }
      if (fallbackCopy(bundleText)) {
        setCopyState({ kind: "ok", text: "Receipt JSON copied to clipboard." });
        return;
      }
      throw new Error("Clipboard access is unavailable in this browser.");
    } catch (err) {
      if (fallbackCopy(bundleText)) {
        setCopyState({ kind: "ok", text: "Receipt JSON copied to clipboard." });
        return;
      }
      setCopyState({
        kind: "fail",
        text: `Copy failed: ${err instanceof Error ? err.message : String(err)} Use Download instead.`,
      });
    }
  }

  const counterId = "sbx-byte-counter";
  return (
    <main className="fn-page sbx-page" data-testid="page-sandbox">
      <div className="fn-shell sbx-shell">
        <SandboxIntro />

        <section className="sbx-bench" aria-labelledby="sbx-bench-heading">
          <div className="sbx-bench-head">
            <h2 id="sbx-bench-heading">Payload</h2>
            <span className="sbx-tag">Stateless / not stored</span>
          </div>
          <label className="sbx-label" htmlFor="sbx-payload">
            JSON audit event (exact UTF-8 bytes are hashed)
          </label>
          <textarea
            id="sbx-payload"
            className="sbx-textarea"
            value={payload}
            spellCheck={false}
            rows={11}
            aria-describedby={counterId}
            aria-invalid={over || empty}
            onChange={(event) => {
              setPayload(event.target.value);
              invalidate();
            }}
            data-testid="input-sandbox-payload"
          />
          <div className="sbx-meter">
            <span
              id={counterId}
              className={`sbx-count${over ? " is-over" : ""}`}
              aria-live="polite"
              data-testid="text-sandbox-bytes"
            >
              {bytes.toLocaleString("en-US")} / 2,048 bytes
            </span>
            <span className="sbx-bar" aria-hidden="true">
              <span
                style={{
                  transform: `scaleX(${Math.min(bytes / SANDBOX_MAX_BYTES, 1)})`,
                }}
                className={over ? "is-over" : ""}
              />
            </span>
          </div>
          {over && (
            <p className="sbx-hint is-bad" data-testid="text-sandbox-oversize">
              Payload exceeds the 2,048-byte cap. Trim it to mint.
            </p>
          )}
          {empty && (
            <p className="sbx-hint is-bad" data-testid="text-sandbox-empty">
              Payload is empty. Enter at least one character.
            </p>
          )}

          <label className="sbx-label" htmlFor="sbx-label-input">
            Label (optional, up to 80 characters)
          </label>
          <input
            id="sbx-label-input"
            className="sbx-input"
            value={label}
            maxLength={80}
            placeholder="underwriting-review-118"
            onChange={(event) => {
              setLabel(event.target.value);
              invalidate();
            }}
            data-testid="input-sandbox-label"
          />

          <button
            type="button"
            className="fn-btn fn-btn-primary sbx-mint"
            onClick={onMint}
            disabled={disabled}
            aria-busy={busy}
            data-testid="button-sandbox-mint"
          >
            <Stamp size={16} aria-hidden="true" />
            {mint.isPending
              ? "Minting..."
              : verify.kind === "running"
                ? "Verifying locally..."
                : SANDBOX_MINT_LABEL}
          </button>
        </section>

        <div aria-live="polite" className="sbx-live">
          {mint.isPending && (
            <div className="sbx-skeleton" data-testid="status-sandbox-pending">
              <span />
              <span />
              <span />
            </div>
          )}

          {error && (
            <section
              className="sbx-error"
              role="alert"
              data-testid="status-sandbox-error"
            >
              <AlertTriangle size={18} aria-hidden="true" />
              <div>
                <h3>{error.title}</h3>
                <p>{error.detail}</p>
                {error.retryAfter && (
                  <p data-testid="text-sandbox-retry-after">
                    Retry after {formatRetry(error.retryAfter)}.
                  </p>
                )}
                {(error.links?.docs || error.links?.licensing) && (
                  <p className="sbx-error-links">
                    {error.links.docs && (
                      <a href={error.links.docs}>Developer Docs</a>
                    )}
                    {error.links.licensing && (
                      <a href={error.links.licensing}>L402 Scanner Packs</a>
                    )}
                  </p>
                )}
              </div>
            </section>
          )}

          {result && (
            <section
              className="sbx-result"
              ref={resultRef}
              tabIndex={-1}
              aria-labelledby="sbx-result-heading"
              data-testid="section-sandbox-result"
            >
              <h2 id="sbx-result-heading" className="sr-only">
                Sandbox receipt
              </h2>
              <p
                className="sbx-disclaimer"
                data-testid="text-sandbox-disclaimer"
              >
                {SANDBOX_DISCLAIMER}
              </p>

              <div
                className={`sbx-verify is-${verify.kind}`}
                data-testid="status-sandbox-verify"
              >
                {verify.kind === "running" && (
                  <p>
                    Verifying signature and Merkle proof locally in this
                    browser...
                  </p>
                )}
                {verify.kind === "ok" && (
                  <>
                    <p className="sbx-verify-head">
                      <ShieldCheck size={16} aria-hidden="true" /> Verified
                      locally
                    </p>
                    <ul>
                      <li data-testid="text-sandbox-signature">
                        <Check size={14} aria-hidden="true" /> Ed25519 signature
                        valid
                      </li>
                      <li data-testid="text-sandbox-merkle">
                        <Check size={14} aria-hidden="true" /> RFC 6962 Merkle
                        inclusion proof valid
                      </li>
                      <li>
                        <Check size={14} aria-hidden="true" /> Signed
                        evaluation_only marker present
                      </li>
                    </ul>
                    {verify.outcome.notice && (
                      <p className="sbx-notice">{verify.outcome.notice}</p>
                    )}
                    <p className="sbx-warn">
                      This check used the public key bundled inside the receipt.
                      It proves the math, not the issuer identity. Pin the
                      issuer key independently before trusting any receipt.
                    </p>
                  </>
                )}
                {verify.kind === "fail" && (
                  <p className="sbx-verify-head is-bad">
                    <AlertTriangle size={16} aria-hidden="true" /> Local
                    verification did not succeed: {verify.reason}
                  </p>
                )}
              </div>

              <dl className="sbx-facts">
                <div>
                  <div className="bs-code-header" style={{ padding: "4px 8px", borderRadius: "4px", marginBottom: "4px" }}>
                    <dt style={{ margin: 0 }}>payload_sha256</dt>
                    <CopyButton
                      text={result.payload_sha256}
                      ariaLabel="Copy payload SHA-256 to clipboard"
                      testId="button-sandbox-copy-sha256"
                    />
                  </div>
                  <dd data-testid="text-sandbox-sha256">
                    {result.payload_sha256}
                  </dd>
                </div>
                <div>
                  <div className="bs-code-header" style={{ padding: "4px 8px", borderRadius: "4px", marginBottom: "4px" }}>
                    <dt style={{ margin: 0 }}>key_id</dt>
                    <CopyButton
                      text={result.verification.key_id}
                      ariaLabel="Copy key ID to clipboard"
                      testId="button-sandbox-copy-key-id"
                    />
                  </div>
                  <dd>{result.verification.key_id}</dd>
                </div>
                <div>
                  <dt>algorithm</dt>
                  <dd>
                    {result.verification.algorithm} /{" "}
                    {result.verification.merkle_standard}
                  </dd>
                </div>
              </dl>

              <div className="sbx-actions">
                <button
                  type="button"
                  className="fn-btn sbx-action"
                  onClick={onDownload}
                  data-testid="button-sandbox-download"
                >
                  <Download size={15} aria-hidden="true" />{" "}
                  {SANDBOX_DOWNLOAD_LABEL}
                </button>
                <button
                  type="button"
                  className="fn-btn sbx-action"
                  onClick={onCopy}
                  data-testid="button-sandbox-copy"
                >
                  <Copy size={15} aria-hidden="true" /> {SANDBOX_COPY_LABEL}
                </button>
                <a
                  className="fn-btn sbx-action"
                  href={`${BASE}static/verify.html`}
                  target="_blank"
                  rel="noopener"
                  data-testid="link-sandbox-verifier"
                >
                  <ExternalLink size={15} aria-hidden="true" />{" "}
                  {SANDBOX_VERIFIER_LABEL}
                </a>
              </div>
              {copyState && (
                <p
                  className={`sbx-hint${copyState.kind === "fail" ? " is-bad" : " is-good"}`}
                  role="status"
                  data-testid="status-sandbox-copy"
                >
                  {copyState.text}
                </p>
              )}

              <details className="sbx-json">
                <summary>View receipt bundle</summary>
                <CodeBlock code={bundleText} language="json" testId="text-sandbox-bundle" />
              </details>
            </section>
          )}
        </div>

        <SandboxUpgradeStrip base={BASE} />
        <SandboxProofSections base={BASE} />
      </div>
    </main>
  );
}
