# Especificação de Execução — Hardware do Monitor de Nível de Água (V0)

## 1. Instruções de Execução para o Agente (Claude)

Este documento é a especificação técnica e o guia de execução para o desenvolvimento completo do **hardware da V0** (esquemático, layout de PCB no KiCad, arquivos de fabricação/montagem para a JLCPCB, integração mecânica e plano de validação de bancada).

### Regras Inegociáveis de Execução
- **Escopo estrito na V0 (Residencial e Pequeno Comércio):** NÃO adicionar circuitos de 4–20 mA, RS485, LoRa (`STM32WL`), 4G/NB-IoT ou bateria de backup. Esses recursos pertencem exclusivamente à futura Linha Pro (Produto 2).
- **Fabricação Economic PCBA na JLCPCB (Face Única):** todos os componentes SMD devem ficar no **Top Layer** para evitar segundo estêncil e custos de montagem *Standard*. A única peça de furo é o borne `J4`, também no Top.
- **Zero soldagem manual na montagem final:** o sensor ultrassônico e a interface da tampa (botão + LED) devem conectar via conectores **JST-PH 4P SMD** já soldados pela JLCPCB.
- **Zero capacitores nas linhas UART (`TX`/`RX`):** o sinal do sensor `A02YYUW` é digital (9600 bps). Usar exclusivamente resistores em série de `100 Ω` e proteção ESD de baixa capacitância (`USBLC6-2SC6`, ~3,5 pF).
- **Zona livre de cobre sob a antena:** posicionar o `ESP32-C3-WROOM-02` na borda da PCB e remover **todo o cobre** (planos de GND e trilhas) em todas as camadas sob a área da antena impressa.
- **Sem capacitores eletrolíticos comuns (85 °C):** usar apenas capacitores cerâmicos MLCC com margem de tensão (25 V / 50 V) para suportar calor sob telhados e evitar perda de capacitância por *DC bias* em 3,3 V.

### Decisões em Aberto para Confirmar Antes de Fechar o Layout
Antes de gerar os Gerbers finais, confirmar ou padronizar dois pontos que exigem verificação prática:
1. **Atribuição do LED interno `D1` (0603 Basic):** presente na BOM original como LED interno de debug, mas sem pino atribuído no mapa de GPIOs. Recomendação: ligar como **LED de alimentação (3,3 V + `1 kΩ`)** ou atribuir explicitamente ao **`GPIO7`** (livre no `ESP32-C3-WROOM-02`) caso o firmware precise controlá-lo.
2. **Ordem física dos fios do sensor `A02YYUW` em `J2`:** medir fisicamente com multímetro/datasheet a sequência exata dos 4 pinos (`VCC`, `GND`, `TX`, `RX`) no lote comprado antes de finalizar o roteamento de `J2`.

---

## 2. Visão Geral do Produto V0 e Arquitetura Elétrica

### Objetivos do Hardware V0
- Placa compacta e de baixo custo com alimentação externa via **fonte de tomada certificada de 5 a 12 V DC** (12 V para cabo acima de 5 m), com fio até o borne `J4` (mantendo 127/220 V AC fora da área úmida).
- Conectividade **Wi-Fi + BLE** com antena impressa integrada no módulo MCU.
- Gravação e debug, antes de fechar a caixa, pela porta **USB-C nativa** do `ESP32-C3` (`GPIO18` / `GPIO19`), eliminando CI conversor USB-Serial externo.
- Leitura de nível por sensor ultrassônico selado **IP67 (`A02YYUW`)** operando em **3,3 V** (alcance até 4,5 m, zona cega de 3 cm, cone ~60°).

### Justificativa das Escolhas de Componentes (Não Substituir Sem Motivo)
- **`ESP32-C3-WROOM-02-N4` (4 MB Flash, 400 KB SRAM):** escolhido em vez do `ESP32-C2` (SRAM insuficiente para BLE + Wi-Fi + TLS + OTA e sem USB nativa), em vez de `STM32` (sem Wi-Fi integrado) e em vez do `MINI-1` (pads inferiores exigem montagem *Standard* mais cara na JLCPCB).
- **`A02YYUW` (IP67, UART 3,3 V):** escolhido em vez de `HC-SR04` aberto, pois umidade interna (~100%) e condensação na tampa oxidam cápsulas abertas em poucos dias.
- **`TPS62933DRLR` (SOT-583, 3 A):** conversor step-down de 3,8 a 30 V, no lugar do regulador linear a partir da Rev 1.3. Aceita fonte de 5 a 12 V, para cabos longos, e quase não esquenta. *Extended* na JLCPCB.

### Arquitetura em Blocos

| Bloco | Entrada / Origem | Circuito / Componentes | Saída / Destino |
|---|---|---|---|
| **Entrada da fonte** | Fonte de tomada de 5 a 12 V DC, fio sem plugue | `J4` (borne de 2 vias), `F2` (PTC 750 mA), `D3` (`B5819W`, contra inversão), `D4` (`SMAJ15A`, surto) | `VIN_OR` |
| **Entrada USB-C** | PC ou fonte USB, só para gravação | `J1` (`TYPE-C-31-M-12`), `R1`/`R2` (`5,1 kΩ` em CC1/CC2 → GND), `U2` (`USBLC6-2SC6`) | `VBUS` → `F1` → `D2` → `VIN_OR` + `USB_D+`/`USB_D-` → `GPIO19`/`GPIO18` |
| **Proteção e Regulação 3,3 V** | `VIN_OR` (`D2` e `D3`) | `C5`/`C12` (`2× 10 µF 25 V`) + `C1` (`100 nF`), `U3` (`TPS62933`), `L1` (`4,7 µH`), `C6`/`C7`/`C15` (`3× 10 µF 25 V`), `R19`/`R20` | Rail `+3V3` estável para MCU e sensor |
| **Núcleo MCU** | `+3V3` + USB nativa | `U1` (`ESP32-C3-WROOM-02-N4`), circuito de Reset (`EN`), botões `SW1` (Reset) e `SW2` (Boot), pull-ups de strapping | Controle geral, Wi-Fi/BLE, UART1, GPIO3/GPIO6 |
| **Filtro Pi e Sensor** | `+3V3` (`R12`) ou `+5V` (`U6` + `R13`, não montados) + UART1 | Chave `Q1`/`Q2` (`GPIO10`), `FB1` (Ferrite 600 Ω @ 100 MHz) + `C8` (`10 µF`) + `C2` (`100 nF`); `R7`/`R8` (`100 Ω`) + `U4` (`USBLC6-2SC6`) → `J2` | Conector `J2` (JST-PH 4P) para sensor `A02YYUW` |
| **Interface da Tampa** | `GPIO3`, `GPIO6`, `GND` | `R6` (`10 kΩ` pull-up em `GPIO3`), `R18` (`1 kΩ` série), `R9` (`100 Ω` em `GPIO6`), `U5` (`USBLC6-2SC6`) → `J3` | Conector `J3` (JST-PH 4P) para botão externo NA e LED de status |

---

## 3. Contrato de Pinagem (Hardware ↔ Firmware)

Esta tabela é compartilhada com a equipe/documento de software e **não deve ser alterada sem sincronizar o firmware**.

| Pino / GPIO (`ESP32-C3-WROOM-02`) | Função | Circuito Associado e Regra Crítica |
|---|---|---|
| **EN** | Reset | Pull-up `10 kΩ` (`R3`) para `+3V3` + capacitor `1 µF` (`C9`) para `GND` + chave SMD `SW1` (Reset) para `GND`. |
| **GPIO18** | USB D- | Ligado ao `D-` de `J1` (USB-C) passando por `U2` (`USBLC6-2SC6`). Gravação e debug nativos. |
| **GPIO19** | USB D+ | Ligado ao `D+` de `J1` (USB-C) passando por `U2` (`USBLC6-2SC6`). Gravação e debug nativos. |
| **GPIO4** | UART1 RX | Recebe `TX` do sensor `A02YYUW` (via `J2`), com resistor série `100 Ω` (`R7`) e proteção ESD `U4` (`USBLC6-2SC6`). Sem capacitor. |
| **GPIO5** | UART1 TX | Envia sinal para `RX` do sensor `A02YYUW` (via `J2`), com resistor série `100 Ω` (`R8`) e proteção ESD `U4` (`USBLC6-2SC6`). Sem capacitor. |
| **GPIO3** | Botão Externo (Tampa) | **Pino RTC obrigatório** (capaz de acordar o ESP32-C3 do *Deep Sleep*). Pull-up `10 kΩ` (`R6`) para `+3V3` + `R18` (`1 kΩ` em série) + botão NA externo para `GND` via `J3`, com ESD `U5`. |
| **GPIO6** | LED de Status (Tampa) | Aciona LED externo via `J3` com `R9` (`100 Ω`), que serve para LED comum e para LED de painel 3–6 V com resistor interno. ESD `U5`. |
| **GPIO9** | Botão BOOT (Interno) | *Strapping pin*: pull-up `10 kΩ` (`R5`) para `+3V3` + chave SMD `SW2` (Boot) para `GND` (gravação forçada). |
| **GPIO8** | *Strapping pin* | Pull-up `10 kΩ` (`R4`) para `+3V3` para garantir boot estável. **Não ligar cargas ao GND.** |
| **GPIO2** | *Strapping pin* | Manter livre / **não ligar cargas ao GND**. |
| **GPIO10** | Liga/desliga o sensor | Pull-up `10 kΩ` (`R16`). Solto ou alto = sensor ligado; baixo = desligado. Ao desligar, pôr também `GPIO5` em nível baixo. |
| **GPIO20 / GPIO21** | UART0 RX / TX | Pontos de teste `TP6` / `TP5`: console de reserva se a USB falhar. |
| **GPIO7** *(opcional)* | LED interno `D1` | Atribuir aqui se `D1` for controlado por firmware; caso contrário, ligar `D1` como Power LED em `+3V3` via resistor dedicado. |

### Pinagem dos Conectores JST-PH 4P (`B4B-PH-SM4-TB`)
- **`J2` (Sensor `A02YYUW`):** `VCC_SENSOR` (saída do Filtro Pi), `GND`, `SENSOR_TX` (→ `R7` → `GPIO4`), `SENSOR_RX` (← `R8` ← `GPIO5`). *A ordem exata dos pinos 1–4 deve espelhar o chicote físico do lote comprado.*
- **`J3` (Tampa — Sugestão de Padronização):**
  - Pino 1: sem conexão (o `+3V3` não sai da placa)
  - Pino 2: `LED_OUT` (após `R9`, vindo do `GPIO6`)
  - Pino 3: `BTN_IN` (via `R18` ao `GPIO3`, com pull-up `R6` na PCB)
  - Pino 4: `GND` (comum para botão NA e cátodo do LED)

---

## 4. Regras Críticas de Filtragem, Ruído e Energia

1. **Isolamento de Ruído Wi-Fi no Sensor:** alimentar o `VCC` de `J2` exclusivamente pela saída do **Filtro Pi** (`FB1` 600 Ω @ 100 MHz + `10 µF 25 V` + `100 nF 50 V X7R`), evitando que transientes de corrente do rádio (~350 mA) interfiram no estágio analógico interno do `A02YYUW`.
2. **Desacoplamento Local:** posicionar os MLCC `100 nF 50 V X7R` (`C1–C4`) colados aos pinos de alimentação do `ESP32-C3`, da entrada do `U3` e do conector `J2`. Pôr também `10 µF` (`C10`) ao lado do `C3`, junto do `ESP32-C3`.
3. **Mitigação de *DC Bias*:** utilizar `3× 10 µF 25 V` (`C6`, `C7`, `C15`) na saída do conversor `U3` para preservar capacitância efetiva sob 3,3 V e segurar picos de transmissão sem *brownout*.
4. **Layout do conversor (`U3`):** `C1`/`C12` colados à entrada, nó `BUCK_SW` pequeno e realimentação longe do `L1`. O conjunto fica longe da antena e do conector do sensor.
5. **Proteção de Entrada (`F1`, `F2`, `D2`, `D3`, `D4`):** `D3` bloqueia fonte invertida; `D2` e `D3` deixam USB-C e fonte ligados juntos; `D4` grampeia surtos do cabo em cerca de 24 V, abaixo dos 32 V que o `U3` suporta. Cada fusível rearmável PTC de `750 mA` (*hold current*) foi dimensionado com folga térmica para não desarmar falsamente em temperaturas altas de forro/telhado.
6. **Resistores CC1/CC2 da USB-C (`R1`, `R2`):** usar **dois resistores independentes de `5,1 kΩ` 1%** (um em `CC1` para `GND`, outro em `CC2` para `GND` — nunca compartilhar um único resistor entre ambos) para garantir negociação de 5 V em qualquer fonte USB-C PD ou cabo C-para-C.

---

## 5. Lista de Materiais (BOM) e Estimativa de Custos

### 5.1 Componentes da PCB (Montagem SMT — JLCPCB Economic PCBA)

*A lista exata para o pedido é `production/bom_jlcpcb.csv`. Reaproveitamento estratégico para minimizar taxas de Extended Parts: `USBLC6-2SC6` usado em `U2`, `U4` e `U5`; `B4B-PH-SM4-TB` usado em `J2` e `J3`.*

| Ref | Componente | Código LCSC | Categoria JLCPCB | Custo Unit. Est. | Observações |
|---|---|---|---|---|---|
| **U1** | `ESP32-C3-WROOM-02-N4` (4 MB) | `C2934560` | Extended | ~US$ 2,10–2,50 | -40 °C a +85 °C. Avaliar `-H4` (+105 °C, `C2944070`) se disponível em estoque. |
| **U3** | `TPS62933DRLR` (SOT-583) | `C3200405` | Extended | ~US$ 0,24 | Conversor para 3,3 V, 3,8 a 30 V na entrada. |
| **L1** | Indutor `4,7 µH` 4×4×3 mm `FNR4030S4R7MT` | `C167874` | Extended | ~US$ 0,04 | Conversor de 3,3 V. |
| **D4** | TVS `SMAJ15A` (SMA) | `C113958` | Extended | ~US$ 0,02 | Surto no cabo da fonte. |
| **J1** | `TYPE-C-31-M-12` (16P SMD) | `C165948` | Extended | ~US$ 0,35 | Dados USB D+/D- e 5 V, só para gravação. |
| **J4** | Borne `KF350-3.5-2P` (passo 3,5 mm) | `C474892` | Extended | ~US$ 0,06 | Entrada da fonte. Peça de furo: solda cobrada à parte. |
| **U6, C16** | `HT7550-1` (`C16106`) e `10 µF` | — | — | — | **Não montar.** Só para sensor em 5 V, junto com `R13`. |
| **D2, D3** | Schottky `B5819W` (SOD-123) (2×) | `C8598` | *(conferir)* | *(cotar)* | União das entradas e proteção contra inversão. |
| **J2, J3** | `B4B-PH-SM4-TB(LF)(SN)` (2×) | `C160354` | Extended | ~US$ 0,56 (2×) | JST-PH 4P Vertical SMD (alternativa 90°: `C265102`). |
| **U2, U4, U5** | `USBLC6-2SC6` (SOT-23-6) (3×) | `C7519` | Extended | ~US$ 0,48 (3×) | Proteção ESD/TVS de baixa capacitância (~3,5 pF). |
| **F1, F2** | PTC 1206 750 mA / 16 V (2×) | `C56390104` | Extended | ~US$ 0,30 (2×) | *Hold* 750 mA com margem térmica. |
| **FB1** | Ferrite Bead 600 Ω 0603 | `C1002` | **Basic** | ~US$ 0,02 | Filtro Pi de alimentação do sensor. |
| **C1–C4, C13, C14** | MLCC `100 nF` 50 V X7R 0603 | `C14663` | **Basic** | ~US$ 0,05 | Desacoplamento local. |
| **C5–C8, C10, C12, C15** | MLCC `10 µF` 25 V X5R 0805 (7×) | `C15850` | **Basic** | ~US$ 0,32 | Entrada (2×), saída 3,3 V (3×), Filtro Pi e `ESP32-C3`. |
| **C9, C11** | MLCC `1 µF` 50 V X5R 0603 (2×) | `C15849` | **Basic** | ~US$ 0,04 | Delay de Reset (`EN`) e partida suave do sensor. |
| **Q1** | P-MOSFET `AO3401A` (SOT-23) | `C15127` | **Basic** | *(cotar)* | Chave de alimentação do sensor. |
| **Q2** | N-MOSFET `2N7002` (SOT-23) | `C8545` | **Basic** | *(cotar)* | Aciona `Q1` a partir do `GPIO10`. |
| **R1, R2** | Resistor `5,1 kΩ` 1% 0603 | `C23186` | **Basic** | ~US$ 0,02 | Obrigatório nos pinos CC1 e CC2 da USB-C. |
| **R3–R6, R11, R15, R16** | Resistor `10 kΩ` 1% 0603 (7×) | `C25804` | **Basic** | ~US$ 0,07 | Pull-ups (`EN`, `GPIO8`, `GPIO9`, `GPIO3`, `GPIO2`, `GPIO10`) e porta do `Q1`. `R17`, mesma peça, fica sem montar. |
| **R12** | Resistor `0 Ω` 0603 | `C21189` | **Basic** | *(cotar)* | Sensor em 3,3 V. `R13`, mesma peça (5 V), fica sem montar. |
| **R14** | Resistor `100 kΩ` 1% 0603 | `C25803` | **Basic** | *(cotar)* | Porta do `Q1`. |
| **R19, R20** | Resistores `47 kΩ` e `15 kΩ` 1% 0603 | `C25819`, `C22809` | *(conferir)* | *(cotar)* | Definem os 3,3 V do `U3`. |
| **R7–R9** | Resistor `100 Ω` 1% 0603 (3×) | `C22775` | **Basic** | ~US$ 0,03 | Série na UART (`TX`/`RX`) e no LED da tampa. |
| **R10, R18** | Resistor `1 kΩ` 1% 0603 (2×) | `C21190` | **Basic** | ~US$ 0,02 | LED interno e série do botão da tampa. |
| **SW1, SW2** | Chave táctil SMD `TS-1187A` | `C318884` | **Basic** | ~US$ 0,10 | Reset e Boot internos na PCB. |
| **D1** | LED SMD 0603 vermelho | `C2286` | **Basic** | ~US$ 0,02 | LED interno de debug/energia (validar estoque no dia do pedido). |

> **Ação obrigatória no fechamento do pedido:** validar estoque atual e classificação (*Basic* vs. *Extended*) no catálogo da JLCPCB antes da compra.

### 5.2 Componentes Mecânicos e Externos (Brasil / Importação)

| Item | Custo Médio (Varejo BR) | Notas de Engenharia e Otimização |
|---|---|---|
| **Sensor Ultrassônico IP67 `A02YYUW`** | R$ 115 (import.) a R$ 227 (BR) | Principal item de custo; compra em lote reduz drasticamente o valor unitário. Opera de **-15 a 60 °C**. |
| **Caixa impressa em 3D (ASA ou PETG)** | *(cotar)* | Substitui a caixa ABS IP65 de R$ 10 a R$ 25. Medidas em `medidas_para_caixa.md`. Tampa transparente permite usar LED SMD e eliminar o LED de painel externo. |
| **Prensa-Cabos PG7 (par)** | R$ 5 a R$ 15 | Aceita cabo de 3 a 6,5 mm e **não passa conector montado**. Um para o sensor e um para a fonte, com o plugue cortado. |
| **Botão Push-Button 12 mm IP65 (`PBS-33B`)** | R$ 4 a R$ 5 | Botão NA montado na tampa para BLE e *Deep Sleep*. |
| **LED de Painel 6 mm IP67 (3–6 V)** | R$ 10 a R$ 16 | Opcional caso a caixa possua tampa transparente. |
| **Fonte de tomada de 5 a 12 V DC, 1 A ou mais, com cabo** | *(cotar)* | Cortar o plugue P4 e ligar os fios no `J4`. |
| **Verniz Conformacional (Silicone/Acrílico)** | R$ 43 a R$ 80 / frasco | Rende dezenas de placas (< R$ 2/placa). |

### 5.3 Resumo de Custo Estimado
- **Lote Piloto (5 placas JLCPCB Economic PCBA + peças varejo BR + frete/impostos):** ~R$ 260 a R$ 390 / unidade.
- **Lote Inicial de Produção (50+ unidades com importação em lote do sensor):** ~R$ 130 a R$ 175 / unidade.

---

## 6. Diretrizes de Layout no KiCad e DFM (JLCPCB)

1. **Ferramental:** utilizar o KiCad com o plugin **`Bouni/kicad-jlcpcb-tools`** para vincular os códigos `LCSC` aos símbolos/footprints e gerar automaticamente `Gerber + BOM + CPL` com correção de rotações.
2. **Camadas e Acabamento:** PCB de 2 camadas (Top + Bottom), montagem SMD apenas no **Top Layer** e acabamento **HASL Lead-Free** na V0 (manter elegibilidade *Economic PCBA*). Para lotes comerciais maiores, avaliar acabamento **ENIG**.
3. **Posicionamento Crítico:**
   - `U1` (`ESP32-C3-WROOM-02`) na borda da placa com a antena projetada para fora do plano de cobre (*keep-out zone* total em Top e Bottom).
   - `U2` (`USBLC6`) imediatamente adjacente a `J1` (USB-C), com trilhas `D+`/`D-` curtas, paralelas e com comprimento pareado.
   - `U4` (`USBLC6`) e `R7`/`R8` próximos a `J2`.
   - `C1–C4` colados aos respectivos pinos de alimentação.
   - Furos de fixação compatíveis com a caixa hermética ABS escolhida (com folga de cobre ao redor dos parafusos).
4. **Serigrafia (Silkscreen):** rotular claramente `J1 USB`, `J4 FONTE` (com `+ 5-12V` e `GND`), `J2 (A02YYUW: VCC/GND/TX/RX)`, `J3 (TAMPA: NC/LED/BTN/GND)`, `SW1 (RST)`, `SW2 (BOOT)` e identificação da revisão (`Monitor-Nivel-V0 Rev1.3`).
5. **Revisão 3D Obrigatória:** antes do pagamento na JLCPCB, inspecionar o **3D Placement Preview** verificando rigorosamente a orientação/pino 1 de `J1` (USB-C), `J2`/`J3` (JST-PH), `J4` (borne), `D2` a `D4`, `U2`/`U4`/`U5` (`USBLC6-2SC6`), `U3` e `U1`.

---

## 7. Proteção Ambiental, Encapsulamento e Instalação Mecânica

- **Verniz Conformacional:** aplicar sobre a PCB montada **somente após concluir os testes de bancada** (mascarando conectores `J1`, `J2`, `J3`, `J4` e botões `SW1`, `SW2`).
- **Proibido *potting* (resina epóxi) sobre a antena:** dessintoniza o Wi-Fi e impede manutenção.
- **Caixa:** impressa em 3D (ASA ou PETG, com junta de vedação e teste com água), instalada **fora** do reservatório. Nunca usar caixa metálica (atenua o sinal Wi-Fi).
- **Entrada de Cabos:** instalar os prensa-cabos **PG7 voltados para baixo** com curva de gotejamento (*drip loop*) nos cabos de energia e sensor.
- **Condensação e Corrosão:** avaliar inclusão de **válvula equalizadora de pressão IP68** na caixa hermética (reduz condensação por variação térmica dia/noite) e usar ferragens de fixação em **aço inox 304/316**.
- **Limite de calor do sensor:** o `A02YYUW` opera até **60 °C**, menos que o resto da placa. É a peça mais sensível ao calor do telhado: evitar sol direto na tampa e registrar a temperatura no teste em campo.
- **Montagem do Sensor `A02YYUW` na Tampa:**
  - Posicionar centralizado na tampa e **perpendicular à lâmina d'água** (evita reflexões falsas do cone de ~60° nas paredes ou na boia).
  - Manter afastado do cano de entrada de água (evita interferência por espuma e turbulência).
  - Garantir folga mínima de **5 a 10 cm** acima do nível máximo da água (respeitando a zona cega de 3 cm do sensor).

---

## 8. Entregáveis Esperados e Checklist de Validação (V&V de Hardware)

### Estrutura de Arquivos Esperada em `/hardware`
```text
/hardware
├── kicad/                 # Projeto KiCad (.kicad_pro, .kicad_sch, .kicad_pcb)
├── docs/                  # Esquemático em PDF, mapa de pinos, guia de montagem mecânica
└── production/            # Gerbers (.zip), BOM (.csv), CPL (.csv) gerados para JLCPCB
```

### Checklist de Revisão (Antes da Fabricação)
- [ ] ERC no esquemático sem erros críticos; verificação de pull-ups em `EN`, `GPIO8`, `GPIO9` e `GPIO3`.
- [ ] DRC no layout sem violações (folgas mínimas da JLCPCB atendidas).
- [ ] Conferência dos resistores independentes de `5,1 kΩ` em `CC1` e `CC2` da USB-C.
- [ ] Conferência de ausência de capacitores nas linhas UART (`GPIO4`/`GPIO5`).
- [ ] Conferência do *keep-out* de cobre em todas as camadas sob a antena do `ESP32-C3-WROOM-02`.
- [ ] Conferência física da pinagem do chicote do `A02YYUW` contra `J2`.
- [ ] Conferência visual no *3D Placement Preview* da JLCPCB.

### Checklist de Validação Pós-Montagem (Bancada e Campo)
- [ ] **Bancada Elétrica:** medir `+3V3` sob picos de transmissão Wi-Fi (confirmar ausência de *brownout* ou queda excessiva de tensão).
- [ ] **Entrada da Fonte:** medir `TP1` e `TP2` com 5 V e com 12 V, e com os fios invertidos (fonte com limite de corrente). Invertido, os dois devem ficar em 0 V.
- [ ] **Gravação Nativa:** validar reconhecimento da porta USB Serial/JTAG do `ESP32-C3` diretamente pela `J1` (USB-C) e acionamento dos botões `SW1` (Reset) e `SW2` (Boot).
- [ ] **Integridade do Sensor:** validar alimentação filtrada em `J2` e leitura UART limpa (sem erros de *checksum* durante transmissão Wi-Fi).
- [ ] **Interface da Tampa:** validar acionamento do botão `GPIO3` (incluindo wake-up de *Deep Sleep*) e acionamento do LED `GPIO6`.
- [ ] **Teste em Campo (Caixa Real):** validar vedação da caixa hermética, comportamento sob ciclos de calor/frio (condensação) e estabilidade mecânica da fixação do sensor durante o enchimento.
