---
name: Supabase Edge service auth
description: Service-to-service authorization compatibility for Supabase Edge Functions.
---

# Supabase Edge service auth

For an Edge Function deployed with JWT verification enabled, authorize internal API calls using the gateway-validated JWT `role` claim rather than comparing the incoming bearer token byte-for-byte with the function runtime's service-role environment value.

**Why:** Replit and Supabase runtimes can expose different valid representations of the same service credential. Exact string comparison rejected a request that the Supabase gateway had already validated successfully.

**How to apply:** Keep JWT verification enabled, require `role = service_role` inside service-only Edge Functions, and confirm the path with a harmless request that cannot trigger the external side effect.