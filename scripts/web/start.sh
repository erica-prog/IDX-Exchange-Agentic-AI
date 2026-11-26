#!/bin/bash
# Starts the web chat with the real assistant: builds the page, then serves the page and the chat API
# together at http://127.0.0.1:8787 (IDX_WEB_PORT changes the port). Usage: npm run web
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_root"

if ! command -v npm >/dev/null 2>&1; then
  printf 'Node.js and npm are required. Install Node.js, then run this command again.\n' >&2
  exit 1
fi
if [ ! -x node_modules/.bin/tsx ]; then npm ci; fi
if [ ! -x web/node_modules/.bin/vite ]; then (cd web && npm ci); fi

printf 'Building the page...\n'
(cd web && VITE_IDX_CLIENT=live npm run build >/dev/null)
exec ./node_modules/.bin/tsx src/app/web.ts
