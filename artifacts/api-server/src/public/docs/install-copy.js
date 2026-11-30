// Cookbook install commands are static: copying never installs or pays anything.
document.querySelectorAll("[data-copy-text]").forEach((button) => {
  button.addEventListener("click", async () => {
    const command = button.getAttribute("data-copy-text");
    const status = document.getElementById("install-copy-status");
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(command);
      } else {
        const field = document.createElement("textarea");
        field.value = command;
        field.style.position = "fixed";
        field.style.opacity = "0";
        document.body.append(field);
        try {
          field.select();
          if (!document.execCommand("copy")) throw new Error("Copy unavailable");
        } finally {
          field.remove();
          button.focus();
        }
      }
      status.textContent = "Install command copied to clipboard.";
    } catch {
      status.textContent = "Copy failed. Select the command and copy manually.";
    }
  });
});
