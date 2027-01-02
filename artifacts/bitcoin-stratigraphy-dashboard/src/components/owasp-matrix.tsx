// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import React from "react";
import { AGENTIC_MATRIX, BOUNDARY, MCP_MATRIX, SOURCE_REPOSITORY, type MatrixRow } from "../lib/owasp-matrix";

function Rows({ title, rows }: { title: string; rows: readonly MatrixRow[] }) {
  return (
    <>
      <h3>{title}</h3>
      {rows.map((item) => (
        <div className="sec-block sec-matrix-row" key={item.id} data-testid={`matrix-${item.id}`}>
          <h4>{item.id} · {item.threat}</h4>
          <p><strong>Boundary status:</strong> {item.status}</p>
          <p>{item.mechanism}</p>
          <ul aria-label={`${item.id} source files`}>
            {item.paths.map((path) => (
              <li key={path}>
                <a href={`${SOURCE_REPOSITORY}/blob/main/${path}`} target="_blank" rel="noopener noreferrer">
                  <code>{path}</code>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

export function OwaspMatrix() {
  return (
    <section id="owasp-matrix" aria-labelledby="owasp-matrix-title" data-testid="section-owasp-matrix">
      <h2 id="owasp-matrix-title">OWASP Control Boundary Matrix</h2>
      <p>
        What this server does, and does not do, about each risk. This is a self-assessment, not an OWASP
        certification or an independent audit.
      </p>
      <ul>
        <li><strong>{BOUNDARY.enforced}:</strong> the server refuses the request, within the scope stated in the row.</li>
        <li><strong>{BOUNDARY.partial}:</strong> the server detects, records or limits only part of the risk; the caller must act.</li>
        <li><strong>{BOUNDARY.caller}:</strong> the control belongs to the client, host or operator.</li>
      </ul>
      <Rows title="OWASP Top 10 for Agentic Applications (ASI01–ASI10)" rows={AGENTIC_MATRIX} />
      <Rows title="OWASP MCP Top 10 (MCP01–MCP10, 2025 beta)" rows={MCP_MATRIX} />
    </section>
  );
}
