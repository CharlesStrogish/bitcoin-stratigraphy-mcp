import React, { type ReactNode, useEffect, useRef, useState } from "react";

export function fallbackCopy(text: string): boolean {
  if (typeof document === "undefined") return false;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.setAttribute("aria-hidden", "true");
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  ta.style.top = "0";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  const payload = text.trim();
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    try {
      await navigator.clipboard.writeText(payload);
      return true;
    } catch {
      return fallbackCopy(payload);
    }
  }
  return fallbackCopy(payload);
}

export interface CopyButtonProps {
  text: string;
  ariaLabel?: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  testId?: string;
  dataCopyAttr?: "block" | "value";
}

export function CopyButton({
  text,
  ariaLabel = "Copy code to clipboard",
  label = "Copy",
  copiedLabel = "Copied",
  className = "",
  testId,
  dataCopyAttr = "value",
}: CopyButtonProps) {
  const [copied, setCopied] = useState<"idle" | "ok" | "err">("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyToClipboard(text);
    setCopied(ok ? "ok" : "err");
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied("idle");
    }, 2000);
  };

  return (
    <>
      <button
        type="button"
        className={`bs-code-btn bs-code-copy-btn${copied === "ok" ? " is-copied" : ""}${className ? ` ${className}` : ""}`}
        data-bs-copy={dataCopyAttr === "block" ? "" : undefined}
        data-bs-copy-value={dataCopyAttr === "value" ? text.trim() : undefined}
        data-testid={testId}
        aria-label={ariaLabel}
        aria-live="polite"
        onClick={() => {
          void handleCopy();
        }}
      >
        {copied === "ok" ? copiedLabel : copied === "err" ? "Copy failed" : label}
      </button>
    </>
  );
}

export interface CopyValueBoxProps {
  value: string;
  badgeLabel: string;
  ariaLabel?: string;
  codeTestId?: string;
  copyTestId?: string;
  dataRegressionSha256?: string;
}

export function CopyValueBox({
  value,
  badgeLabel,
  ariaLabel = "Copy hash to clipboard",
  codeTestId,
  copyTestId,
  dataRegressionSha256,
}: CopyValueBoxProps) {
  const trimmed = value.trim();
  return (
    <div className="bs-hash-box" data-bs-hash-box="">
      <div className="bs-code-header">
        <span className="bs-code-lang">{badgeLabel}</span>
        <div className="bs-code-actions">
          <CopyButton
            text={trimmed}
            ariaLabel={ariaLabel}
            testId={copyTestId}
            dataCopyAttr="value"
          />
        </div>
      </div>
      <div className="bs-hash-body">
        <code
          data-testid={codeTestId}
          data-regression-sha256={dataRegressionSha256}
        >
          {trimmed}
        </code>
      </div>
    </div>
  );
}

export interface CodeBlockProps {
  code: string;
  renderedCode?: ReactNode;
  language?: string;
  badgeLabel?: string;
  ariaLabel?: string;
  copyLabel?: string;
  className?: string;
  preClassName?: string;
  testId?: string;
  copyTestId?: string;
  dataCopyText?: string;
}

export function CodeBlock({
  code,
  renderedCode,
  language,
  badgeLabel,
  ariaLabel,
  copyLabel = "Copy code to clipboard",
  className = "",
  preClassName = "",
  testId,
  copyTestId,
  dataCopyText,
}: CodeBlockProps) {
  const [wrapOverride, setWrapOverride] = useState<boolean | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [copied, setCopied] = useState<"idle" | "ok" | "err">("idle");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 640px)");
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener?.("change", sync);
    return () => {
      mq.removeEventListener?.("change", sync);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const isWrapped = wrapOverride !== null ? wrapOverride : isMobile;
  const badge = (badgeLabel || language || "CODE").trim().toUpperCase();
  const langClass = language
    ? `language-${language.trim().toLowerCase()}`
    : undefined;
  const modeClass =
    wrapOverride === true
      ? " is-wrapped"
      : wrapOverride === false
        ? " is-scroll"
        : "";

  const handleCopy = async () => {
    const ok = await copyToClipboard(code);
    setCopied(ok ? "ok" : "err");
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setCopied("idle");
    }, 2000);
  };

  return (
    <div
      className={`bs-code-block${modeClass}${className ? ` ${className}` : ""}`}
      data-bs-code-block=""
    >
      <div className="bs-code-header">
        <span className="bs-code-lang">{badge}</span>
        <div className="bs-code-actions">
          <button
            type="button"
            className="bs-code-btn bs-code-wrap-btn"
            data-bs-wrap=""
            aria-pressed={isWrapped}
            aria-label="Toggle line wrapping"
            onClick={() => setWrapOverride(!isWrapped)}
          >
            {isWrapped ? "Scroll" : "Wrap"}
          </button>
          <button
            type="button"
            className={`bs-code-btn bs-code-copy-btn${copied === "ok" ? " is-copied" : ""}`}
            data-bs-copy=""
            data-testid={copyTestId}
            aria-label={copyLabel}
            aria-live="polite"
            onClick={() => {
              void handleCopy();
            }}
          >
            {copied === "ok"
              ? "Copied"
              : copied === "err"
                ? "Copy failed"
                : "Copy"}
          </button>
        </div>
      </div>
      <pre
        tabIndex={0}
        className={preClassName || undefined}
        aria-label={ariaLabel}
        data-testid={testId}
        data-copy-text={dataCopyText}
      >
        <code className={langClass}>{renderedCode ?? code}</code>
      </pre>
      <span className="bs-code-sr-status" role="status" aria-live="polite">
        {copied === "ok"
          ? "Code copied to clipboard."
          : copied === "err"
            ? "Copy failed. Select and copy manually."
            : ""}
      </span>
    </div>
  );
}
