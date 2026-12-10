// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import { useEffect, useRef, useState } from "react";
import { Lock, RotateCcw, Send, ShieldCheck } from "lucide-react";
import { CopyJsonButton } from "./CopyJsonButton";
import { CodeBlock } from "../../components/code-block";
import { EscrowNetworkTicker } from "./EscrowNetworkTicker";
import type { EscrowTollQuote, EscrowLedgerStats } from "@workspace/api-client-react";
import { getEscrowLedgerStats } from "@workspace/api-client-react";
import { evaluateEscrowToll } from "../engine/escrowToll";
import {
  HEX64, callEscrow, paymentRetryProof, validateCreate, validateSettle,
  type CreateBody, type CreateResult, type L402Challenge, type SettleBody, type SettleResult,
} from "../engine/escrowLive";
import "./escrow-terminal.css";

type Pending =
  | { op: "create"; body: CreateBody; challenge: L402Challenge }
  | { op: "settle"; body: SettleBody; challenge: L402Challenge };

export function EscrowTerminal() {
  const [quote, setQuote] = useState<EscrowTollQuote | null>(null);
  const quoteSummary = quote
    ? `${quote.toll_fee_sats} sats (~$${quote.target_usd.toFixed(2)}; ${quote.source === "market" ? "dynamic market quote" : "fallback estimate"})`
    : "24 sats (~$0.02) fallback estimate · fetching live market quote…";
  const [token, setToken] = useState("");
  const [buyer, setBuyer] = useState("");
  const [worker, setWorker] = useState("");
  const [taskHash, setTaskHash] = useState("");
  const [amount, setAmount] = useState("");
  const [existingId, setExistingId] = useState("");
  const [existingCapability, setExistingCapability] = useState("");
  const [trace, setTrace] = useState("");
  const [result, setResult] = useState("");
  const [contract, setContract] = useState<CreateResult | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [preimage, setPreimage] = useState("");
  const [settled, setSettled] = useState<SettleResult | null>(null);
  const [ledgerStats, setLedgerStats] = useState<EscrowLedgerStats | null>(null);
  const [ledgerUnavailable, setLedgerUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastAction, setLastAction] = useState<(() => void) | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const tokenRef = useRef(token);
  const busyRef = useRef(false);
  tokenRef.current = token;

  useEffect(() => {
    const c = new AbortController();
    ctl.current = c;
    void evaluateEscrowToll(c.signal).then((v) => { if (!c.signal.aborted) setQuote(v); }).catch(() => undefined);
    return () => { c.abort(); };
  }, []);

  useEffect(() => {
    const c = new AbortController();
    let reading = false;
    let lastAttempt = 0;
    const refresh = async () => {
      if (reading || document.hidden) return;
      reading = true;
      lastAttempt = Date.now();
      try {
        const stats = await getEscrowLedgerStats({
          signal: AbortSignal.any([c.signal, AbortSignal.timeout(10_000)]), cache: "no-store",
        });
        if (!Number.isSafeInteger(stats.total_settled_sats) || stats.total_settled_sats < 0
          || !Number.isSafeInteger(stats.total_contracts) || stats.total_contracts < 0
          || (stats.latest_merkle_root !== null && !HEX64.test(stats.latest_merkle_root))) {
          throw new Error("Invalid durable escrow total");
        }
        if (!c.signal.aborted) {
          setLedgerStats(stats);
          setLedgerUnavailable(false);
        }
      } catch {
        if (!c.signal.aborted) setLedgerUnavailable(true);
      } finally {
        reading = false;
      }
    };
    void refresh();
    // Public reads share a 100-request / 15-minute budget with the homepage.
    const timer = setInterval(() => void refresh(), 300_000);
    const onFocus = () => {
      if (Date.now() - lastAttempt >= 300_000) void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      c.abort();
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [settled?.article_12_receipt.escrow_id]);

  const signal = () => ctl.current?.signal ?? new AbortController().signal;

  const finishCreate = (data: CreateResult) => {
    setContract(data); setExistingId(data.escrow_id); setPending(null); setPreimage("");
  };

  const runCreate = async (body: CreateBody, auth: { macaroon: string; preimage: string } | null) => {
    if (busyRef.current) return;
    busyRef.current = true;
    const s = signal();
    setBusy(true); setError("");
    try {
      const out = await callEscrow("/v1/escrow/create", body, tokenRef.current, auth, s, validateCreate);
      if (s.aborted) return;
      if (out.kind === "ok") finishCreate(out.data);
      else if (out.kind === "challenge") { setPending({ op: "create", body, challenge: out.challenge }); setPreimage(""); }
      else { setError(out.message); setLastAction(() => () => void runCreate(body, auth)); }
    } catch { /* aborted */ } finally { busyRef.current = false; if (!s.aborted) setBusy(false); }
  };

  const runSettle = async (body: SettleBody, auth: { macaroon: string; preimage: string } | null) => {
    if (busyRef.current) return;
    busyRef.current = true;
    const s = signal();
    setBusy(true); setError("");
    try {
      const out = await callEscrow("/v1/escrow/settle", body, tokenRef.current, auth, s,
        (json) => {
          const data = validateSettle(json);
          return data?.article_12_receipt.escrow_id === body.escrow_id ? data : null;
        });
      if (s.aborted) return;
      if (out.kind === "ok") { setSettled(out.data); setPending(null); setPreimage(""); }
      else if (out.kind === "challenge") { setPending({ op: "settle", body, challenge: out.challenge }); setPreimage(""); }
      else { setError(out.message); setLastAction(() => () => void runSettle(body, auth)); }
    } catch { /* aborted */ } finally { busyRef.current = false; if (!s.aborted) setBusy(false); }
  };

  const createErrors = (): string | null => {
    if (![buyer, worker, taskHash].every((h) => HEX64.test(h))) return "Pubkeys and task hash must be 64 lowercase hex";
    if (!/^\d+$/.test(amount) || !Number.isSafeInteger(Number(amount)) || Number(amount) < 1) return "Amount must be a positive integer";
    return null;
  };

  const onCreate = () => {
    if (contract || pending) return;
    const err = createErrors();
    if (err) { setError(err); setLastAction(null); return; }
    void runCreate({ buyer_pubkey: buyer, worker_pubkey: worker, task_hash: taskHash, amount_sats: Number(amount) }, null);
  };

  const onUseExisting = () => {
    const id = existingId.trim();
    if (!id) { setError("Enter an escrow_id"); setLastAction(null); return; }
    setContract(null); setSettled(null); setError("");
    setExistingId(id);
  };

  const escrowId = contract?.escrow_id ?? existingId.trim();

  const onSettle = () => {
    if (pending) return;
    const capability = contract?.settlement_capability ?? existingCapability.trim();
    if (!token && !HEX64.test(capability)) { setError("Provide the creator-held settlement capability or create an escrow first."); setLastAction(null); return; }
    if (!escrowId || !trace.trim() || !result.trim()) { setError("escrow_id, execution trace and result payload are required"); setLastAction(null); return; }
    void runSettle({ escrow_id: escrowId, execution_trace: trace, result_payload: result,
      ...(capability ? { settlement_capability: capability } : {}) }, null);
  };

  const onSubmitPreimage = async () => {
    if (!pending) return;
    const p = await paymentRetryProof(preimage, pending.challenge.payment_hash);
    if (p === null) {
      setError("Preimage does not hash (SHA-256) to the challenge payment_hash. Nothing was sent."); setLastAction(null); return;
    }
    const auth = { macaroon: pending.challenge.macaroon, preimage: p };
    if (pending.op === "create") void runCreate(pending.body, auth);
    else void runSettle(pending.body, auth);
  };

  const exportJson = settled
    ? JSON.stringify({ create_response: contract && { ...contract, settlement_capability: undefined }, settle_response: settled }, null, 2)
    : null;
  const verifiedToll = settled?.article_12_receipt.lightning_settlement
    ? `Latest verified settlement: ${settled.article_12_receipt.lightning_settlement.amount_sats.toLocaleString("en-US")} sats`
    : ledgerUnavailable ? "L402 NWC Pipeline: Status temporarily unavailable"
    : ledgerStats === null ? "L402 NWC Pipeline: Connecting…"
    : "L402 NWC Pipeline: Active & Synchronized";
  const stage = settled ? 3 : contract || existingId.trim() ? 2 : pending?.op === "create" ? 1 : 0;
  const st = (n: number) => (stage > n ? "done" : stage === n ? "active" : "idle");
  const inp = (id: string, label: string, v: string, set: (s: string) => void, extra: Record<string, unknown> = {}) => (
    <label className="et-field">
      <span>{label}</span>
      <input value={v} onChange={(e) => set(e.target.value)} data-testid={`input-${id}`} spellCheck={false}
        autoComplete="off" disabled={busy} {...extra} />
    </label>
  );

  return (
    <section className="escrow-term" aria-labelledby="escrow-h" data-testid="panel-escrow">
      <div className="section-kicker">Live REST Escrow Terminal</div>
      <h2 id="escrow-h">Live REST Escrow · Proof-of-Execution Oracle (L402 + RFC 6962)</h2>
      <p className="et-sub">Real Lightning Network micropayments via L402 and Nostr Wallet Connect (NWC). Create an escrow, pay the server-issued L402 invoice with your own wallet, and settle against the live server.</p>
      <div className="et-tags" aria-live="polite">
        <EscrowNetworkTicker stats={ledgerStats} unavailable={ledgerUnavailable} />
        {settled && <span className="et-tag et-ok" data-testid="badge-settled">SERVER CONFIRMED: {settled.status}</span>}
        <span className="et-tag">LOCKED = RFC 6962 MERKLE COMMITMENT · OPENTIMESTAMPS READY · TECHNICAL AUDIT RECEIPT</span>
      </div>

      <div className="et-steps">
        <div className="et-step" data-state={st(0)} data-testid="stage-1">
          <div className="section-kicker">1 Create escrow</div>
          <p>Creation requires an L402 access fee; the server-quoted invoice amount is authoritative.
            {` Settlement toll preview: ${quoteSummary}.`}</p>
          {inp("buyer-pubkey", "Buyer pubkey (64 hex)", buyer, (s) => setBuyer(s.trim().toLowerCase()))}
          {inp("worker-pubkey", "Worker pubkey (64 hex)", worker, (s) => setWorker(s.trim().toLowerCase()))}
          {inp("task-hash", "Task hash (64 hex)", taskHash, (s) => setTaskHash(s.trim().toLowerCase()))}
          {inp("amount-sats", "Amount (sats)", amount, (s) => setAmount(s.trim()), { inputMode: "numeric" })}
          <button type="button" className="sim-run" onClick={onCreate} disabled={busy || !!contract || !!pending}
            data-testid="button-create-escrow"><Lock size={15} aria-hidden="true" /> Create escrow</button>
        </div>

        <div className="et-step" data-state={st(1)} data-testid="stage-2">
          <div className="section-kicker">2 Contract</div>
          {contract ? (
            <div data-testid="text-contract">
              <span className="et-tag">{contract.status} (local commitment)</span>
              <p><code>escrow_id {contract.escrow_id}</code></p>
              <p><code>payment_hash {contract.payment_hash}</code></p>
              <p>Amount {contract.amount_sats} sats · Settle toll from contract: <strong data-testid="text-contract-toll">{contract.toll_fee_sats} sats</strong></p>
            </div>
          ) : <p>No contract created in this session. Recover an existing one to retry settlement without creating again.</p>}
          {inp("escrow-id", "Existing escrow_id (recovery)", existingId, setExistingId, { disabled: busy || !!contract })}
          {!contract && inp("settlement-capability", "Private settlement capability (recovery)", existingCapability, setExistingCapability, { type: "password" })}
          {contract && <>
            <p>Save your private settlement capability for recovery. Do not publish it.</p>
            <CopyJsonButton text={JSON.stringify({ escrow_id: contract.escrow_id, settlement_capability: contract.settlement_capability })}
              testId="button-copy-settlement-capability" label="Copy Private Recovery Capability" copiedLabel="Copied!" />
          </>}
          {!contract && <button type="button" className="control-button" onClick={onUseExisting} disabled={busy}
            data-testid="button-use-existing-escrow">Use existing escrow_id</button>}
        </div>

        <div className="et-step" data-state={st(2)} data-testid="stage-3">
          <div className="section-kicker">3 Settle</div>
          <p>Settle is charged exactly the contract toll_fee_sats; no separate access fee.</p>
          <label className="et-field"><span>Execution trace</span>
            <textarea value={trace} onChange={(e) => setTrace(e.target.value)} rows={3} disabled={busy}
              data-testid="input-execution-trace" /></label>
          <label className="et-field"><span>Result payload</span>
            <textarea value={result} onChange={(e) => setResult(e.target.value)} rows={3} disabled={busy}
              data-testid="input-result-payload" /></label>
          <button type="button" className="sim-run" onClick={onSettle} disabled={busy || !!pending || !!settled || !escrowId}
            data-testid="button-settle-escrow"><Send size={15} aria-hidden="true" /> Request settlement</button>
          {settled && <p><code data-testid="text-preimage">preimage {settled.preimage}</code></p>}
          {settled && <p><code data-testid="text-merkle-root">merkle_root {settled.merkle_root}</code></p>}
        </div>
      </div>

      {pending && (
        <div className="et-pay" data-testid="panel-l402-challenge" role="region" aria-label="Payment required">
          <div className="section-kicker">Payment required for {pending.op} · {pending.challenge.amount_sats} sats</div>
          <p>Pay this invoice with any Lightning wallet (Cash App, CoinOS, Phoenix, Alby, etc.). Paste a 64-hex preimage if your wallet provides one, or leave blank and click Verify to confirm payment directly via the server NWC oracle.</p>
          <CodeBlock code={pending.challenge.invoice} language="code" testId="text-invoice" />
          <p><code data-testid="text-challenge-hash">payment_hash {pending.challenge.payment_hash}</code></p>
          <label className="et-field"><span>Payer preimage (64 hex, optional)</span>
            <input value={preimage} onChange={(e) => setPreimage(e.target.value.trim())} spellCheck={false} autoComplete="off"
              disabled={busy} data-testid="input-preimage" /></label>
          <div className="et-actions">
            <button type="button" className="sim-run" onClick={() => void onSubmitPreimage()} disabled={busy}
              data-testid="button-submit-preimage"><ShieldCheck size={15} aria-hidden="true" /> Verify and retry request</button>
            <button type="button" className="control-button" onClick={() => { setPending(null); setPreimage(""); }} disabled={busy}
              data-testid="button-discard-challenge">Discard challenge</button>
          </div>
        </div>
      )}

      <div className="et-actions">
        <span className="et-metric" data-testid="metric-tolls" role="status">
          {verifiedToll}
        </span>
        <span className="et-baseline" data-testid="metric-current-toll" role="status">
          Settlement toll preview: {quoteSummary}. Server-issued invoice and contract prices are authoritative.
        </span>
        {busy && <span className="et-baseline" role="status" data-testid="status-busy">Contacting server…</span>}
        <CopyJsonButton text={exportJson} testId="button-copy-escrow-proof"
          label="Copy Server Receipt (JSON)" copiedLabel="Copied to Clipboard!" />
      </div>

      {error && <div className="et-err" role="alert" data-testid="text-escrow-error">{error}{" "}
        {lastAction && <button type="button" className="control-button" onClick={lastAction} disabled={busy}
          data-testid="button-retry-escrow"><RotateCcw size={13} aria-hidden="true" /> Retry</button>}</div>}

      {settled && (
        <>
          <div className="section-kicker">Server response · Article 12 receipt (record-keeping aid, not legal certification)</div>
          <CodeBlock code={exportJson ?? ""} language="json" testId="text-escrow-proof" />
        </>
      )}
      <footer className="et-admin-footer">
        <div className="et-form">
          <details>
            <summary>Optional Admin Override</summary>
            {inp("operator-token", "Operator token (X-Escrow-Operator-Token, kept in memory only)", token, setToken, { type: "password" })}
          </details>
        </div>
      </footer>
    </section>
  );
}
