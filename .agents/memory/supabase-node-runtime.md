---
name: Supabase Node runtime
description: Runtime compatibility requirement for server-side Supabase clients.
---

Keep server and deployment runtimes on Node.js 22 or newer when using the current Supabase JavaScript client.

**Why:** On Node 20, the client can fail during ordinary server-side operations because the runtime lacks the native WebSocket implementation expected by current Supabase packages.

**How to apply:** Preserve Node 22+ during runtime, module, and deployment changes; verify a service-role query after any runtime migration.