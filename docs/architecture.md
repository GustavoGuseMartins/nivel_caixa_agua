# Arquitetura — Monitor de Nível V0

Documento vivo. Registra as decisões de stack, as divergências em relação à
especificação original (`software_monitor_nivel_v0.md`) e as questões em aberto.

## 1. Decisões

| # | Tema | Decisão | Status |
|---|------|---------|--------|
| D1 | Alimentação | Fonte ligada na tomada (5 V). Wi-Fi e MQTT ficam conectados; Deep Sleep só no "desligar" pelo botão. | **Decidido** |
| D2 | Ciclo | Mede localmente com mais frequência (30–60 s) e transmite a cada 5–15 min ou na hora, em evento crítico. | **Decidido** |
| D3 | App mobile | React Native (TypeScript). | **Decidido** |
| D4 | Infra | VPS própria, serviços em Docker Compose. | **Decidido** |
| D5 | Idioma | Código e identificadores em inglês; docs, app e mensagens em pt-BR. | **Decidido** |
| D6 | Firmware | ESP-IDF **v5.5.x** puro (CMake/`idf.py`), sem PlatformIO. | Proposto |
| D7 | Telemetria | MQTT 3.1.1/5 sobre TLS (porta 8883). Dá canal de volta (config/OTA) e *Last Will* para detectar queda de energia em ~1–2 min. | Proposto |
| D8 | Backend | Node.js + TypeScript (Fastify), PostgreSQL + TimescaleDB, broker Mosquitto com auth/ACL via backend. Tipos gerados dos JSON Schemas e compartilhados com o app. | Proposto |
| D9 | Provisionamento BLE | Componente oficial de provisionamento do ESP-IDF com **Security 2** (SRP6a + PoP na etiqueta) e endpoints customizados. Ver `ble_protocol.md`. | Proposto |
| D10 | Push | FCM para Android e iOS (APNs via FCM). | Proposto |
| D11 | Filtro temporal | Kalman 1D (aceita `dt` variável e usa a variância da rajada); EMA disponível como alternativa. | Proposto |

## 2. Visão geral

```text
 A02YYUW --UART--> ESP32-C3 --MQTT/TLS--> Mosquitto --> backend (Fastify) --> PostgreSQL/Timescale
                     ^   |                                   |  ^
                 BLE |   +--HTTPS (claim, OTA)---------------+  | REST/JWT
                     |                                          |
                 App React Native <------------- FCM push ------+
```

### Fluxo de dados
1. O firmware mede a cada `measure_interval_s` (rajada de 15–21 amostras com
   o rádio ocioso), aplica o pipeline e avalia eventos críticos localmente.
2. Transmite em `report_interval_s` ou imediatamente em evento crítico.
3. O backend valida o schema, **recalcula `level_pct` a partir de
   `distance_mm`** com a calibração vigente (fonte da verdade) e grava.
4. O motor de alertas roda a cada mensagem; um job roda a detecção de
   offline (reforçada pelo *Last Will* do MQTT).
5. Mudanças de configuração feitas no app são publicadas como mensagem
   retida em `v1/devices/{id}/config`; o dispositivo aplica e confirma.

## 3. Firmware

### Camadas (`/firmware`)
| Componente | Conteúdo | Depende de hardware? |
|---|---|---|
| `components/signal_processing` | Rajada (faixa → mediana → outliers → média aparada), Kalman/EMA, nível %, volume, eventos locais | **Não** (C99, testado em host) |
| `components/app_core` | Máquina de estados do botão, agendador de envio (banda morta/heartbeat), backoff, JSON da telemetria, parser da config remota, semver | **Não** (testado em host) |
| `components/a02yyuw` | Parser do frame (portátil) + driver UART ESP-IDF | Só o driver |
| `components/board_io` | LED (padrões por `esp_timer`) e leitura do botão | Sim |
| `components/storage` | NVS: config, credenciais, modo de boot, PoP (`fctry`) | Sim |
| `components/connectivity` | Wi-Fi + SNTP com backoff, MQTT/TLS com LWT, claim HTTPS | Sim |
| `components/ota` | OTA HTTPS com SHA-256 e watchdog de rollback | Sim |
| `components/provisioning` | BLE Security 2 + endpoints `dev-info`/`calib`/`claim`/`status` | Sim |
| `main` | Escolha do modo de boot, laço da aplicação, medição, modo bancada | Sim |

O núcleo portátil é o que será reaproveitado na Linha Pro (STM32WL).

### Pipeline da rajada
1. Descarta amostras fora de `[30, 4500] mm`.
2. Se sobram menos de `min_valid_samples` (9): classifica a falha e **não**
   calcula nível (`CHECKSUM_ERROR` > `OUT_OF_RANGE` > `SENSOR_TIMEOUT`).
3. Mediana → descarta `|x − mediana| > 80 mm` (reflexões, eco na boia),
   desde que ainda restem amostras suficientes.
4. Média aparada (20 % de cada ponta) e desvio padrão.
5. Kalman 1D entre rajadas com `R = σ²/n` e reinício por salto confirmado
   (2 leituras > 60 mm), para não atrasar o enchimento.

Simulação em host (água agitada ±25 mm, 15 % de picos): pior erro de 9,2 mm
em 500 rajadas.

### Partições (4 MB)
| Nome | Offset | Tamanho | Uso |
|---|---|---|---|
| nvs | 0x9000 | 24 KB | Wi-Fi, calibração, credenciais |
| otadata | 0xF000 | 8 KB | Seleção da imagem OTA |
| phy_init | 0x11000 | 4 KB | |
| ota_0 / ota_1 | 0x20000 / 0x200000 | 1,875 MB cada | Imagens A/B com rollback |
| coredump | 0x3E0000 | 64 KB | Crash dump enviado à nuvem no boot seguinte |
| fctry | 0x3F0000 | 64 KB | Dados de fábrica (PoP do BLE, número de série) |

Sem partição `factory`. A imagem só é confirmada
(`esp_ota_mark_app_valid_cancel_rollback`) depois de conectar ao broker;
se falhar, o bootloader volta para a anterior.

### Memória
Desligar o BLE com `esp_bt_mem_release()` é **irreversível até o reboot**.
Por isso, entrar em pareamento (botão 3 s) grava uma flag e **reinicia** o
aparelho direto no modo de provisionamento; ao terminar, reinicia de novo
em operação normal, sem BLE na RAM.

### Modos de boot
| Modo | Quando | O que roda |
|---|---|---|
| Bancada | `CONFIG_NIVEL_BENCH_MODE` | Só sensor + pipeline + console |
| Pareamento | Sem Wi-Fi/vínculo, botão 3 s ou reset de fábrica | BLE + Wi-Fi + medição contínua para o assistente |
| Normal | Configurado | Medição, MQTT, config remota, OTA |

Pareamento e normal nunca convivem: a troca é sempre por reboot, com uma
flag em NVS.

### Laço da operação normal
Uma só task decide tudo; botão, MQTT e OTA só postam eventos numa fila.
A cada `measure_interval_s`: rajada do sensor → filtro → nível → eventos →
`report_decide` → publica ou guarda no buffer offline (48 leituras). Como a
publicação acontece **depois** da rajada, na mesma task, o firmware nunca
transmite telemetria durante a leitura. Beacons e keepalive do Wi-Fi
continuam (o rádio fica em modem sleep); o filtro Pi do hardware e o
contador de erros de checksum na telemetria vão mostrar se isso basta.

### Botão e LED
| Botão (segurar) | LED enquanto segura | Ao soltar |
|---|---|---|
| < 3 s | — | Mede agora |
| 3–5 s | Pisca 2 Hz | Reinicia em pareamento BLE |
| 5–10 s | Apagado | Publica `shutdown` e entra em Deep Sleep |
| ≥ 10 s | Aceso fixo | Reset de fábrica (apaga Wi-Fi, vínculo e config; mantém o PoP) |

| Estado | LED |
|---|---|
| Boot | 3 piscadas rápidas |
| Normal | Pulso curto a cada 5 s |
| Pareamento | 2 Hz |
| Erro (sensor, Wi-Fi > 60 s, nuvem > 120 s) | Piscada dupla lenta |
| OTA baixando | Cintilação rápida |
| Deep Sleep | Apagado |

### OTA
1. A cada 24 h (a primeira entre 10 e 40 min após o boot, para espalhar a
   carga) ou com o comando `ota_check`.
2. `GET /v1/device-api/firmware/latest` → se a versão for maior, baixa por
   HTTPS, calcula o SHA-256 durante o download e confere com o valor
   anunciado; `esp_ota_end` valida a imagem.
3. Reinicia; a imagem nova só é confirmada quando conectar ao broker. Sem
   isso em 10 min, volta para a anterior.

## 4. Pendências do firmware

| Item | Situação |
|---|---|
| Testes em hardware | Nada foi gravado em placa. O QEMU do C3 não emula o ADC que o Wi-Fi calibra no boot, então só há testes em host e build. |
| Assinatura de imagem OTA | Hoje: TLS + SHA-256 anunciado pelo backend. Falta decidir entre *signed apps* sem Secure Boot (exige gerenciar uma chave de assinatura) ou Secure Boot v2 + Flash Encryption na produção. |
| Rollback × roteador desligado | Se o Wi-Fi estiver fora do ar justo após um OTA, a imagem volta para a anterior (o servidor oferece de novo depois). Aceitável na V0. |
| BLE de recuperação automática | Não implementado (seção 6 do `ble_protocol.md`). |
| Upload do coredump | A partição grava o crash; falta enviar para a nuvem no boot seguinte. |
| Temperatura do chip na telemetria | Não implementado. |

## 5. Questões técnicas abertas

### 5.1 Deriva térmica × alerta de queda anormal
A velocidade do som varia ≈ 0,18 %/°C. Se o sensor não compensar
internamente, o resfriamento noturno **aumenta** a distância medida, o que
parece uma queda de nível justamente na janela do alerta:

| Distância até a água | ΔT | Erro de distância | Erro de nível (caixa com 800 mm úteis) |
|---|---|---|---|
| 900 mm | 10 °C | ~16 mm | ~2 % |
| 900 mm | 25 °C | ~41 mm | ~5 % |

Enquanto não houver validação de bancada (câmara/estufa ou caixa real com
termômetro):
- a queda brusca local fica **desativada** (`rapid_drop_threshold_pct = 0`);
- o alerta noturno no backend exige queda **monotônica** e sustentada na
  janela, e não só a diferença entre dois pontos;
- a telemetria pode ganhar a temperatura interna do chip como referência
  grosseira.

### 5.2 Modo de saída do A02YYUW
O pino RX do sensor (nosso GPIO5) define processado × tempo real, e há uma
variante "UART controlled". O driver suporta os três modos; o padrão é
**processado** (TX em repouso alto). Confirmar com o lote recebido.

### 5.3 Retorno do sensor sem eco / abaixo da zona cega
Ainda não se sabe o que o A02YYUW envia sem eco (0? 0xFFFF? nada?). Hoje
qualquer valor fora de `[30, 4500]` é tratado como fora de faixa. Validar
em bancada.

## 6. Divergências em relação à especificação original

| Item da spec | Mudança | Motivo |
|---|---|---|
| `device_id` = `esp32c3_` + 3 bytes | MAC completo (12 hex) | Evitar colisão com milhares de aparelhos. |
| — | `sensor_status` = `OUT_OF_RANGE` também quando a calibração gravada é inválida | Nunca publicar nível calculado com calibração errada. |
| `level_pct` sempre número | `null` (e `distance_mm` `null`) quando `sensor_status != OK` | Nunca representar falha como 0 %. |
| Payload mínimo | Campos opcionais: `event`, `seq`, `boot_count`, `reset_reason`, `uptime_s`, `free_heap`, `valid_samples`, `stddev_mm` | Diagnóstico em campo e soak test. |
| `timestamp` obrigatório numérico | Pode ser `null` antes do SNTP; backend usa `received_at` | Não descartar leitura por falta de relógio. |
| Status de onboarding por notificação GATT | Consultado (polling) via endpoint | O provisionamento oficial do ESP-IDF é requisição/resposta. |
| App escolhe rede Wi-Fi | Lista vem do **scan do ESP** via BLE | O iOS não permite listar redes; também esconde redes 5 GHz. |
| Sem canal backend → dispositivo | Tópicos `config` (retido) e `cmd` | Calibração/limiares editados no app e disparo de OTA. |
| — | Evento `shutdown` antes do Deep Sleep | Diferenciar "desligado pelo usuário" de queda de energia. |
| — | Reset de fábrica (botão 10 s) | Trocar de dono / limpar credenciais. |
| — | BLE de recuperação automático após N min sem Wi-Fi (só troca de credenciais, com PoP) | Troca de senha do roteador sem subir no telhado. |

## 7. Custos e volume de dados
1000 dispositivos enviando a cada 5 min = 288 mil linhas/dia (~1 GB/mês sem
compressão). Mitigação:
- `report_deadband_pct` + `heartbeat_interval_s` (envia só se mudou);
- TimescaleDB com compressão, dado bruto por 90 dias e agregados
  contínuos (15 min / 1 h / 1 d) mantidos indefinidamente.
