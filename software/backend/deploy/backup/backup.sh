#!/bin/sh
# Backup do banco e das credenciais MQTT dos aparelhos.
#   backup.sh        faz um agora
#   backup.sh loop   faz um ao iniciar e depois a cada 24 h (serviço "backup")
#
# Cada backup é uma pasta /backups/AAAAMMDDTHHMMSSZ com banco.dump,
# dynamic-security.json e, só quando completo, o arquivo OK.
# Contém segredos (chaves dos aparelhos, hashes de senha): guarde cifrado.
set -eu
umask 077
dir=${BACKUP_DIR:-/backups}
keep=${KEEP_DAYS:-14}
dynsec=${DYNSEC_FILE:-/mosquitto/dynamic-security.json}

run() {
  dest="$dir/$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$dest" &&
    pg_dump -Fc -f "$dest/banco.dump" &&
    pg_restore --list "$dest/banco.dump" >/dev/null &&
    cp "$dynsec" "$dest/dynamic-security.json" &&
    touch "$dest/OK" || return 1
  echo "backup concluído: $dest"
  # Só apaga antigos depois de um backup completo novo.
  find "$dir" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -mtime "+$keep" -exec rm -rf {} +
}

if [ "${1:-}" = loop ]; then
  trap 'exit 0' TERM INT
  while :; do
    if run; then pause=86400; else echo "ERRO: backup falhou; nova tentativa em 10 min" >&2; pause=600; fi
    sleep "$pause" &
    wait $!
  done
fi
run
