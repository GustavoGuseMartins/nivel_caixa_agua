#!/usr/bin/env bash
# Compila o perfil assinado e assina a imagem com a chave de produção.
#
#   tools/build_signed.sh /caminho/seguro/nivel_signing_key.pem
#
# Gerar a chave (uma vez; guardar fora do repositório, com backup):
#   espsecure generate-signing-key --version 2 --scheme rsa3072 nivel_signing_key.pem
#
# Perder a chave = os aparelhos em campo nunca mais aceitam OTA.
# Vazar a chave = qualquer um com acesso ao servidor de OTA pode gravar firmware.
#
# Saída: build-signed/monitor_nivel-signed.bin (gravar na fábrica e publicar
# com `npm run firmware:publish -- ... --signing-key <chave pública>`).
set -euo pipefail

KEY=${1:?uso: tools/build_signed.sh <chave_privada.pem>}
cd "$(dirname "$0")/.."

idf.py -B build-signed \
  -D SDKCONFIG=build-signed/sdkconfig \
  -D SDKCONFIG_DEFAULTS="sdkconfig.defaults;sdkconfig.signed" \
  build

espsecure sign-data --version 2 --keyfile "$KEY" \
  --output build-signed/monitor_nivel-signed.bin build-signed/monitor_nivel.bin
espsecure verify-signature --version 2 --keyfile "$KEY" build-signed/monitor_nivel-signed.bin

echo
echo "Imagem assinada: build-signed/monitor_nivel-signed.bin"
echo "Chave pública para o firmware:publish:"
echo "  espsecure extract-public-key --version 2 --keyfile $KEY nivel_signing_pub.pem"
