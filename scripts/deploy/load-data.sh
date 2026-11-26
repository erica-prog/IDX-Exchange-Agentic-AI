#!/bin/bash
# Loads deploy/seed (from scripts/deploy/export-data.sh) into the server's database and search-index volume (D123, D124).
# Run once, from the repository root on the server, after deploy/mysql.env and deploy/app.env are filled in:
#   scripts/deploy/load-data.sh
# It refuses to load into a database that already has the listings table, so it cannot overwrite live data by mistake.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root/deploy"
for f in seed/database.sql.gz seed/embeddings.tar.gz seed/SHA256SUMS mysql.env app.env; do
  [ -f "$f" ] || { printf 'Missing deploy/%s (see deploy/README.md).\n' "$f" >&2; exit 1; }
done
(cd seed && if command -v sha256sum >/dev/null; then sha256sum -c SHA256SUMS; else shasum -a 256 -c SHA256SUMS; fi)

compose() { docker compose -f compose.yaml "$@"; }

printf 'Starting the database...\n'
compose up -d --wait mysql

existing="$(compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -N -u"$MYSQL_USER" "$MYSQL_DATABASE" -e "SHOW TABLES LIKE '"'"'rets_property'"'"'"')"
if [ -n "$existing" ]; then
  printf 'The database already has data; nothing was loaded. To start again, see "Start over" in deploy/README.md.\n' >&2
  exit 1
fi

printf 'Loading the database (a minute or two)...\n'
gzip -dc seed/database.sql.gz | compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" "$MYSQL_DATABASE"'

printf 'Loading the search indexes...\n'
compose run --rm --no-deps -T --entrypoint sh app -c 'tar -xzf - -C /app/data/embeddings' < seed/embeddings.tar.gz

compose exec -T mysql sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -e "SELECT COUNT(*) AS active_listings FROM rets_property WHERE L_Status = '"'"'Active'"'"'; SELECT COUNT(*) AS sales FROM california_sold;"'
printf 'Loaded. Next: docker compose -f deploy/compose.yaml up -d\n'
