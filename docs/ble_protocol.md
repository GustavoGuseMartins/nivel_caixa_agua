# Protocolo de Provisionamento BLE

> Status: **implementado no firmware (Marco 3)**, ainda não testado em hardware.
> App implementado no Marco 5 (`software/mobile`), testado contra um aparelho
> simulado; falta o teste com a placa.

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
- O app usa `@orbital-systems/react-native-esp-idf-provisioning`, wrapper
  React Native das bibliotecas oficiais da Espressif para Android e iOS.

Endpoints customizados (JSON dentro da sessão cifrada) cobrem calibração,
vínculo e status.

## 2. Anúncio

| Item | Valor |
|---|---|
| Nome BLE | `NIVEL-XXXX` (4 últimos hex do MAC) |
| UUID do serviço | `108576ea-105e-4610-9c96-bdd4dccad1d6` |
| Janela | 5 min após entrar em pareamento (configurável) |
| LED | Piscando a 2 Hz |

A etiqueta traz um QR no formato da Espressif, que o app lê para obter
nome e PoP (também aceito pelos apps oficiais):

```json
{"ver":"v1","name":"NIVEL-A1B2","pop":"k3j9x2qz","transport":"ble"}
```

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
O firmware valida `d_full_mm >= 50`, `d_empty_mm - d_full_mm >= 100` e
`d_empty_mm <= 4500`.

> A calibração gravada via BLE vale até o aparelho receber a config do
> backend (tópico `config`, retido), que **prevalece**. Por isso o app deve
> também gravar a calibração no backend (`PUT /v1/devices/{id}/config`)
> logo após o onboarding.

Leitura ao vivo (assistente de calibração "usar leitura atual"):
```json
{ "op": "measure" }
```
```json
{ "ok": true, "sensor_status": "OK", "distance_mm": 412.6, "stddev_mm": 1.8, "age_ms": 830 }
```
Durante o pareamento o firmware mede continuamente (~a cada 3 s) e devolve a
última leitura, sem bloquear o BLE. Sem leitura ainda:
`{ "ok": false, "error": "NO_MEASUREMENT_YET" }`.

#### `claim` (escrita)
```json
{ "claim_token": "<emitido por POST /v1/devices/claim-tokens>", "api_base": "https://api.example.com" }
```
Resposta: `{ "ok": true }`. O firmware guarda o token em RAM e, após
conectar ao Wi-Fi, chama `POST /v1/device-api/claim` com a **prova de
posse** calculada com a chave de fábrica (ver `contracts/openapi.yaml`). A
chave e a prova nunca passam pelo BLE. O token **não** é gravado em NVS (vale
para um só aparelho e expira em 15 min). `api_base` é opcional
(padrão no menuconfig) e precisa começar com `https://`.

Se o claim falhar (`ERROR` com `CLAIM_REJECTED` ou `NO_INTERNET`), o app
pode pedir um token novo ao backend e escrever `claim` de novo na mesma
sessão: o firmware tenta outra vez.

#### `wifi-reset` (escrita)
Requisição: `{}`. Resposta: `{ "ok": true }`. Esquece a rede que já conectou
nesta sessão, para o app enviar outra (ex.: conectou, mas sem internet). Sem
isso o componente da Espressif recusa um segundo `prov-config`. Para repetir só
o vínculo na mesma rede, basta escrever `claim` de novo.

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
| `CLOUD_BOUND` | Claim aceito e credenciais gravadas (ou aparelho já vinculado, no re-pareamento só de Wi-Fi) |
| `ERROR` | `detail` traz o código (tabela abaixo) |

| `detail` | Causa | Tentar de novo com token novo? |
|---|---|---|
| `CLAIM_REJECTED` | HTTP 400 ou 401 | Sim |
| `CLAIM_EXPIRED` | HTTP 410 | Sim |
| `DEVICE_NOT_VERIFIED` | HTTP 403: prova errada ou aparelho não registrado | Não |
| `ALREADY_CLAIMED` | HTTP 409: vinculado a outra conta, que precisa desvincular | Não |
| `NO_INTERNET` | Sem rede ou servidor indisponível (5xx) | Sim |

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

## 5. Detalhes de implementação
- O serviço **não** para sozinho após o Wi-Fi conectar
  (`wifi_prov_mgr_disable_auto_stop`): os endpoints continuam ativos até
  `CLOUD_BOUND`. Depois disso o firmware espera o app ler `status` (ou 15 s),
  encerra o BLE e **reinicia em modo normal**.
- Senha errada ou rede não encontrada: o app pode reenviar `prov-config`
  na mesma sessão.
- **A rede anterior nunca se perde numa troca que falha.** O componente da
  Espressif grava a rede nova por cima da antiga antes de saber se ela
  funciona. Por isso, ao abrir o pareamento, o firmware guarda uma cópia da
  rede atual na NVS e a apaga quando chega a `CLOUD_BOUND` (ou quando o servidor
  respondeu pela rede nova, mesmo recusando o vínculo). Se o pareamento
  terminar de outro jeito, inclusive por falta de energia, a rede anterior
  volta no boot seguinte.
- Um `claim` novo apaga o erro do anterior: `status` volta a `WIFI_OK` enquanto
  o servidor não responde.
- As decisões do pareamento ficam em `app_core/prov_fsm.c`, testado em host.
- Salt/verifier do SRP são gerados uma vez a partir do PoP (usuário
  `wifiprov`, padrão das bibliotecas da Espressif) e ficam em cache na NVS.
- **PoP:** lido da partição `fctry` (gravada na fábrica). Numa placa de
  desenvolvimento sem PoP, o firmware gera um aleatório de 8 caracteres e o
  imprime no console (`PoP de fabrica ausente; gerado...`).
- Prazo: 5 min sem uso do app para aparelho já configurado (volta ao modo
  normal, também se o vínculo falhou com o Wi-Fi conectado); sem prazo para
  aparelho novo.

## 6. Modo de recuperação
Implementado no firmware e no app (tela "Trocar Wi-Fi" do monitor); não
testado em placa.

Um aparelho já configurado que fica **30 min sem Wi-Fi** (roteador trocado,
senha alterada) reinicia com o BLE aberto por **10 min**, com o mesmo nome
`NIVEL-XXXX` e o mesmo PoP. Só existem os endpoints padrão (`prov-session`,
`prov-scan`, `prov-config`), `dev-info`, `status` e `wifi-reset`: **calibração e claim
exigem o pareamento pelo botão**. Sem sucesso, ele volta ao modo normal e
tenta o Wi-Fi gravado; se continuar fora, abre o BLE de novo depois de
50 min (ciclo de 1 h). Os tempos ficam no `menuconfig`
(`NIVEL_RECOVERY_*`; 0 desativa).

- Com credenciais novas que conectam, `status` vai a `WIFI_OK` e logo a
  `CLOUD_BOUND` (o vínculo é o mesmo); o aparelho reinicia em modo normal.
- Se faltar energia durante a janela, ele volta em modo normal: o roteador
  provavelmente também reiniciou.
- Um boot de recuperação não acontece com OTA gravando nem com o botão
  pressionado.

O app confere que o `device_id` do `dev-info` é o da tela de onde o usuário
veio antes de enviar o Wi-Fi, para não trocar a rede do monitor errado.
