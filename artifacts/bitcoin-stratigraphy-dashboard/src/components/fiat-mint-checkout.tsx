import { useEffect, useRef, useState } from "react";
import {
  createFiatMintCheckout,
  getFiatMintStatus,
  claimFiatMintMacaroon,
  type ScannerCreditGrant,
} from "@workspace/api-client-react";

type Status =
  | "loading"
  | "none"
  | "checkout"
  | "paid"
  | "paying"
  | "ready"
  | "delivered"
  | "failed";

/** The only persistent browser state is a server-set HttpOnly ownership cookie. */
const credential = (grant: ScannerCreditGrant | PassGrant) =>
  "pass" in grant ? grant.pass : grant.macaroon;

/** Card purchases now reveal a pass; earlier purchases reveal scanner credits. */
type PassGrant = { pass: string; balance_micro_usd: number; expires_at: string };

export default function FiatMintCheckout({
  lightningPending = false,
  onPendingChange,
  onContinuity,
}: {
  lightningPending?: boolean;
  onPendingChange?: (pending: boolean) => void;
  onContinuity?: (failure: unknown) => boolean;
}) {
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const statusRequest = useRef<ReturnType<typeof getFiatMintStatus> | null>(
    null,
  );
  const [grant, setGrant] = useState<ScannerCreditGrant | PassGrant | null>(null);
  const [copied, setCopied] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    onPendingChange?.(
      busy ||
        checking ||
        ["checkout", "paid", "paying", "ready"].includes(status),
    );
  }, [busy, checking, status, onPendingChange]);
  const options = () => ({
    credentials: "same-origin" as const,
    cache: "no-store" as const,
    signal: AbortSignal.timeout(25_000),
  });

  async function refresh({ preserveError = false } = {}) {
    let request: ReturnType<typeof getFiatMintStatus> | null = null;
    try {
      request = statusRequest.current ?? getFiatMintStatus(options());
      statusRequest.current = request;
      const response = await request;
      if (alive.current) {
        setStatus(response.status);
        if (!preserveError || !["none", "checkout"].includes(response.status))
          setError("");
      }
      return response.status;
    } catch {
      if (alive.current) {
        setStatus((s) => (s === "loading" ? "none" : s));
        setError(
          "Stripe Checkout is not configured or purchase recovery is unavailable. No new payment has been started.",
        );
      }
      return null;
    } finally {
      if (statusRequest.current === request) statusRequest.current = null;
    }
  }
  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!["checkout", "paid", "paying"].includes(status)) return;
    let count = 0;
    const timer = setInterval(() => {
      if (++count >= 40) {
        clearInterval(timer);
        return;
      }
      if (!checkingRef.current) void refresh({ preserveError: true });
    }, 15_000);
    return () => clearInterval(timer);
  }, [status]);

  async function checkOriginalPurchase() {
    if (busy || checkingRef.current) return;
    checkingRef.current = true;
    setChecking(true);
    setError("");
    try {
      const next = await refresh();
      if (!alive.current) return;
      if (next === "checkout") {
        setError(
          "The original Stripe Checkout is still unpaid. Resume Stripe Checkout to complete it; no new purchase has been created.",
        );
      } else if (next === "none") {
        setError(
          "No original purchase was found in this browser. Use the browser where you started checkout, or contact the operator before paying again.",
        );
      }
    } finally {
      checkingRef.current = false;
      if (alive.current) setChecking(false);
    }
  }

  async function checkout() {
    if (busy || checkingRef.current) return;
    setBusy(true);
    setError("");
    try {
      const session = await createFiatMintCheckout({}, options());
      if (!session.url.startsWith("https://checkout.stripe.com/"))
        throw new Error("Unexpected checkout URL");
      window.location.assign(session.url);
    } catch (failure) {
      if (onContinuity?.(failure)) {
        setError(
          "Fiat gateway offline — native Lightning is active below. This does not cancel an existing card purchase. Pay only if you have not paid by card.",
        );
        return;
      }
      setError(
        "Checkout could not be opened. Check the original purchase before trying again.",
      );
      void refresh({ preserveError: true });
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function claim() {
    if (busy || checkingRef.current) return;
    setBusy(true);
    setError("");
    try {
      const result = await claimFiatMintMacaroon(options());
      if (alive.current) {
        setGrant(result);
        setStatus("delivered");
      }
    } catch {
      if (alive.current)
        setError(
          "Credential reveal was interrupted or already completed. Contact the operator; do not purchase again.",
        );
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section
      className="fn-prepaid-mint"
      aria-labelledby="fiat-mint-title"
      data-testid="fiat-mint-checkout"
    >
      <h3 id="fiat-mint-title" className="fn-h3">
        Buy with Credit Card
      </h3>
      <p className="fn-hint">
        $500 Universal Prepaid Pass · $500.00 balance, valid 365 days on paid MCP tools, all 7 paid REST guard routes ($0.005–$0.018 per call) and /api/scanner.
      </p>
      <p className="fn-note">
        No Lightning wallet required. Send the pass as{" "}
        <code>Authorization: Bearer &lt;pass&gt;</code> or{" "}
        <code>X-BS-Pass: &lt;pass&gt;</code>. Provided AS-IS: verification
        receipts and technical guardrails, with no legal compliance warranty.
      </p>
      {!grant && (status === "none" || status === "checkout") && (
        <button
          type="button"
          className="fn-btn"
          disabled={busy || checking || lightningPending}
          onClick={() => void checkout()}
          data-testid="button-card-checkout"
        >
          {busy
            ? "Opening Stripe…"
            : status === "checkout"
              ? "Resume Stripe Checkout"
              : "Buy with Credit Card"}
        </button>
      )}
      {lightningPending && (
        <p className="fn-hint">
          Finish or dismiss the original Lightning invoice before starting a
          card purchase.
        </p>
      )}
      {(status === "paid" || status === "paying") && (
        <p className="fn-status" role="status">
          Card payment confirmed. Your pass is being issued. Do not pay again.
        </p>
      )}
      {status === "ready" && (
        <>
          <p className="fn-msg" role="status">
            Your pass is ready. Reveal only when you are ready to copy: it is
            shown once.
          </p>
          <button
            type="button"
            className="fn-btn fn-btn-primary"
            disabled={busy || checking}
            onClick={() => void claim()}
          >
            Reveal pass once
          </button>
        </>
      )}
      {grant && (
        <>
          <p className="fn-msg" role="alert">
            Copy immediately. This credential will not be displayed again after
            you leave.
          </p>
          <textarea
            aria-label="Prepaid credential"
            className="fn-textarea"
            readOnly
            rows={4}
            value={credential(grant)}
            autoComplete="off"
            spellCheck={false}
            onFocus={(e) => e.currentTarget.select()}
          />
          {"pass" in grant ? (
            <p className="fn-hint">
              ${(grant.balance_micro_usd / 1_000_000).toFixed(2)} balance ·
              expires {new Date(grant.expires_at).toLocaleString()}. Use{" "}
              <code>Authorization: Bearer &lt;pass&gt;</code> or{" "}
              <code>X-BS-Pass: &lt;pass&gt;</code>.
            </p>
          ) : (
            <p className="fn-hint">
              100 calls · POST /api/scanner · expires{" "}
              {new Date(grant.valid_until * 1000).toLocaleString()}. Use{" "}
              <code>Authorization: Macaroon &lt;token&gt;</code>.
            </p>
          )}
          <button
            type="button"
            className="fn-btn"
            onClick={() => {
              if (!navigator.clipboard) {
                setError("Select and copy the credential manually.");
                return;
              }
              void navigator.clipboard.writeText(credential(grant)).then(
                () => setCopied(true),
                () =>
                  setError(
                    "Clipboard unavailable. Select and copy the credential manually.",
                  ),
              );
            }}
          >
            {copied ? "Copied" : "Copy credential"}
          </button>
          <button
            type="button"
            className="fn-btn"
            onClick={() => setGrant(null)}
          >
            Discard from page
          </button>
        </>
      )}
      {!grant && status === "delivered" && (
        <p className="fn-hint">
          This purchase's credential has already been revealed. It is not
          displayed again.
        </p>
      )}
      {status === "failed" && (
        <p role="alert" className="fn-msg fn-msg-error">
          Treasury funding failed. Contact the operator; do not pay again.
        </p>
      )}
      {status !== "none" && !grant && (
        <button
          type="button"
          className="fn-btn fn-btn-quiet"
          disabled={busy || checking}
          aria-busy={checking}
          onClick={() => void checkOriginalPurchase()}
          data-testid="button-card-check-original"
        >
          {checking ? "Checking original purchase…" : "Check original purchase"}
        </button>
      )}
      {error && (
        <p role="alert" className="fn-msg fn-msg-error">
          {error}
        </p>
      )}
    </section>
  );
}
