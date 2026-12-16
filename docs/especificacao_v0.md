# Especificação de Execução — Software do Monitor de Nível de Água (V0)

## 1. Instruções de Execução para o Agente (Claude)

Este documento é a especificação técnica e o guia de execução para o desenvolvimento completo do **ecossistema de software da V0**, composto por três frentes integradas:
1. **Firmware embarcado** (`ESP32-C3-WROOM-02-N4`, 4 MB Flash, 400 KB SRAM)
2. **Backend / Nuvem** (ingestão de telemetria, regras de alerta, Push e OTA)
3. **Aplicativo Mobile** (provisionamento via BLE, dashboard, configurações e alertas)

### Princípios Arquiteturais e Restrições Obrigatórias
- **Arquitetura modular para reuso na Linha Pro (Produto 2):** o núcleo de software (processamento de sinal, regras de negócio, contratos de API, nuvem e app) deve ser desacoplado do hardware específico do `ESP32-C3` e do sensor `A02YYUW`. No futuro, o mesmo ecossistema suportará placas `STM32WL` com LoRa/4G e sensores 4–20 mA / RS485.
- **Otimização de custos de nuvem:** o dispositivo deve processar e filtrar leituras localmente e transmitir telemetria apenas a cada **5 a 15 minutos** — ou **imediatamente** em caso de evento crítico (cruzamento do nível baixo ou queda brusca). A infraestrutura deve operar com baixo custo (VPS básica ou camada *serverless* como Firebase/Supabase) suportando milhares de dispositivos nesse ritmo.
- **Regra obrigatória de UX / Comunicação de Produto:** em caixas d'água com boia mecânica ligada diretamente à rede da rua, a água é reposta continuamente conforme sai. Portanto, o recurso de detecção de anomalia deve ser nomeado e comunicado no app exclusivamente como **"alerta de queda anormal de nível"**, sem prometer detecção garantida de microvazamentos com a rede aberta.
- **Resiliência em campo:** dispositivos ficarão instalados sob telhados ou em áreas de difícil acesso. Watchdog Timer (WDT), reconexão automática com *backoff* exponencial, diferenciação entre falha de sensor e caixa vazia, e **OTA via HTTPS com rollback** são obrigatórios na V0.

### Decisões de Stack a Definir no Início da Implementação
Caso o usuário não especifique previamente na sessão de execução, adotar uma stack pragmática e documentar a escolha em `/docs/architecture.md`:
- **Firmware:** ESP-IDF (recomendado para controle fino de Wi-Fi/BLE/OTA/Deep Sleep) ou PlatformIO com framework ESP-IDF.
- **Protocolo de Telemetria:** MQTT sobre TLS (recomendado para escala/telemetria) ou HTTPS REST.
- **Backend:** VPS básica (ex.: Node.js/TypeScript ou Python/FastAPI + PostgreSQL/TimescaleDB + Mosquitto/EMQX) ou Firebase/Supabase.
- **App Mobile:** Flutter ou React Native (com suporte maduro a BLE e Push Notifications via FCM/APNs).

---

## 2. Estrutura do Repositório Git

Organizar o monorepo (ou repositórios espelhando esta separação) conforme abaixo:

```text
/monitor-nivel-v0
├── /docs                  # SRS, contrato de API, protocolo BLE, manual e planos de teste
├── /hardware              # (Referência externa — mantido pelo fluxo de hardware)
├── /firmware              # Código ESP-IDF/PlatformIO (HAL, filtros, BLE, MQTT/HTTPS, OTA)
└── /software
    ├── /backend           # API, ingestão de telemetria, motor de alertas, Push, servidor OTA
    └── /mobile            # Aplicativo Mobile (onboarding BLE, dashboard, configs, Push)
```

---

## 3. Contratos Compartilhados (Fonte Única da Verdade)

### 3.1 Contrato Hardware ↔ Firmware (`ESP32-C3-WROOM-02`)

Não alterar o mapeamento de GPIOs sem validação prévia no documento de hardware:

| GPIO / Pino | Direção | Função no Firmware | Observações Críticas |
|---|---|---|---|
| **GPIO4** | Input (UART1 RX) | Recebe frames do sensor `A02YYUW` | 9600 bps, 8N1. |
| **GPIO5** | Output (UART1 TX) | Ligado ao pino `RX` do `A02YYUW` | Atenção ao modo do `A02YYUW` (nível lógico/controle de modo processado vs. tempo real conforme datasheet do lote). |
| **GPIO3** | Input (RTC GPIO) | Botão externo NA (tampa) | Pull-up externo `10 kΩ`; ativo em nível `LOW`. **Capaz de acordar o ESP32-C3 do *Deep Sleep*.** |
| **GPIO6** | Output | LED de status externo (tampa) | Indica pareamento BLE, operação normal, erro e OTA. |
| **GPIO18 / GPIO19** | USB Nativa | USB Serial/JTAG | Console de debug/logs e gravação direta pela USB-C. |
| **GPIO9** | Input (*Strapping*) | Botão BOOT interno | Não reutilizar para periféricos. |
| **GPIO8 / GPIO2** | *Strapping pins* | Reservados para boot | Não configurar cargas para GND. |

### 3.2 Contrato de Telemetria (Dispositivo → Backend)

Payload JSON obrigatório (via MQTT sobre TLS ou HTTPS POST):

```json
{
  "device_id": "esp32c3_a1b2c3",
  "timestamp": 1734315600,
  "distance_mm": 420,
  "level_pct": 68.5,
  "rssi": -64,
  "sensor_status": "OK",
  "fw_version": "0.1.0"
}
```

#### Semântica dos Campos
- `device_id`: identificador único do dispositivo (ex.: prefixo `esp32c3_` + MAC).
- `timestamp`: Unix epoch em segundos (UTC), sincronizado via SNTP após conexão Wi-Fi.
- `distance_mm`: distância filtrada em milímetros entre o sensor e a superfície da água (ou `null` em caso de falha de leitura).
- `level_pct`: nível calculado em porcentagem (`0.0` a `100.0`, limitado a `[0, 100]`).
- `rssi`: intensidade do sinal Wi-Fi em dBm.
- `sensor_status`: enum explícito para diferenciar falha física de reservatório vazio:
  - `"OK"`: leitura válida dentro da faixa esperada.
  - `"SENSOR_TIMEOUT"`: ausência de resposta UART do `A02YYUW`.
  - `"CHECKSUM_ERROR"`: falha persistente na validação do *checksum* dos pacotes.
  - `"OUT_OF_RANGE"`: distância abaixo da zona cega (< 30 mm) ou acima do alcance máximo (> 4500 mm).
- `fw_version`: versão semântica do firmware em execução (ex.: `"0.1.0"`).

### 3.3 Contrato de Provisionamento BLE (App ↔ Firmware)

Definir um serviço GATT dedicado (documentar UUIDs exatos em `/docs/ble_protocol.md`) contendo características para:
1. **Leitura de informações do dispositivo:** `device_id`, `fw_version`, estado atual de conexão Wi-Fi.
2. **Escrita de credenciais Wi-Fi:** `ssid` e `password`.
3. **Escrita de calibração da caixa:** `d_empty_mm` (distância em mm para 0%) e `d_full_mm` (distância em mm para 100%), com validação `d_empty_mm > d_full_mm >= 50`.
4. **Vínculo de conta (*claim*):** token ou `user_id` temporário emitido pelo backend para associar o `device_id` à conta do usuário.
5. **Notificação de status de onboarding:** `CONNECTING_WIFI`, `WIFI_OK`, `WIFI_AUTH_FAIL`, `CLOUD_BOUND`, `ERROR`.

---

## 4. Especificação do Firmware (`ESP32-C3`)

### 4.1 Arquitetura em Camadas
Estruturar o diretório `/firmware` em módulos desacoplados:
- **`hal/` (Drivers):**
  - `a02yyuw_driver`: interface UART1 (`GPIO4`/`GPIO5`, 9600 bps, 8N1), leitura do pacote de 4 bytes (`0xFF`, `DATA_H`, `DATA_L`, `SUM`), validação `SUM == (0xFF + DATA_H + DATA_L) & 0xFF`, conversão `distance_mm = (DATA_H << 8) | DATA_L`, controle de timeout.
  - `button_driver`: leitura do `GPIO3` com *debounce*, medição de tempo de pressão contínua (3 s / 5 s) e configuração de *RTC wake-up* para *Deep Sleep*.
  - `led_driver`: padrões não bloqueantes (via timer/task) para os estados visuais no `GPIO6`.
- **`signal_processing/` (Independente de MCU — testável em host):**
  - Coleta em rajadas de **15 a 21 amostras**.
  - **Filtro de mediana + média aparada** (*trimmed mean*) para descartar picos espúrios, reflexões e marolas.
  - **Suavização temporal** via **EMA** (*Exponential Moving Average*) ou **Filtro de Kalman 1D**.
  - **Cálculo de nível (%):**
    $$\text{Nível (\%)} = \text{clamp}\left(\frac{D_{\text{vazio}} - D_{\text{atual}}}{D_{\text{vazio}} - D_{\text{cheio}}} \times 100,\; 0,\; 100\right)$$
  - Suporte opcional a tabela/perfil geométrico (ex.: caixa cônica com diâmetros de topo e base) para estimativa de volume em litros.
  - **Compensação / Tolerância à deriva térmica:** considerar que a velocidade do som varia com a temperatura ($v(T) \approx 331{,}3 + 0{,}606 \cdot T\text{ m/s}$); evitar limiares hipersensíveis de queda brusca no firmware até validação em campo da compensação interna do lote do `A02YYUW`.
- **`state_machine/`:** coordenação de modos de operação, ciclo de medição e eventos do botão.
- **`provisioning/`:** servidor GATT BLE para onboarding e persistência segura de configurações em **NVS** (*Non-Volatile Storage*).
- **`connectivity/`:** cliente Wi-Fi com *backoff* exponencial, sincronização SNTP, cliente MQTT sobre TLS (ou HTTPS) e detecção de evento crítico para envio imediato.
- **`ota/`:** atualização **OTA via HTTPS** com validação de assinatura/integridade, tabela de partições dual (`ota_0` e `ota_1` dentro dos 4 MB de Flash) e rollback automático caso o novo firmware falhe ao conectar/confirmar saúde.

### 4.2 Ciclo de Medição com Baixo Ruído
Para evitar interferência elétrica dos picos de corrente do Wi-Fi sobre o sensor ultrassônico:
1. Colocar o rádio Wi-Fi em estado inativo/silencioso durante a janela de leitura (ou realizar a rajada antes de transmitir).
2. Coletar a rajada de 15 a 21 amostras do `A02YYUW`.
3. Validar taxa mínima de amostras válidas (se abaixo do mínimo, marcar `SENSOR_TIMEOUT` ou `CHECKSUM_ERROR` — nunca reportar `0%` como se fosse caixa vazia).
4. Aplicar mediana + média aparada + EMA/Kalman 1D e calcular `level_pct`.
5. Comparar com limiar local de nível baixo e taxa de queda brusca:
   - Se **evento crítico** (cruzou nível baixo ou queda brusca): transmitir imediatamente.
   - Caso contrário: transmitir no intervalo padrão configurado (**5 a 15 minutos**).

### 4.3 Máquina de Estados do Botão (`GPIO3`) e LED (`GPIO6`)

| Estado Atual | Ação do Usuário no Botão (`GPIO3`) | Transição / Comportamento | Padrão do LED (`GPIO6`) |
|---|---|---|---|
| **Operação Normal** | — | Medição periódica e envio à nuvem | Aceso contínuo ou pulso breve periódico (baixo brilho/ciclo) |
| **Operação Normal** | Segurar por **3 segundos** | Entra em modo de **pareamento BLE** (com timeout configurável, ex.: 5 min) | Piscando rapidamente (ex.: 2 Hz) |
| **Operação Normal** | Segurar por **5 segundos** | Entra em **Deep Sleep** ("desligado"), habilitando *RTC wake-up* no `GPIO3` | Apagado |
| **Deep Sleep** | **Toque curto** | Acorda o dispositivo, inicializa sistema e retoma operação normal | Feedback de inicialização → Operação Normal |
| **Erro (Sensor / Wi-Fi)** | — | Tenta recuperação automática com *backoff* exponencial | Piscada dupla lenta (padrão distinto do BLE) |

### 4.4 Resiliência Obrigatória
- **Watchdog Timer (WDT):** ativo nas tasks críticas; reinicialização limpa em caso de travamento.
- **Reconexão com *backoff* exponencial:** evitar tempestade de reconexões em queda de roteador ou servidor.
- **Gestão de RAM (400 KB SRAM):** desligar/liberar completamente a pilha BLE após concluir o provisionamento, liberando memória para Wi-Fi + TLS + OTA.

---

## 5. Especificação do Backend e Motor de Alertas

### 5.1 Requisitos Funcionais do Backend
1. **Autenticação e Gestão de Contas:** cadastro/login de usuários, tokens JWT/sessão, vínculo seguro entre `user_id` e `device_id`.
2. **Ingestão de Telemetria:** endpoint HTTPS ou broker MQTT sobre TLS validando autenticação do dispositivo e schema JSON do contrato (Seção 3.2).
3. **Armazenamento de Séries Temporais:** persistência de histórico de medições (`distance_mm`, `level_pct`, `rssi`, `sensor_status`, `timestamp`) com índices por `(device_id, timestamp)` para consultas rápidas de gráfico no app.
4. **Configuração por Dispositivo:** armazenar `d_empty_mm`, `d_full_mm`, `low_level_threshold_pct`, `hysteresis_pct`, `abnormal_drop_threshold_pct`, `night_window_start`/`end`, perfil geométrico opcional e intervalo de reporte (5–15 min).
5. **Gestão de OTA:** endpoint para consulta de última versão disponível (`fw_version` + URL HTTPS + SHA-256) e hospedagem de binários assinados.

### 5.2 Motor de Alertas e Notificações Push

Implementar avaliação de regras a cada telemetria recebida e job periódico para detecção de offline:

| Tipo de Alerta | Regra de Disparo | Proteção contra Falsos Positivos / Spam |
|---|---|---|
| **Nível Baixo** | `level_pct <= low_level_threshold_pct` (com `sensor_status == "OK"`) | Aplicar **histerese** (ex.: só rearmar o alerta quando o nível subir acima de `low_level_threshold_pct + 5%`) e cooldown mínimo. |
| **Queda Anormal de Nível** | Queda sustentada acima de **5–8%** (configurável) na janela noturna (madrugada) **ou** taxa $\Delta\text{nível}/\Delta t$ fora do padrão esperado | Ignorar leituras com `sensor_status != "OK"`; exigir confirmação em janela temporal para evitar ruído/deriva térmica. Texto de Push alinhado à regra de UX (sem prometer detecção de microvazamento com boia aberta). |
| **Falha de Sensor** | `sensor_status` em `SENSOR_TIMEOUT`, `CHECKSUM_ERROR` ou `OUT_OF_RANGE` por N ciclos consecutivos | Diferenciar claramente na notificação de "nível baixo / caixa vazia". |
| **Dispositivo Offline** | Ausência de telemetria por **mais de 1 hora** (job agendado no backend) | Enviar 1 alerta de queda de energia/Wi-Fi e notificar opcionalmente quando voltar online. |

---

## 6. Especificação do Aplicativo Mobile (V0)

### 6.1 Fluxos e Telas Obrigatórias
1. **Autenticação:** login/cadastro do usuário e registro de token de Push (FCM/APNs).
2. **Onboarding / Provisionamento via BLE:**
   - Instruir o usuário a segurar o botão externo por 3 s até o LED piscar.
   - Escanear e conectar ao dispositivo `ESP32-C3` via BLE.
   - Selecionar rede Wi-Fi e enviar SSID + senha.
   - Assistente de calibração: informar $D_{\text{vazio}}$ (distância até o fundo) e $D_{\text{cheio}}$ (distância até o nível máximo, lembrando da folga de 5–10 cm) — opcionalmente permitindo capturar a leitura atual ao vivo.
   - Vincular o dispositivo à conta do usuário e confirmar primeira telemetria online.
3. **Dashboard Principal:**
   - Nível atual em porcentagem (`0%` a `100%`) com indicador visual claro (e volume estimado em litros caso perfil geométrico esteja configurado).
   - Badge de status (`Online`, `Offline há X min`, `Erro no Sensor`), última atualização e qualidade do sinal Wi-Fi (`rssi`).
   - Gráfico de histórico de nível (ex.: 24 h, 7 dias, 30 dias).
4. **Configurações da Caixa e Alertas:**
   - Ajuste do limiar de alerta de nível baixo (%).
   - Ativação e configuração da janela noturna e sensibilidade do **alerta de queda anormal de nível** (incluindo nota explicativa sobre caixas com boia mecânica aberta).
   - Edição de calibração ($D_{\text{vazio}}$, $D_{\text{cheio}}$ e perfil geométrico opcional).
   - Informações técnicas do dispositivo (`device_id`, `fw_version`, verificação de OTA).
5. **Notificações Push:** recebimento e exibição clara de alertas de nível baixo, queda anormal, falha de sensor e dispositivo offline.

---

## 7. Plano de Execução por Marcos (Milestones para o Claude)

Executar o desenvolvimento em ordem incremental, validando cada marco com testes antes de avançar:

1. **Marco 1 — Contratos e Esqueleto do Repositório:** criar estrutura de pastas, documentação de contratos em `/docs` (JSON de telemetria, OpenAPI do backend, protocolo BLE GATT) e schemas compartilhados.
2. **Marco 2 — Núcleo do Firmware (HAL + Processamento de Sinal):** implementar driver `A02YYUW`, parser com *checksum*, pipeline de filtragem (mediana + média aparada + EMA/Kalman 1D), cálculo de `%` e testes unitários em host.
3. **Marco 3 — Conectividade, BLE, Botão/LED e OTA no Firmware:** implementar máquina de estados (`GPIO3`/`GPIO6`), provisionamento BLE + NVS (com liberação de RAM do BLE pós-uso), cliente MQTT/TLS ou HTTPS com *backoff*, WDT e OTA HTTPS com partições duais.
4. **Marco 4 — Backend e Motor de Alertas:** implementar API, ingestão de telemetria, persistência, motor de regras (nível baixo com histerese, queda anormal noturna/$\Delta\text{nível}/\Delta t$, offline > 1 h), integração Push e endpoint OTA.
5. **Marco 5 — Aplicativo Mobile (V0):** implementar onboarding BLE, dashboard com histórico, tela de configurações/calibração e recebimento de notificações Push.

---

## 8. Plano de Testes e Validação (V&V de Software)

### Testes Automatizados (Obrigatórios no Código)
- [ ] **Parser `A02YYUW`:** pacotes válidos, *checksum* inválido, bytes corrompidos, timeout e valores fora de faixa (< 30 mm / > 4500 mm).
- [ ] **Pipeline de Filtragem:** estabilidade da mediana + média aparada + EMA/Kalman 1D diante de picos espúrios e simulação de água agitada.
- [ ] **Cálculo de Nível:** limites 0% e 100% (*clamp*), inversão de parâmetros rejeitada, cálculo de volume em caixa cônica (se ativado).
- [ ] **Motor de Alertas (Backend):** disparo único com histerese em nível baixo, queda anormal na janela noturna (> 5–8%), alerta de offline após > 1 h sem telemetria e diferenciação entre falha de sensor e caixa vazia.

### Testes de Integração, Resiliência e Campo
- [ ] **Precisão em Bancada:** validar leituras em 5 pontos (vazio, 25%, 50%, 75%, cheio) e verificar estabilidade com água agitada.
- [ ] **Resiliência:** simular queda de Wi-Fi, queda de energia, desconexão física do cabo do sensor e atualização OTA (incluindo rollback em imagem defeituosa).
- [ ] **Teste de Estabilidade 72 h (*Soak Test*):** rodar o firmware continuamente por 3 dias monitorando heap livre / vazamento de memória (RAM), reconexões e contadores do WDT.
- [ ] **Validação em Campo (Caixa Real):** validar com tampa fechada durante ciclos térmicos dia/noite (deriva térmica vs. algoritmo de queda anormal) e durante o enchimento da caixa.
