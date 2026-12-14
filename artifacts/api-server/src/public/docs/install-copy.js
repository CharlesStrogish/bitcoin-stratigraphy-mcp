// Cookbook install commands and code blocks are static: copying never installs or pays anything.
(function () {
  "use strict";

  async function writeClipboard(text, focusTarget) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const field = document.createElement("textarea");
    field.value = text;
    if (typeof field.setAttribute === "function") {
      field.setAttribute("readonly", "");
      field.setAttribute("aria-hidden", "true");
    }
    field.style.position = "fixed";
    field.style.left = "-9999px";
    field.style.opacity = "0";
    document.body.append(field);
    try {
      if (typeof field.focus === "function") field.focus();
      field.select();
      if (!document.execCommand("copy")) throw new Error("Copy unavailable");
    } finally {
      field.remove();
      focusTarget?.focus?.();
    }
  }

  function showButtonFeedback(button, ok) {
    if (!button || !("textContent" in button)) return;
    button.textContent = ok ? "Copied" : "Copy failed";
    button.classList?.toggle?.("is-copied", ok);
    if (typeof setTimeout === "function") {
      if (typeof clearTimeout === "function") clearTimeout(button._bsTimer);
      button._bsTimer = setTimeout(() => {
        button.textContent = "Copy";
        button.classList?.remove?.("is-copied");
      }, 2000);
    }
  }

  // Bind static install-command buttons directly (also works in minimal DOM sandboxes).
  document.querySelectorAll("[data-copy-text]").forEach((button) => {
    button.addEventListener("click", async () => {
      const command = button.getAttribute("data-copy-text");
      const status = document.getElementById("install-copy-status");
      try {
        await writeClipboard(command, button);
        showButtonFeedback(button, true);
        if (status) status.textContent = "Install command copied to clipboard.";
      } catch {
        showButtonFeedback(button, false);
        if (status) {
          status.textContent = "Copy failed. Select the command and copy manually.";
        }
      }
    });
  });

  if (typeof document.addEventListener !== "function") return;

  const mobileQuery =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 640px)")
      : { matches: false };

  function isWrapped(block) {
    if (block.classList.contains("is-wrapped")) return true;
    if (block.classList.contains("is-scroll")) return false;
    return mobileQuery.matches;
  }

  function syncWrap(block) {
    const btn = block.querySelector("[data-bs-wrap]");
    if (!btn) return;
    const wrapped = isWrapped(block);
    btn.textContent = wrapped ? "Scroll" : "Wrap";
    btn.setAttribute("aria-pressed", wrapped ? "true" : "false");
  }

  function syncAll() {
    document.querySelectorAll("[data-bs-code-block]").forEach(syncWrap);
  }

  document.addEventListener("click", async (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== "function") return;

    const wrapBtn = target.closest("[data-bs-wrap]");
    if (wrapBtn) {
      const block = wrapBtn.closest("[data-bs-code-block]");
      if (!block) return;
      const next = !isWrapped(block);
      block.classList.toggle("is-wrapped", next);
      block.classList.toggle("is-scroll", !next);
      syncWrap(block);
      return;
    }

    const button = target.closest("[data-bs-copy]:not([data-copy-text])");
    if (!button) return;
    const block = button.closest("[data-bs-code-block]");
    const codeEl = block?.querySelector("code") || block?.querySelector("pre");
    const text = (codeEl?.textContent ?? "").trim();
    const status = block?.querySelector(".bs-code-sr-status");
    try {
      await writeClipboard(text, button);
      showButtonFeedback(button, true);
      if (status) status.textContent = "Code copied to clipboard.";
    } catch {
      showButtonFeedback(button, false);
      if (status) {
        status.textContent = "Copy failed. Select the code and copy manually.";
      }
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncAll);
  } else {
    syncAll();
  }
  mobileQuery.addEventListener?.("change", syncAll);
})();
