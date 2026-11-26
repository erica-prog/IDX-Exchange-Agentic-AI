#!/bin/bash
# Copies this machine's data for the team server (D123). Run from the repository root on the machine where
# the assistant already works:   scripts/deploy/export-data.sh
#
# Writes deploy/seed/ (git-ignored, never in the image):
#   database.sql.gz    every table of the local database, so nothing has to be embedded again (no OpenAI cost),
#                      except the rows of email_outbox, which hold recipients' addresses (its empty table is kept)
#   embeddings.tar.gz  data/embeddings: the search indexes and the query cache
#   SHA256SUMS         to check the copy on the server
# The database password is read from .env into a temporary option file for the dump and never printed.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
[ -f .env ] || { printf 'No .env here: run this on the machine where the assistant already works.\n' >&2; exit 1; }
[ -d data/embeddings ] || { printf 'data/embeddings is missing: build the search indexes first.\n' >&2; exit 1; }
command -v docker >/dev/null || { printf 'Docker is required (the dump runs in the mysql:9.4 image).\n' >&2; exit 1; }

set -a
# shellcheck disable=SC1091
. ./.env
set +a
: "${MYSQL_USER:?MYSQL_USER is not set in .env}" "${MYSQL_DATABASE:?MYSQL_DATABASE is not set in .env}"
host="${MYSQL_HOST:-127.0.0.1}"
# The dump runs in a container, where this machine is host.docker.internal.
case "$host" in 127.0.0.1|localhost) host="host.docker.internal" ;; esac

secret_dir="$(mktemp -d)"
trap 'rm -rf "$secret_dir"' EXIT
chmod 700 "$secret_dir"
# Quoted, with \ and " escaped, so a password with #, ; or spaces is read whole.
quoted_password="$(printf '%s' "${MYSQL_PASSWORD:-}" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')"
printf '[client]\nuser=%s\npassword="%s"\nhost=%s\nport=%s\n' "$MYSQL_USER" "$quoted_password" "$host" "${MYSQL_PORT:-3306}" > "$secret_dir/client.cnf"
chmod 644 "$secret_dir/client.cnf"

mkdir -p deploy/seed
dump() {
  docker run --rm -v "$secret_dir/client.cnf:/tmp/client.cnf:ro" mysql:9.4 \
    mysqldump --defaults-extra-file=/tmp/client.cnf --single-transaction --no-tablespaces --set-gtid-purged=OFF "$@"
}
printf 'Dumping %s (without the email_outbox rows)...\n' "$MYSQL_DATABASE"
{
  dump --ignore-table="$MYSQL_DATABASE.email_outbox" "$MYSQL_DATABASE"
  dump --no-data "$MYSQL_DATABASE" email_outbox
} | gzip -9 > deploy/seed/database.sql.gz

printf 'Packing data/embeddings...\n'
# Without macOS file attributes, which Linux tar warns about.
COPYFILE_DISABLE=1 tar --no-xattrs -czf deploy/seed/embeddings.tar.gz -C data/embeddings .

(cd deploy/seed && shasum -a 256 database.sql.gz embeddings.tar.gz > SHA256SUMS)
if gzip -dc deploy/seed/database.sql.gz | grep -q "INSERT INTO \`email_outbox\`"; then
  printf 'email_outbox rows found in the dump; it was not written safely. Deleting it.\n' >&2
  rm -f deploy/seed/database.sql.gz
  exit 1
fi
ls -lh deploy/seed
printf 'Done. Copy deploy/seed to the server over SSH (deploy/README.md, step 5).\n'
