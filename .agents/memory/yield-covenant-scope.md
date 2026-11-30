---
name: Yield covenant scope
description: Honest client-enforcement claims and narrow server-side covenant scope.
---

The user explicitly deferred all SDK covenant-enforcement changes to a later
strike. Covenant metadata must say clients and open-source SDKs **can**
independently verify the signature and fail closed locally, not that they
already implement this behavior.

**Why:** The user chose strict server/static-proof scope after inspection found
no existing SDK covenant check. Signed metadata must describe current
capabilities accurately. Do not interpret publishing a covenant as permission
to alter SDKs, payments, or historical proof artifacts.

**How to apply:** Preserve the user's exact revised enforcement-model text.
Distinguish a genuine pending-calendar OTS receipt from confirmed Bitcoin
inclusion. Hosted code and signatures expose changes; they cannot physically
prevent an operator from deploying different software.
