# Backend — Monitor de Nível

API HTTPS, ingestão MQTT, motor de alertas, push (FCM) e OTA.
Node.js 22 + TypeScript, Fastify 5, PostgreSQL 16 (+ TimescaleDB opcional),
Mosquitto 2 com o plugin *dynamic security*.

Contratos: `contracts/openapi.yaml`, `contracts/telemetry.schema.json`,
`contracts/device_config.schema.json`, `docs/mqtt_topics.md`.
Decisões e regras de negócio: `docs/architecture.md`, seção 5.

```text
src/
  domain/     funções puras: nível/volume, alertas, semver, contratos (Ajv), esp_app_desc
  services/   contas, vínculo, config, comandos, histórico, ingestão, OTA
  broker/     BrokerPort (memória | mqtt.js) e dynsec do Mosquitto
  push/       PushSender (FCM | log)
  routes/     HTTP
  jobs/       offline e reenvio de config (60 s)
  cli/        mqtt-init, publish-firmware, withdraw-firmware, register-device, release-device
  generated/  tipos gerados dos JSON Schemas (npm run gen:types)
  db/         migrações SQL e pool
test/         unidade, integração (Postgres real) e ponta a ponta (Mosquitto real)
deploy/       Docker Compose da VPS
```

## Desenvolvimento

Pré-requisitos: Node 22, PostgreSQL 16 e, para o teste ponta a ponta e
para rodar local, `mosquitto` (pacote do sistema).

```bash
npm install
```

```bash
cp .env.example .env
```

Broker local (gera o arquivo do dynsec com a conta do backend):

```bash
MQTT_PASSWORD=dev-password-12345 npm run mqtt:init -- ./dev-dynsec.json
```

```bash
printf 'listener 1883 127.0.0.1\nallow_anonymous false\nplugin /usr/lib/x86_64-linux-gnu/mosquitto_dynamic_security.so\nplugin_opt_config_file %s/dev-dynsec.json\n' "$PWD" > dev-mosquitto.conf && mosquitto -c dev-mosquitto.conf
```

API (aplica as migrações ao subir):

```bash
npm run dev
```

Firmware apontando para este backend: `idf.py menuconfig` → **Monitor de
Nivel** → `NIVEL_API_BASE_URL`. O vínculo pelo app cria a credencial MQTT
do aparelho.

### Registrar um aparelho

O vínculo só é aceito para aparelhos registrados (prova de posse; ver
`docs/architecture.md`, "Vínculo"). Placa de desenvolvimento: copie do
console o `device_id` e a chave que o firmware gerou.

```bash
npm run device:register -- esp32c3_a0b1c2d3e4f5 --key <64 hex do console>
```

Fábrica: gera chave e PoP, registra e grava a entrada do
`nvs_partition_gen.py` para a partição `fctry` (gravação em
`firmware/README.md`). O CSV é segredo: apague-o depois de gravar a placa.

```bash
npm run device:register -- esp32c3_a0b1c2d3e4f5 --out fctry.csv
```

Dono que não consegue desvincular pelo app (apaga o histórico; requer também
`MQTT_*` no ambiente):

```bash
npm run device:release -- esp32c3_a0b1c2d3e4f5 --yes
```

Na VPS, use `docker compose exec api node dist/cli/register-device.js ...` e
`release-device.js`.

### Testes

```bash
npm run typecheck
```

```bash
DATABASE_URL=postgres://postgres@localhost:5432/nivel_test npm test
```

- Sem `DATABASE_URL` só rodam os testes de unidade (os demais são pulados).
- O banco de teste é **truncado** a cada teste: use um banco só para isso.
- O teste ponta a ponta sobe um Mosquitto temporário se o binário existir.

Depois de mudar um JSON Schema em `/contracts`:

```bash
npm run gen:types
```

## Deploy (VPS)

Na VPS, com Docker e os DNS de `API_DOMAIN` e `MQTT_DOMAIN` apontando para
ela (portas 80, 443 e 8883 abertas):

```bash
cd software/backend/deploy && cp .env.example .env
```

Edite o `.env` e crie, **uma vez**, o arquivo do dynsec no volume do broker:

```bash
docker compose run --rm --no-deps -v nivel_mosquitto-data:/mqtt -u root api sh -c 'node dist/cli/mqtt-init.js /mqtt/dynamic-security.json && chown 1883:1883 /mqtt/dynamic-security.json'
```

```bash
docker compose up -d --build
```

O Caddy emite os certificados; o Mosquitto espera o de `MQTT_DOMAIN`
aparecer e sobe com TLS na 8883 (a 1883 fica só na rede interna).

Publicar firmware para OTA (o `.bin` precisa estar acessível no container):

```bash
docker compose cp ../../../firmware/build-signed/monitor_nivel-signed.bin api:/tmp/fw.bin
```

```bash
docker compose exec api node dist/cli/publish-firmware.js /tmp/fw.bin stable --signing-key /secrets/nivel_signing_pub.pem
```

Com a chave pública (`--signing-key` ou `FIRMWARE_SIGNING_PUBKEY`), só
imagens assinadas por ela são publicadas (gerar com
`firmware/tools/build_signed.sh`). Sem a chave, uma imagem sem assinatura
é publicada com aviso: serve para desenvolvimento.

Retirar uma versão ruim (o número não pode ser reutilizado):

```bash
docker compose exec api node dist/cli/withdraw-firmware.js 0.2.0 stable
```

Coredumps enviados pelos aparelhos (precisa de `ADMIN_TOKEN`):

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://api.seudominio.com.br/v1/admin/devices/esp32c3_a0b1c2d3e4f5/coredumps
```

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" -o coredump.bin https://api.seudominio.com.br/v1/admin/coredumps/<id>
```

Decodifique com o `.elf` da versão (`fw_version` da listagem):
`esp-coredump info_corefile --core-format raw -c coredump.bin monitor_nivel.elf`.

Push: coloque a conta de serviço do Firebase em `deploy/secrets/` e defina
`FCM_SERVICE_ACCOUNT_FILE=/secrets/<arquivo>.json`.

### Backup

O serviço `backup` grava todo dia em `deploy/backups/` o banco e o
`dynamic-security.json` (credenciais MQTT; sem ele, cada aparelho precisa ser
pareado de novo no local). Guarda 14 dias (`BACKUP_KEEP_DAYS`).

Isso **não** protege da perda da VPS. De outra máquina, agende a cópia (a
pasta tem segredos: use um disco cifrado):

```bash
rsync -a usuario@vps:nivel_caixa_agua/software/backend/deploy/backups/ ~/backups-nivel/
```

Teste de restauração, num banco temporário (rode depois do primeiro deploy e
de vez em quando):

```bash
docker compose exec backup sh /scripts/restore-test.sh
```

### Monitoramento

`GET /healthz` responde 503 se o banco ou o broker estiverem fora. Aponte um
monitor externo para `https://API_DOMAIN/healthz`; os healthchecks do Compose
aparecem em `docker compose ps`.
