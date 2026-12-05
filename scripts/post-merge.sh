#!/bin/bash
set -euo pipefail

pnpm install --frozen-lockfile

echo "Dependencies are up to date."
echo "Supabase SQL migrations are applied through the connected Supabase tooling before merge."
