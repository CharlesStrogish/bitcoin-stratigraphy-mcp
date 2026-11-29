---
name: API server shared dist directory
description: Why pnpm test and the API Server workflow must not run builds at the same time.
---

The API Server workflow build and the api-server test runner both write to `artifacts/api-server/dist`.
The workflow build deletes the whole directory first, and the test runner deletes its bundles and
`dist/zk` when it finishes.

**Why:** restarting the workflow during a `pnpm test` run deleted an already-built test bundle, and the
suite failed with "Could not find ./dist/provenancePersistence.unit.test.js" although every test that
ran passed. The test cleanup also removes the running dev server's zk verifier files.

**How to apply:** do not restart the API Server workflow while `pnpm test` runs. Restart it after the
suite finishes so the dev server has its zk artifacts again. Treat a "Could not find ./dist/..." line as
this collision, not as a test failure, and re-run the suite.

Finish the dashboard production build before starting `pnpm test`; do not run
those two commands in parallel.

**Why:** The root suite audits built pages while Vite replaces its output
directory. Overlap can produce a false "Build the dashboard before the site
integrity audit" failure even when the build itself succeeds.

**How to apply:** Typecheck and build may precede the Node suite; independent
Python suites can still run in parallel. Run the final responsive audit against
the completed, unchanged build.
