#!/usr/bin/env bash
# Seeds the local Supabase for the E2E tests: the public demo account (its
# password is in the README) and the demo site. Needs API_URL,
# SERVICE_ROLE_KEY and DB_URL from `supabase status`.
set -euo pipefail
: "${API_URL:?}" "${SERVICE_ROLE_KEY:?}" "${DB_URL:?}"

curl -fsS "$API_URL/auth/v1/admin/users" \
  -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "Content-Type: application/json" \
  -d '{"email":"demo@example.com","password":"AnalyticaDemo2026!","email_confirm":true}' > /dev/null

psql "$DB_URL" -v ON_ERROR_STOP=1 -f "$(dirname "$0")/e2e-local-seed.sql"
