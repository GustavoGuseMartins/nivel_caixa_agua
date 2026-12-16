# Protocolo de Provisionamento BLE (rascunho — Marco 1)

> Status: **proposta**. Implementação no Marco 3 (firmware) e Marco 5 (app).

## 1. Base: provisionamento oficial do ESP-IDF

Em vez de um serviço GATT inteiramente próprio, o firmware usa o
componente de provisionamento da Espressif (transporte BLE,
`protocomm` + **Security 2**):

- A sessão é autenticada por SRP6a com um **PoP** (*proof of possession*)
  impresso na etiqueta do aparelho e gravado na partição `fctry`. Sem o PoP
  ninguém troca o Wi-Fi nem vincula o aparelho.
- Todo o tráfego (incluindo a senha do Wi-Fi) é cifrado com AES-GCM.
- Ele já oferece **scan de redes feito pelo ESP**, o que é obrigatório no
  iOS (o app não consegue listar redes) e filtra as de 5 GHz.
- Existem bibliotecas para o app (wrappers React Native das libs
  oficiais da Espressif para Android/iOS), a validar no Marco 5.

Endpoints customizados (JSON dentro da sessão cifrada) cobrem calibração,
vínculo e status.

## 2. Anúncio

| Item | Valor |
|---|---|
| Nome BLE | `NIVEL-XXXX` (4 últimos hex do MAC) |
| UUID do serviço | `108576ea-105e-4610-9c96-bdd4dccad1d6` |
| Janela | 5 min após entrar em pareamento (configurável) |
| LED | Piscando a 2 Hz |

Os UUIDs das características de cada endpoint são derivados do UUID do
serviço pelo próprio componente (bytes 12–13 substituídos).

## 3. Endpoints

### Padrão do componente
| Endpoint | Uso |
|---|---|
| `prov-session` | Handshake Security 2 |
| `prov-scan` | Scan de redes feito pelo ESP |
| `prov-config` | Envio de SSID/senha e consulta do estado do Wi-Fi |
| `proto-ver` | Versão/capacidades (`{"nivel":{"ver":"0.1","cap":["calib","claim","live"]}}`) |

### Customizados
Todas as mensagens são JSON UTF-8.

#### `dev-info` (leitura)
Requisição: `{}`
```json
{
  "device_id": "esp32c3_a0b1c2d3e4f5",
  "fw_version": "0.1.0",
  "wifi_state": "DISCONNECTED",
  "claimed": false
}
```

#### `calib` (escrita / leitura ao vivo)
Gravar:
```json
{ "op": "set", "d_empty_mm": 1000, "d_full_mm": 200 }
```
Resposta: `{ "ok": true }` ou `{ "ok": false, "error": "INVALID_CALIBRATION" }`.
O firmware valida `d_empty_mm > d_full_mm >= 50` e `d_empty_mm <= 4500`.

Leitura ao vivo (assistente de calibração "usar leitura atual"):
```json
{ "op": "measure" }
```
```json
{ "ok": true, "distance_mm": 412.6, "stddev_mm": 1.8, "sensor_status": "OK" }
```

#### `claim` (escrita)
```json
{ "claim_token": "<emitido por POST /v1/devices/claim-tokens>", "api_base": "https://api.example.com" }
```
Resposta: `{ "ok": true }`. O firmware guarda o token em RAM e, após
conectar ao Wi-Fi, chama `POST /v1/device-api/claim`. O token **não** é
gravado em NVS (é de uso único e expira em 15 min).

#### `status` (consulta periódica pelo app, ~1 s)
```json
{ "state": "CONNECTING_WIFI", "detail": null }
```

| `state` | Significado |
|---|---|
| `IDLE` | Aguardando credenciais |
| `CONNECTING_WIFI` | Tentando associar |
| `WIFI_OK` | Associado, com IP |
| `WIFI_AUTH_FAIL` | Senha incorreta |
| `WIFI_NOT_FOUND` | SSID não encontrado (adicionado à spec) |
| `CLOUD_BOUND` | Claim aceito e primeira telemetria publicada |
| `ERROR` | `detail` traz o código (ex.: `CLAIM_REJECTED`, `CLAIM_EXPIRED`, `NO_INTERNET`) |

> Divergência da spec: o status é **consultado** pelo app, não notificado,
> porque o `protocomm` é requisição/resposta.

## 4. Sequência de onboarding

```text
App                         Backend                    Dispositivo
 |-- POST claim-tokens ------->|                            |
 |<-- claim_token --------------|                            |
 |  (usuário segura o botão 3 s; LED pisca)                  |
 |== BLE connect + Security2 (PoP) ========================>|
 |-- dev-info ---------------------------------------------->|
 |-- prov-scan --------------------------------------------->|
 |-- calib set --------------------------------------------->|
 |-- claim ------------------------------------------------->|
 |-- prov-config (ssid, senha) ----------------------------->|
 |-- status (polling) -------------------------------------->|  conecta Wi-Fi
 |                              |<-- POST device-api/claim ---|
 |                              |--- device_secret, mqtt ---->|  grava NVS
 |                              |<== MQTT connect + 1ª telemetria
 |<-- status: CLOUD_BOUND ------------------------------------|
 |  (dispositivo encerra BLE e reinicia em operação normal)  |
```

## 5. Modo de recuperação
Se o aparelho já provisionado ficar **N minutos sem Wi-Fi** (proposta:
30 min), ele abre o BLE por 10 min a cada hora, aceitando **somente**
`prov-config` (novas credenciais), com o mesmo PoP. Calibração e claim
exigem pareamento pelo botão.
