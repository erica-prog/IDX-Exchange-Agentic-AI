#!/bin/bash
set -euo pipefail

demo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$demo_root"
demo_action="${1:-help}"
if [ "$#" -gt 0 ]; then shift; fi

demo_help() {
  cat <<'HELP'
IDX Exchange local UI demo

Usage: ./scripts/demo.sh <command>

  setup        Install the exact dependencies from package-lock.json
  live         Start the real assistant at http://127.0.0.1:8787 (needs the project's database)
  start        Start the scripted sample demo at http://127.0.0.1:5173
  build        Type-check and build the production UI into dist/
  preview      Preview an existing build at http://127.0.0.1:4173
  browsers     Install Chromium for browser tests and screenshots
  test         Type-check and run the browser acceptance tests
  screenshots  Capture desktop/mobile previews (start the demo first)
  help         Show these commands

The start/build/test commands install dependencies if they are missing.
Stop a running server with Control-C. The scripted demo's data is illustrative; "live" uses the real assistant.
HELP
}

case "$demo_action" in
  help|-h|--help) demo_help; exit 0 ;;
  setup|start|live|build|preview|browsers|test|screenshots) ;;
  *) printf 'Unknown demo command: %s\n\n' "$demo_action" >&2; demo_help; exit 2 ;;
esac

if ! command -v npm >/dev/null 2>&1; then
  printf 'Node.js and npm are required. Install Node.js, then run this command again.\n' >&2
  exit 1
fi

if [ "$demo_action" = setup ]; then exec npm ci "$@"; fi
if [ ! -x node_modules/.bin/vite ]; then npm ci; fi

case "$demo_action" in
  start) VITE_IDX_CLIENT=demo exec npm run dev -- --port 5173 --strictPort "$@" ;;
  live) exec /bin/bash "$demo_root/../scripts/web/start.sh" ;;
  build) exec npm run build -- "$@" ;;
  preview)
    if [ ! -f dist/index.html ]; then npm run build; fi
    exec npm run preview -- --port 4173 --strictPort "$@"
    ;;
  browsers) exec npx playwright install chromium "$@" ;;
  test) npm run typecheck; exec npm test -- "$@" ;;
  screenshots) exec npm run screenshots -- "$@" ;;
esac
