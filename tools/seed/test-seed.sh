#!/usr/bin/env bash
# tools/seed against a real database: a temporary one, in the local container (pnpm run db:start). It touches no other.
set -euo pipefail
cd "$(dirname "$0")/../.."

readonly DB="condominia_seed_test_$$" SERVER=postgresql://postgres:postgres@127.0.0.1:54330
export MIGRATIONS_DATABASE_URL="$SERVER/$DB" SEED_PASSWORD="only-for-this-test-$$"

in_db() { docker exec -i condominia-db psql -v ON_ERROR_STOP=1 -qAtX -U postgres -d "$@"; }
fail() { echo "FALLA: $1" >&2; exit 1; }
clean() { in_db postgres -c "drop database if exists $DB with (force)"; }
trap clean EXIT

in_db postgres -c "create database $DB"

# Without tables: it fails and says so.
if node tools/seed/main.ts > /dev/null 2>&1; then fail "sin tablas debía fallar"; fi

pnpm exec drizzle-kit migrate > /dev/null
node tools/seed/main.ts

users="$(in_db "$DB" -c "select count(*) from auth.users")"
[[ "$users" -gt 0 ]] || fail "no hay usuarios"

# The hash of better-auth, checked by better-auth.
hashes="$(in_db "$DB" -c "select distinct password from auth.credentials")"
HASHES="$hashes" node --input-type=module -e '
  import { verifyPassword } from "better-auth/crypto";
  const hashes = process.env.HASHES.split("\n");
  for (const hash of hashes) {
    if (!(await verifyPassword({ hash, password: process.env.SEED_PASSWORD }))) throw new Error("la contraseña nueva no entra");
    if (await verifyPassword({ hash, password: "condominia" })) throw new Error("la contraseña pública todavía entra");
  }' || fail "contraseñas"

# A second time: refused, and nothing changes.
if node tools/seed/main.ts > /dev/null 2>&1; then fail "con datos debía negarse"; fi
[[ "$(in_db "$DB" -c "select count(*) from auth.users")" == "$users" ]] || fail "la segunda vez cambió algo"
[[ "$(in_db "$DB" -c "select distinct password from auth.credentials")" == "$hashes" ]] || fail "la segunda vez cambió las contraseñas"

echo "tools/seed: todo bien"
