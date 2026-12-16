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
  jobs/       job de offline (60 s)
  cli/        mqtt-init, publish-firmware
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
docker compose cp ../../../firmware/build/monitor_nivel.bin api:/tmp/fw.bin
```

```bash
docker compose exec api node dist/cli/publish-firmware.js /tmp/fw.bin stable --signing-key /secrets/nivel_signing_pub.pem
```

Com a chave pública (`--signing-key` ou `FIRMWARE_SIGNING_PUBKEY`), só
imagens assinadas por ela são publicadas (gerar com
`firmware/tools/build_signed.sh`). Sem a chave, uma imagem sem assinatura
é publicada com aviso: serve para desenvolvimento.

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

Backup: o essencial está nos volumes `nivel_db-data` (banco) e
`nivel_mosquitto-data` (credenciais dos dispositivos).
