#!/bin/sh
# Restaura o backup completo mais recente (ou o indicado) num banco temporário,
# confere o conteúdo e apaga o banco. Não toca no banco de produção.
#   docker compose exec backup sh /scripts/restore-test.sh [pasta]
set -eu
dir=${BACKUP_DIR:-/backups}
src=${1:-}
if [ -z "$src" ]; then
  ok=$(find "$dir" -mindepth 2 -maxdepth 2 -name OK | sort | tail -n1)
  [ -n "$ok" ] || { echo "ERRO: nenhum backup completo em $dir" >&2; exit 1; }
  src=$(dirname "$ok")
fi
db="restore_test_$$"
echo "restaurando $src em $db"
grep -q '"clients"' "$src/dynamic-security.json"

createdb "$db"
trap 'dropdb --if-exists "$db"' EXIT
q() { psql -v ON_ERROR_STOP=1 -qAt -d "$db" -c "$1"; }

ts=$(q "SELECT count(*) FROM pg_available_extensions WHERE name = 'timescaledb'")
if [ "$ts" = 1 ]; then
  q "CREATE EXTENSION IF NOT EXISTS timescaledb" 
  q "SELECT timescaledb_pre_restore()" >/dev/null
fi
pg_restore --no-owner --exit-on-error -d "$db" "$src/banco.dump"
[ "$ts" != 1 ] || q "SELECT timescaledb_post_restore()" >/dev/null

q "SELECT 'usuarios=' || (SELECT count(*) FROM users) || ' aparelhos=' || (SELECT count(*) FROM devices)
     || ' chaves=' || (SELECT count(*) FROM device_identities) || ' leituras=' || (SELECT count(*) FROM telemetry)"
echo "restauração OK"
