---
name: Supabase migration drift
description: How to reason about live Supabase schema mismatches in this project.
---

# Supabase migration drift

Before debugging a Supabase-backed UI as a client bug, compare the live project against the repository migrations. The live migration history may use different generated versions or omit repository migrations, leaving RPCs, columns, constraints, or RLS policies absent even though the source files exist.

**Why:** Referral and advertiser task screens both failed because the client contracts were newer than the live schema. Applying the intended migrations fixed the failures without adding client-side fallbacks that would weaken data integrity.

**How to apply:** For a failing RPC or write, inspect the exact function signature and return type, required columns, constraint types, and exact RLS policy names in the live project. Apply an additive migration, reload PostgREST when relevant, then verify the contract with a safe read or transactional migration attempt.