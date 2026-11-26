#!/bin/bash
# Adds or replaces one person's sign-in for the team site (D128). Usage, from the repository root:
#   scripts/deploy/add-user.sh <name>
# Asks for the password twice (it is never shown, stored, or put on a command line) and writes
# "<name> <bcrypt hash>" to deploy/users.caddy. Then reload Caddy: see deploy/README.md.
set -euo pipefail

name="${1:-}"
if [[ ! "$name" =~ ^[A-Za-z0-9._-]{1,32}$ ]]; then
  printf 'Give a sign-in name of 1-32 letters, digits, dots, dashes or underscores, e.g. scripts/deploy/add-user.sh ana\n' >&2
  exit 2
fi
name="$(printf '%s' "$name" | tr '[:upper:]' '[:lower:]')"

users="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../deploy" && pwd)/users.caddy"
touch "$users"
chmod 600 "$users"

# Ask here, where the prompts show, and hand the password to Caddy on its standard input: never on a command line,
# never in a file. (Caddy's own prompt is invisible inside $( ), which made the script look stuck.)
read -r -s -p "Password for ${name} (nothing shows as you type): " password
printf '\n'
read -r -s -p "Same password again: " again
printf '\n'
if [[ -z "$password" || "$password" != "$again" ]]; then
  unset password again
  printf 'The passwords were empty or did not match; nothing was changed.\n' >&2
  exit 1
fi
unset again
printf 'Hashing (a few seconds)...\n'
hash="$(printf '%s\n' "$password" | docker run --rm -i caddy:2.10-alpine caddy hash-password | tr -d '\r' | tail -n 1)"
unset password
if [[ ! "$hash" =~ ^\$2[aby]\$ ]]; then
  printf 'No password hash came back; nothing was changed.\n' >&2
  exit 1
fi

# Replace this person's line if present, keep everyone else's. The file is rewritten in place (not moved), because
# Caddy's container mounts this very file and would keep reading a replaced one.
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
grep -v -E "^${name} " "$users" > "$tmp" || true
printf '%s %s\n' "$name" "$hash" >> "$tmp"
cat "$tmp" > "$users"
printf 'Saved the sign-in for %s (%s people in total).\n' "$name" "$(grep -c . "$users")"
printf 'Apply it: docker compose -f deploy/compose.yaml restart caddy\n'
