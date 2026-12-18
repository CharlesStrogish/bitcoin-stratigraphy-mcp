// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

// The dashboard keeps its own customer-facing copy; the published API brief
// retains the original five-question questionnaire and subject metadata.
const frontend = await tsImport(
  "../artifacts/bitcoin-stratigraphy-dashboard/src/lib/ciso-intake.ts",
  import.meta.url,
);
const backend = await tsImport(
  "../artifacts/api-server/src/lib/enterprise-due-diligence.ts",
  import.meta.url,
);
const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("dashboard CISO intake retains the published brief's subject, link, and questionnaire metadata", () => {
  assert.deepEqual(
    frontend.CISO_INTAKE_QUESTIONNAIRE,
    backend.CISO_INTAKE_QUESTIONNAIRE,
  );
  assert.equal(frontend.CISO_INTAKE_SUBJECT, backend.CISO_INTAKE_SUBJECT);
  assert.equal(
    `/${frontend.DUE_DILIGENCE_BRIEF_PATH}`,
    backend.DUE_DILIGENCE_BRIEF_PATH,
  );
  const { intake } = backend.enterpriseDueDiligenceBrief;
  assert.equal(intake.mailto, backend.cisoIntakeMailto());
  assert.equal(intake.subject, frontend.CISO_INTAKE_SUBJECT);
  assert.deepEqual(intake.questionnaire, frontend.CISO_INTAKE_QUESTIONNAIRE);
});

test("CISO mailto and clipboard contain the exact self-serve waiver worksheet", () => {
  const mailto = new URL(frontend.CISO_MAILTO_HREF);
  assert.equal(mailto.protocol, "mailto:");
  assert.equal(mailto.pathname, "licensing@bitcoinstratigraphy.com");
  assert.equal(
    mailto.searchParams.get("subject"),
    "Commercial Exemption License Inquiry — Bitcoin Stratigraphy Data Engine",
  );
  const body = mailto.searchParams.get("body");
  const expected = [
    "=== BITCOIN STRATIGRAPHY: CISO INTAKE TEMPLATE ===",
    "Free, centralized APIs carry maximum cross-vendor liability.",
    "The only engine providing mathematically non-repudiable Article 12 Flight Recorders, shifting liability off the enterprise.",
    "",
    "Internal due-diligence worksheet only. AGPLv3 Commercial Copyright Waivers are purchased self-serve at https://bitcoinstratigraphy.com/#enterprise-licensing; no custom quote or negotiation is offered.",
    "",
    "Enterprise / Organization Name:",
    "",
    "Primary AI Use Case & Estimated Swarm Size (Number of Active Agents):",
    "",
    "Target Deployment Environment (e.g., On-Prem, Private VPC, Air-Gapped):",
    "",
    "What specific regulatory frameworks (e.g., EU AI Act Article 12, SOC 2 Type II, FINRA) govern your internal AI swarm's telemetry and data retention requirements?",
    "",
    "Selected waiver tier (swarm_monthly $2,500 / swarm_annual $25,000 / global_monthly $25,000 / global_annual $250,000, quoted in BTC):",
    "",
    "[ ] All prepaid MCP Macro-Macaroons, Scanner Packs, and AGPLv3 Commercial Copyright Waivers are 100% self-serve and provided STRICTLY AS-IS, WITH ALL FAULTS. Zero SLAs, zero uptime warranties, zero indemnity, zero custom MSAs, zero vendor questionnaires, and zero support obligations. Full source code is publicly inspectable under AGPLv3 for independent self-hosting. Payment for a Commercial Copyright Waiver strictly grants a time-locked, non-negotiable waiver from AGPLv3 Section 13 network source-disclosure requirements for the specified term, anchored cryptographically to your confirmed Bitcoin transaction.",
  ];
  assert.equal(body, expected.join("\r\n"));
  assert.equal(frontend.cisoIntakeTemplate("\r\n"), body);
  assert.equal(frontend.CISO_INTAKE_COPY_TEXT, expected.join("\n"));
  assert.deepEqual(
    frontend.CISO_INTAKE_QUESTIONNAIRE.map(({ number, topic }) => [
      number,
      topic,
    ]),
    [
      [1, "Swarm Scale"],
      [2, "Event Throughput"],
      [3, "Target Infrastructure (VPC vs. Air-Gapped Bare Metal)"],
      [
        4,
        "Regulatory & EU AI Act Article 12 / Article 26(6) 6-Month Retention Scope",
      ],
      [5, "In-House Technical Stewardship"],
    ],
  );
  assert.doesNotMatch(body, /Due-diligence brief:|Answer:|Event Throughput:/);
  assert.equal(
    frontend.CISO_INTAKE_QUESTIONNAIRE[4].question,
    "Which independently verifiable receipt exports and issuer-key rotation controls will your organization operate in-house?",
  );
  assert.doesNotMatch(body, /Automated Compliance SLAs|Tier II|\$250k/);
});

test("enterprise liability copy is concise and high-contrast without changing the hero layout", () => {
  const source = read(
    "artifacts/bitcoin-stratigraphy-dashboard/src/pages/enterprise.tsx",
  ).replace(/\s+/g, " ");
  assert.match(source, /<p className="subtitle"> <strong className="text-foreground font-semibold"> Shared, mutable cloud logs create evidentiary blind spots during cross-vendor AI incidents\./);
  assert.match(source, /<span className="text-foreground"> Deploy zero-custody AI agent security behind your own firewall—delivering tamper-evident Ed25519 \+ NIST FIPS 205 receipts, RFC 6962 Article 12 Flight Recorders, and MIT-licensed offline verification, alongside enterprise AWS Billing USD and Stripe wholesale routing\./);
  assert.match(source, /className="ent-hero"/);
  assert.match(source, /className="ent-cta-row"/);
});

test("Enterprise and Compliance pages route licensing to the self-serve waiver and keep intake actions", () => {
  for (const [page, prefixes] of [
    ["enterprise", ["hero", "bottom"]],
    ["compliance", ["compliance"]],
  ]) {
    const source = read(
      `artifacts/bitcoin-stratigraphy-dashboard/src/pages/${page}.tsx`,
    );
    assert.doesNotMatch(source, /CISO_MAILTO_HREF/, page);
    assert.match(source, /const MAIL = `\$\{BASE\}#enterprise-licensing`;/, page);
    assert.doesNotMatch(source, /["'`]mailto:/, page);
    assert.deepEqual(
      [
        ...source.matchAll(/<CisoIntakeActions testIdPrefix="([^"]+)" \/>/g),
      ].map((match) => match[1]),
      prefixes,
      page,
    );
  }
  const actions = read(
    "artifacts/bitcoin-stratigraphy-dashboard/src/components/ciso-intake-actions.tsx",
  );
  assert.ok(actions.includes("Copy CISO Intake Template"));
  assert.ok(
    actions.includes("Download / View CISO Due-Diligence Brief (JSON)"),
  );
  assert.ok(
    actions.includes(
      "href={`${import.meta.env.BASE_URL}${DUE_DILIGENCE_BRIEF_PATH}`}",
    ),
  );
});
