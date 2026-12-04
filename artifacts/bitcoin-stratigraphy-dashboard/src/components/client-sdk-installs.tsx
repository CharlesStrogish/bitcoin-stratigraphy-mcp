// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import { CopyTextButton } from "./command-center/copy-text-button";
import "./client-sdk-installs.css";

const CLIENT_INSTALLS = [
  { id: "python", command: "pip install bitcoin-stratigraphy-enterprise" },
  { id: "typescript", command: "npm install @bitcoin-stratigraphy/sdk" },
] as const;

export function ClientSdkInstalls() {
  return (
    <aside
      className="client-sdk-installs"
      aria-labelledby="client-sdk-installs-title"
      data-testid="client-sdk-installs"
    >
      <h4 id="client-sdk-installs-title">
        Fail-Closed Client SDKs (Live on PyPI &amp; npm)
      </h4>
      <div className="client-sdk-install-grid">
        {CLIENT_INSTALLS.map(({ id, command }) => (
          <div className="cc-install" key={id}>
            <div className="cc-install-command">
              <code data-testid={`text-client-install-${id}`}>{command}</code>
            </div>
            <CopyTextButton
              text={command}
              label="Copy"
              context={`${id === "python" ? "Python" : "TypeScript"} client install command`}
              copiedLabel="Copied command"
              description={`Copy “${command}” to the clipboard`}
              testId={`button-copy-client-${id}`}
              variant="compact"
            />
          </div>
        ))}
      </div>
      <a
        href={`${import.meta.env.BASE_URL}docs`}
        data-testid="link-client-sdk-docs"
      >
        View all 4 live SDKs &amp; $0.005 x402 guards →
      </a>
    </aside>
  );
}
