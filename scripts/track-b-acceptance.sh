#!/usr/bin/env bash
# Reproducible deterministic acceptance suite for CampusForge Track B.
# Run with: DATABASE_URL=postgres://... bash scripts/track-b-acceptance.sh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Required command not found: $1" >&2
    exit 2
  fi
}

require_command npm
require_command cargo
require_command node

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is required. Start a local PostgreSQL 16 database and set DATABASE_URL before running the Track B suite." >&2
  exit 2
fi

run() {
  printf '\n==> '
  printf '%q ' "$@"
  printf '\n'
  "$@"
}

echo "CampusForge Track B deterministic acceptance suite"
echo "Repository: $ROOT_DIR"

run npm run test:static-host
run npm --prefix client install --no-audit --no-fund
run npm --prefix client run build
run npm --prefix client run test:locker
run npm --prefix client run test:task-move
run npm --prefix client run test:command-search

run cargo check --manifest-path server/Cargo.toml
run cargo test --manifest-path server/Cargo.toml

echo
echo "PASS: deterministic Track B acceptance suite completed."
echo "Note: this suite does not enable a live AI provider or replace the manual checks in docs/track-b/EVALUATION.md."
