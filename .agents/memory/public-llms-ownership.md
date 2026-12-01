---
name: Public llms.txt ownership
description: The intended owner and tradeoff for the public agent-discovery document.
---

The public `/llms.txt` should show the frontend-maintained agent-discovery document, not the API's older generated guide.

**Why:** The user explicitly chose to replace the API guide at the public URL. The API still implements its own route, but the artifact proxy previously gave that route precedence over the frontend's static file.

**How to apply:** If routing changes again, preserve the frontend document as the public response unless the user requests a different owner. Check the current `proof.ground` implementation before describing its result; the tool contract has changed since this note was first written. Keep the declared CC BY license distinct from "Open/L402," which describes access and payment, not a copyright license.

The user intentionally deprecated the old public guide heading and enumerated
16-tool listing in favor of their exact autonomous-discovery marketing payload.

**Why:** The user explicitly authorized changing the frontend-content regression
to match the new payload rather than retaining the old guide for test compatibility.

**How to apply:** Preserve the approved introduction verbatim. The user's later
Agentic SEO request explicitly authorized adding the current 19-tool catalog,
Lightning pricing and fiat-block discovery. Keep those additions accurate and
scope scanner credits separately from MCP access; do not restore the deprecated
catalog or assume that a capacity listing enables every extension.

Keep future `/llms.txt` enrichment strictly additive, including the approved
introduction, canonical links, tool catalog, and L402/covenant entries. The
grounding runbook's technical copy was explicitly supplied verbatim.

**Why:** The user required preservation of all existing discovery content and
tests while adding grounding and anti-rug-pull discovery, without dilution of
the supplied runbook.

**How to apply:** Add new sections outside the protected introduction rather
than moving it or weakening its preservation test. Do not editorialize the
runbook unless the user explicitly requests a copy change. Its supplied HTTP
examples intentionally retain Markdown-wrapped URLs: treat them as verbatim
documentation, not executable requests. Keep their audit exception bound to
the exact document and content rather than relaxing the general URL guard.