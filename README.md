# Monitor de Nível de Caixa d'Água — V0

Monorepo do ecossistema de software: firmware (ESP32-C3), backend e app.

```text
/docs               arquitetura, protocolo BLE, tópicos MQTT
/contracts          fonte única da verdade: JSON Schemas, OpenAPI, exemplos
/firmware           ESP-IDF v5.5 (ESP32-C3-WROOM-02-N4)
  /components
    /signal_processing  núcleo portátil (C99): filtros, nível, volume, eventos
    /app_core           lógica portátil: botão, envio, backoff, telemetria, config
    /a02yyuw            parser (portátil) + driver UART do sensor
    /board_io           LED e botão
    /storage            NVS (config, credenciais, PoP)
    /connectivity       Wi-Fi/SNTP, MQTT/TLS, claim HTTPS
    /ota                OTA HTTPS com SHA-256 e rollback
    /provisioning       BLE (Security 2) para onboarding
  /main                 modos de boot, laço da aplicação, medição, bancada
  /test/host            testes em host da parte portátil
/software
  /backend          API, ingestão MQTT, alertas, push e OTA (Node/TypeScript)
    /deploy         Docker Compose da VPS (TimescaleDB, Mosquitto, API, Caddy)
  /mobile           app React Native/Expo: onboarding BLE, gráficos, alertas, push
/hardware           esquemático KiCad, especificação e BOM (ver hardware/README.md)
```

## Andamento

| Marco | Escopo | Status |
|---|---|---|
| 1 | Estrutura, contratos e documentação | ✅ rascunho |
| 2 | Driver A02YYUW, pipeline de sinal, nível/volume, testes em host | ✅ (falta validar em bancada) |
| 3 | Botão/LED, BLE + NVS, Wi-Fi/MQTT, WDT, OTA (assinado), recuperação BLE, coredump | ✅ compila; falta testar em placa |
| 4 | Backend, motor de alertas, push, OTA e deploy | ✅ testado (unidade, Postgres e Mosquitto reais); deploy na VPS pendente |
| 5 | App React Native | ✅ testes, typecheck e bundle; falta testar em celular e com a placa |

Decisões e questões abertas: [`docs/architecture.md`](docs/architecture.md).

## Como rodar

Testes em host do firmware (sem ESP-IDF):

```bash
cmake -S firmware/test/host -B build/host-tests && cmake --build build/host-tests
```

```bash
ctest --test-dir build/host-tests --output-on-failure
```

Validação dos contratos:

```bash
pip install jsonschema openapi-spec-validator pyyaml && python contracts/validate.py
```

Backend (detalhes em [`software/backend/README.md`](software/backend/README.md)):

```bash
cd software/backend && npm install && DATABASE_URL=postgres://postgres@localhost:5432/nivel_test npm test
```

App (detalhes em [`software/mobile/README.md`](software/mobile/README.md)):

```bash
cd software/mobile && npm install && npm run typecheck && npm test
```

Compilar e gravar o firmware (com ESP-IDF v5.5 instalado e exportado):

```bash
cd firmware && idf.py build
```

```bash
idf.py -p /dev/ttyACM0 flash monitor
```

Os valores de calibração do modo bancada ficam em `idf.py menuconfig` →
*Monitor de Nivel*.
