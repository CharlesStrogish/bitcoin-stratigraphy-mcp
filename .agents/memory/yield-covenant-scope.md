---
name: Yield covenant scope
description: Honest client-enforcement claims and narrow server-side covenant scope.
---

The user authorized SDK covenant enforcement separately from covenant publication.
The already-anchored covenant metadata must keep saying clients and open-source SDKs **can**
independently verify the signature and fail closed locally, not that they
already implement this behavior.

**Why:** The user kept publication and client enforcement separate, then
explicitly authorized SDK-only enforcement without backend or live-artifact
changes. The new SDK work is not permission to rewrite signed or anchored bytes.

**How to apply:** Preserve the user's exact revised enforcement-model text.
Distinguish a genuine pending-calendar OTS receipt from confirmed Bitcoin
inclusion. Hosted code and signatures expose changes; they cannot physically
prevent an operator from deploying different software.

SDK verification must distinguish server-signed **description hash bytes** and
the full signed covenant from caller-pinned raw-manifest and live-input-schema
hashes. Optional schema pins are explicitly authorized, not an excuse to extend
the backend manifest or imply its signatures seal input schemas or tool names.

**Why:** The user approved caller-side schema pins after learning the protected
manifest signs only description digests.

**How to apply:** Keep return types, errors and examples explicit about coverage.
Without independent issuer pins, fetched JWKS keys provide consistency, not
independently established trust.

Provenance-only SDK tests must inject a non-paying wallet rather than inherit
live wallet configuration. Validate release tests with an allowlisted, empty
environment as well as the normal workspace suite.

**Why:** Configured workspace wallet credentials masked a missing fixture;
the same tests failed on a clean publishing runner before exercising signatures.

**How to apply:** Keep production constructors fail closed, supply explicit test
dependencies, and assert that provenance checks never attempt payment.
