---
name: Vercel runtime declaration
description: Vercel's runtime configuration behavior for the FaucetX monorepo
---

Use the root package.json `engines.node` field to select a supported Node.js major version for Vercel functions. Keep `runtime` out of vercel.json. Prebundle the Express app with the API's esbuild pipeline and expose only a JavaScript Vercel handler; do not import workspace TypeScript directly from `api/`.

**Why:** Vercel's manifest parser rejected the explicit runtime, then repeatedly typechecked the workspace source with Node16 ESM rules despite the workspace checks passing. A generated JavaScript handler removes that compiler mismatch.

**How to apply:** Update the root package engine for Node requirements, leave vercel.json responsible for limits, and ensure the Vercel build creates the API bundle before the JavaScript function imports it.