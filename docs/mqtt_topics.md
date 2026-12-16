# Tópicos MQTT

Broker com TLS na porta 8883. Autenticação: `username = device_id`,
`password = device_secret` (emitido no claim) e **client id = device_id**
(o broker recusa outro client id). Cada dispositivo tem no Mosquitto um
papel próprio (`device-{id}`) que só permite publicar e assinar os tópicos
literais de `v1/devices/{seu device_id}/` da tabela abaixo; o backend cria
o papel no vínculo e o apaga ao desvincular (ver `docs/architecture.md`,
seção 5).

| Tópico | Direção | QoS | Retido | Payload |
|---|---|---|---|---|
| `v1/devices/{id}/telemetry` | disp → nuvem | 1 | não | `contracts/telemetry.schema.json` |
| `v1/devices/{id}/status` | disp → nuvem | 1 | **sim** | `{"state":"online","fw_version":"0.1.0"}`; *Last Will*: `{"state":"offline"}`; antes do Deep Sleep: `{"state":"shutdown"}` |
| `v1/devices/{id}/config` | nuvem → disp | 1 | **sim** | Subconjunto de `contracts/device_config.schema.json` usado pelo firmware |
| `v1/devices/{id}/config/ack` | disp → nuvem | 1 | não | `{"config_version":3,"ok":true}` ou `{"config_version":3,"ok":false,"error":"INVALID_CALIBRATION"}` |
| `v1/devices/{id}/cmd` | nuvem → disp | 1 | não | `{"id":"c1","cmd":"ota_check"}`, `{"id":"c2","cmd":"reboot"}`, `{"id":"c3","cmd":"measure_now"}` |
| `v1/devices/{id}/cmd/ack` | disp → nuvem | 1 | não | `{"id":"c1","ok":true}`; erros: `UNKNOWN_CMD`, `OTA_IN_PROGRESS`, `BUSY` (enviando coredump), `OTA_FAILED`, `NO_MEMORY` |

## Notas
- **Keepalive** de 60 s: com o *Last Will*, a queda de energia aparece em
  cerca de 90 s. O job de offline (> 1 h) continua como reserva e é o que
  dispara o push, para não notificar oscilações curtas.
- **Config retida**: ao reconectar, o dispositivo recebe a última config
  e compara `config_version` com o valor salvo em NVS.
- **Reconexão** com backoff exponencial de 1 s a 5 min e *jitter* de ±20 %,
  para evitar que milhares de aparelhos reconectem juntos após uma queda do
  broker.
- **Buffer offline**: o firmware guarda em RAM até 48 leituras não enviadas
  (~8 h a 10 min) e as publica ao reconectar, com o `timestamp` original.
