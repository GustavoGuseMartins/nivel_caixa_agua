#!/usr/bin/env bash
# Compila o perfil assinado e assina a imagem com a chave de produção.
#
#   tools/build_signed.sh /caminho/seguro/nivel_signing_key.pem
#
# Gerar a chave (uma vez; guardar fora do repositório, com backup):
#   espsecure.py generate_signing_key --version 2 --scheme rsa3072 nivel_signing_key.pem
#   (no esptool 5: espsecure generate-signing-key, com as mesmas opções)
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

# esptool 5 usa `espsecure sign-data`; o 4 (o do ESP-IDF 5.5), `espsecure.py sign_data`.
if command -v espsecure >/dev/null; then
  TOOL=espsecure SIGN=sign-data VERIFY=verify-signature PUBKEY=extract-public-key
else
  TOOL=espsecure.py SIGN=sign_data VERIFY=verify_signature PUBKEY=extract_public_key
fi

"$TOOL" "$SIGN" --version 2 --keyfile "$KEY" \
  --output build-signed/monitor_nivel-signed.bin build-signed/monitor_nivel.bin
"$TOOL" "$VERIFY" --version 2 --keyfile "$KEY" build-signed/monitor_nivel-signed.bin

echo
echo "Imagem assinada: build-signed/monitor_nivel-signed.bin"
echo "Chave pública para o firmware:publish:"
echo "  $TOOL $PUBKEY --version 2 --keyfile $KEY nivel_signing_pub.pem"
