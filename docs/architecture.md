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
| Pasta | Conteúdo | Depende de hardware? |
|---|---|---|
| `components/signal_processing` | Rajada (faixa → mediana → outliers → média aparada), Kalman/EMA, nível %, volume, eventos locais | **Não** (C99, testado em host) |
| `components/a02yyuw` | Parser do frame (portátil) + driver UART ESP-IDF | Só o driver |
| `main` | App de bancada (Marco 2); vira a máquina de estados no Marco 3 | Sim |
| *(Marco 3)* `button`, `led`, `provisioning`, `connectivity`, `ota`, `state_machine` | | Sim |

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

## 4. Questões técnicas abertas

### 4.1 Deriva térmica × alerta de queda anormal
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

### 4.2 Modo de saída do A02YYUW
O pino RX do sensor (nosso GPIO5) define processado × tempo real, e há uma
variante "UART controlled". O driver suporta os três modos; o padrão é
**processado** (TX em repouso alto). Confirmar com o lote recebido.

### 4.3 Retorno do sensor sem eco / abaixo da zona cega
Ainda não se sabe o que o A02YYUW envia sem eco (0? 0xFFFF? nada?). Hoje
qualquer valor fora de `[30, 4500]` é tratado como fora de faixa. Validar
em bancada.

## 5. Divergências em relação à especificação original

| Item da spec | Mudança | Motivo |
|---|---|---|
| `device_id` = `esp32c3_` + 3 bytes | MAC completo (12 hex) | Evitar colisão com milhares de aparelhos. |
| `level_pct` sempre número | `null` (e `distance_mm` `null`) quando `sensor_status != OK` | Nunca representar falha como 0 %. |
| Payload mínimo | Campos opcionais: `event`, `seq`, `boot_count`, `reset_reason`, `uptime_s`, `free_heap`, `valid_samples`, `stddev_mm` | Diagnóstico em campo e soak test. |
| `timestamp` obrigatório numérico | Pode ser `null` antes do SNTP; backend usa `received_at` | Não descartar leitura por falta de relógio. |
| Status de onboarding por notificação GATT | Consultado (polling) via endpoint | O provisionamento oficial do ESP-IDF é requisição/resposta. |
| App escolhe rede Wi-Fi | Lista vem do **scan do ESP** via BLE | O iOS não permite listar redes; também esconde redes 5 GHz. |
| Sem canal backend → dispositivo | Tópicos `config` (retido) e `cmd` | Calibração/limiares editados no app e disparo de OTA. |
| — | Evento `shutdown` antes do Deep Sleep | Diferenciar "desligado pelo usuário" de queda de energia. |
| — | Reset de fábrica (botão 10 s) | Trocar de dono / limpar credenciais. |
| — | BLE de recuperação automático após N min sem Wi-Fi (só troca de credenciais, com PoP) | Troca de senha do roteador sem subir no telhado. |

## 6. Custos e volume de dados
1000 dispositivos enviando a cada 5 min = 288 mil linhas/dia (~1 GB/mês sem
compressão). Mitigação:
- `report_deadband_pct` + `heartbeat_interval_s` (envia só se mudou);
- TimescaleDB com compressão, dado bruto por 90 dias e agregados
  contínuos (15 min / 1 h / 1 d) mantidos indefinidamente.
