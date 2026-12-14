(function () {
  "use strict";
  var mobileQuery = window.matchMedia("(max-width: 640px)");

  function isBlockWrapped(block) {
    if (block.classList.contains("is-wrapped")) return true;
    if (block.classList.contains("is-scroll")) return false;
    return mobileQuery.matches;
  }

  function syncWrapButton(block) {
    var btn = block.querySelector("[data-bs-wrap]");
    if (!btn) return;
    var wrapped = isBlockWrapped(block);
    btn.textContent = wrapped ? "Scroll" : "Wrap";
    btn.setAttribute("aria-pressed", wrapped ? "true" : "false");
  }

  function syncAll() {
    document.querySelectorAll("[data-bs-code-block]").forEach(syncWrapButton);
  }

  function copyRaw(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).then(
        function () {
          return true;
        },
        function () {
          return fallbackCopy(text);
        },
      );
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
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
    var ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (_e) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target || typeof target.closest !== "function") return;

    var wrapBtn = target.closest("[data-bs-wrap]");
    if (wrapBtn) {
      var wrapBlock = wrapBtn.closest("[data-bs-code-block]");
      if (!wrapBlock) return;
      var nextWrapped = !isBlockWrapped(wrapBlock);
      wrapBlock.classList.toggle("is-wrapped", nextWrapped);
      wrapBlock.classList.toggle("is-scroll", !nextWrapped);
      syncWrapButton(wrapBlock);
      return;
    }

    var copyBtn = target.closest("[data-bs-copy]");
    if (copyBtn) {
      var block = copyBtn.closest("[data-bs-code-block]");
      if (!block) return;
      var codeEl = block.querySelector("code") || block.querySelector("pre");
      if (!codeEl) return;
      var rawText = (codeEl.textContent || "").trim();
      var statusEl = block.querySelector(".bs-code-sr-status");
      copyRaw(rawText).then(function (ok) {
        copyBtn.textContent = ok ? "Copied" : "Copy failed";
        copyBtn.classList.toggle("is-copied", ok);
        if (statusEl) {
          statusEl.textContent = ok
            ? "Code copied to clipboard."
            : "Copy failed. Select and copy manually.";
        }
        clearTimeout(copyBtn._bsTimer);
        copyBtn._bsTimer = setTimeout(function () {
          copyBtn.textContent = "Copy";
          copyBtn.classList.remove("is-copied");
          if (statusEl) statusEl.textContent = "";
        }, 2000);
      });
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncAll);
  } else {
    syncAll();
  }
  if (typeof mobileQuery.addEventListener === "function") {
    mobileQuery.addEventListener("change", syncAll);
  }
})();
