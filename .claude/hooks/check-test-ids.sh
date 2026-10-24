#!/usr/bin/env bash
# PostToolUse hook: after a test file is edited, re-run the test-ID catalog so
# a duplicated or malformed IDX-<AREA>-<NNN> is caught at edit time, not at
# `npm test`. Reads the tool payload on stdin; silent unless a test changed.
set -uo pipefail

payload="$(cat)"
file="$(printf '%s' "$payload" | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    try { const p = JSON.parse(s); process.stdout.write(String(p.tool_input?.file_path ?? "")); } catch {}
  });')"

case "$file" in
  */test/*.test.ts|*/python/tests/test_*.py) ;;
  *) exit 0 ;;
esac

cd "$(dirname "${BASH_SOURCE[0]}")/../.." || exit 0
if ! out="$(npm run -s test:ids 2>&1)"; then
  # Exit 2 feeds the message back to Claude as a blocking note.
  printf 'Test-ID check failed after editing %s:\n%s\n' "$file" "$out" >&2
  exit 2
fi
exit 0
