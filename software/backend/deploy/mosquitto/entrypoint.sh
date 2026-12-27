#!/bin/sh
# Copia o certificado que o Caddy emitiu para $MQTT_DOMAIN (chave 0600 do
# root) para /mosquitto/certs com dono "mosquitto" e inicia o broker.
# Quando o Caddy renova o certificado, o broker é encerrado; o Docker
# (restart: unless-stopped) o reinicia já com o arquivo novo e os
# dispositivos reconectam com backoff.
set -eu
base=/caddy/caddy/certificates
certs=/mosquitto/certs

if [ ! -f /mosquitto/data/dynamic-security.json ]; then
  echo "ERRO: /mosquitto/data/dynamic-security.json ausente (rode o mqtt-init; ver README)" >&2
  exit 1
fi

find_crt() { find "$base" -path "*/${MQTT_DOMAIN}/${MQTT_DOMAIN}.crt" 2>/dev/null | head -n1; }

echo "aguardando certificado de ${MQTT_DOMAIN}..."
until crt=$(find_crt) && [ -n "$crt" ]; do sleep 5; done
key="${crt%.crt}.key"

mkdir -p "$certs"
cp "$crt" "$certs/server.crt"
cp "$key" "$certs/server.key"
chown -R mosquitto:mosquitto "$certs" /mosquitto/data
chmod 600 "$certs/server.key"
sum=$(md5sum <"$crt")

/usr/sbin/mosquitto -c /mosquitto/config/mosquitto.conf &
pid=$!
trap 'kill -TERM "$pid" 2>/dev/null; wait "$pid"; exit 0' TERM INT

# Confere a cada 10 s se o broker continua vivo e se o certificado mudou. Se o
# broker cair sozinho, o script termina com erro e o Docker o reinicia.
while kill -0 "$pid" 2>/dev/null; do
  sleep 10 &
  wait $! || true
  new=$(md5sum <"$crt" 2>/dev/null) || continue
  if [ -n "$new" ] && [ "$new" != "$sum" ]; then
    echo "certificado renovado: reiniciando o broker"
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" || true
    exit 0
  fi
done
status=0
wait "$pid" || status=$?
echo "ERRO: o broker terminou sozinho (status $status)" >&2
[ "$status" -ne 0 ] || status=1
exit "$status"
