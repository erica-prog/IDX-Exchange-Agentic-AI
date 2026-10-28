#!/usr/bin/env bash
# Run a multi-turn conversation through the real skill entry point.
# Usage: converse.sh <user-id> "<message 1>" "<message 2>" ...
# Prints each reply, then the sanitized trace line for that turn.
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "usage: $0 <user-id> <message> [<message> ...]" >&2
  exit 2
fi

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
cd "$repo_root"
user="$1"; shift

turn=0
for message in "$@"; do
  turn=$((turn + 1))
  printf '\n>>> [%d] %s\n' "$turn" "$message"
  err="$(mktemp)"
  printf '%s' "$message" | ./node_modules/.bin/tsx src/app/cli.ts --debug --user "$user" 2>"$err" || true
  grep -E '^\[idx-assistant\] (intent|trace)=' "$err" || true
  grep -vE '^\[idx-assistant\]' "$err" | grep -v '^$' | sed 's/^/stderr: /' || true
  rm -f "$err"
done
