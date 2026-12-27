# Hardware — Monitor de Nível de Água V0 (placa Rev 1.2)

```text
hardware/
├── kicad/
│   ├── monitor_nivel_v0.kicad_pro / .kicad_sch   # projeto e esquemático
│   ├── monitor_nivel_v0.kicad_pcb                # layout da PCB (2 camadas)
│   ├── monitor_nivel_v0.kicad_dru                # regras extras de DRC (JLCPCB)
│   ├── MonitorNivel.kicad_sym                    # símbolo local ESP32-C3-WROOM-02
│   ├── MonitorNivel.pretty/                      # footprint local ESP32-C3-WROOM-02
│   ├── sym-lib-table / fp-lib-table              # registram as bibliotecas locais
│   └── tools/
│       ├── gen_schematic.py                      # gera o esquemático (fonte da verdade)
│       ├── check_netlist.py                      # confere netlist e regras de projeto
│       ├── expected_nets.json                    # mapa de redes esperado (gerado)
│       ├── gen_pcb.py                            # gera a PCB (posição, zonas, rotas)
│       ├── monitor_nivel_v0.ses                  # roteamento salvo do Freerouting
│       ├── check_pcb.py                          # confere PCB × esquemático + DRC
│       └── gen_production.py                     # gera Gerbers, BOM e CPL da JLCPCB
├── docs/
│   ├── monitor_nivel_v0_esquematico.pdf          # esquemático em PDF
│   ├── monitor_nivel_v0_pcb_top/bottom.png       # prévia do layout
│   ├── medidas_para_caixa.md                     # medidas para a caixa impressa em 3D
│   └── monitor_nivel_v0_placa.step               # placa e peças altas em 3D
└── production/
    ├── gerbers_jlcpcb.zip                       # Gerbers e furação
    ├── bom_jlcpcb.csv                            # lista de peças para a JLCPCB
    └── cpl_jlcpcb.csv                            # posições para a montagem
```

## Como abrir

Abra `kicad/monitor_nivel_v0.kicad_pro` no KiCad (testado com 7.0; o KiCad 8/9/10
converte o arquivo para o formato novo ao salvar). O símbolo do
`ESP32-C3-WROOM-02` está embutido no esquemático e também em
`MonitorNivel.kicad_sym`. Os footprints são da biblioteca padrão do KiCad,
exceto o do U1, que fica em `MonitorNivel.pretty` (veja a decisão 7).

Cada símbolo tem o campo **`LCSC`**, que o plugin `Bouni/kicad-jlcpcb-tools`
lê diretamente.

## Fluxo de geração (opcional)

O esquemático foi gerado por script para garantir que cada pino esteja ligado
exatamente como no contrato de pinagem. Enquanto o projeto não for editado à
mão, dá para alterar `COMPONENTS` em `gen_schematic.py` e regenerar:

```bash
python3 hardware/kicad/tools/gen_schematic.py
```

```bash
kicad-cli sch export netlist -o /tmp/net.net hardware/kicad/monitor_nivel_v0.kicad_sch
```

```bash
python3 hardware/kicad/tools/check_netlist.py /tmp/net.net
```

> Regenerar **sobrescreve** edições manuais no `.kicad_sch`. A partir do
> momento em que você começar a mexer no KiCad, abandone o script (ou faça as
> mudanças nos dois lugares).

O verificador confere as 36 redes e as regras do projeto: nenhum capacitor nas
linhas UART, CC1/CC2 com resistores independentes de 5,1 k, pull-ups em
`EN`/`GPIO8`/`GPIO9`/`GPIO3`/`GPIO2`, 10 µF junto do U1, `+3V3` fora dos cabos,
USB-C e fonte passando por D2/D3 e U6 e só uma opção de alimentação do sensor montada.

O `kicad-cli` 7 não tem ERC. Com o KiCad 8 ou mais novo:

```bash
kicad-cli sch erc --severity-all -o /tmp/erc.rpt hardware/kicad/monitor_nivel_v0.kicad_sch
```

Na Rev 1.2 o ERC do KiCad 9.0.8 deu 0 erros. Os 81 avisos são todos
`lib_symbol_mismatch`: os símbolos vêm da biblioteca do KiCad 7.

## Mapa de redes (resumo)

| Rede | Ligações |
|---|---|
| `VBUS` | J1 VBUS → F1 (PTC) |
| `USB_5V` | F1 → U2.VBUS, D2 |
| `VIN_EXT` | J4.1 (positivo da fonte) → F2 (PTC); J4.2 é GND |
| `VIN_F` | F2 → D3 |
| `VIN_OR` | D2 e D3 → C12, U6 (entrada), R20 |
| `EFUSE_EN` / `EFUSE_ILIM` | R20 300 k (liga o U6) / R19 100 k (limite de cerca de 1 A) |
| `+5V` | U6 (saída) → C5, U3.VI, R13 (não montado), TP1 |
| `+3V3` | U3.VO, C1, C6, C7, U1.3V3, C3, C10, pull-ups, R12, U5.VBUS, TP2 |
| `SENS_SRC` | R12 (de `+3V3`) ou R13 (de `+5V`) → Q1, R14, C11 |
| `SENS_SW` | Q1 → FB1 |
| `VSENS` | FB1 → C8, C2, C4, U4.VBUS, J2.1 |
| `SENS_EN` (GPIO10) | R16 10 k pull-up, Q2 |
| `USB_DP` / `USB_DN` | J1 D+/D- ↔ U2 ↔ GPIO19 / GPIO18 |
| `CC1` / `CC2` | J1 → R1 / R2 (5,1 k) → GND |
| `UART1_RX` (GPIO4) | R7 100 Ω ↔ `SENS_TX` (J2.4, U4); R17 para o GND (não montado) |
| `UART1_TX` (GPIO5) | R8 100 Ω ↔ `SENS_RX` (J2.3, U4) |
| `EN` | R3 10 k, C9 1 µF, SW1, TP4 |
| `U0TXD` / `U0RXD` | GPIO21 / GPIO20 → TP5 / TP6 (console de reserva) |
| `BOOT` (GPIO9) | R5 10 k, SW2 |
| `GPIO8_STRAP` / `GPIO2_STRAP` | R4 / R11 10 k pull-up |
| `BTN_TAMPA` (GPIO3) | R6 10 k pull-up, R18 1 k → `BTN_IN` (J3.3, U5) |
| `LED_STATUS` (GPIO6) | R9 100 Ω → `LED_OUT` (J3.2, U5) |
| `LED_DBG` (GPIO7) | R10 1 k → D1 → GND |

Sem conexão (NC): IO0, IO1, J3.1 e SBU1/SBU2. Os pads
de fixação (MP) de J2/J3 vão ao GND.

## O que mudou na Rev 1.2

A placa passa a ser alimentada por uma fonte de 5 V com fio, no borne J4. O USB-C
serve só para gravar o firmware antes de fechar a caixa.

| Mudança | Motivo |
|---|---|
| J4, borne de 2 vias (`+5V` e `GND`) | Recebe os fios da fonte, com o plugue P4 cortado |
| F2, PTC de 750 mA | Curto na placa ou no cabo |
| D3, B5819W | Fios invertidos: não passa corrente e a placa não liga |
| D2, B5819W | USB-C e fonte podem ficar ligados juntos, sem um alimentar o outro |
| U6, TPS25200 | Corta a saída com entrada acima de cerca de 7,6 V e segura em 5,55 V no máximo. Suporta até 20 V: com uma fonte de 9 ou 12 V a placa só não liga |

### Ligar a fonte

1. Conferir na etiqueta da fonte: **5 V DC**, 1 A ou mais. Não usar fonte acima de
   20 V nem fonte AC.
2. Cortar o plugue, passar o cabo pelo prensa-cabo e desencapar cerca de 6 mm.
3. Com o multímetro, achar o positivo. No plugue P4 costuma ser o pino central,
   mas isso varia.
4. Positivo em `+5V` e negativo em `GND`. Medir 4,2 a 5,2 V entre TP1 e TP3.

## O que mudou na Rev 1.1

| Mudança | Motivo |
|---|---|
| U3: `AMS1117-3.3` → `TLV1117LV33DCYR` (`C15578`) | Queda máxima de 0,7 V a 1 A e estável com cerâmico. Mesma pinagem. **Entrada de no máximo 5,5 V** |
| C10, 10 µF, ao lado do C3 | Reserva local para os picos de Wi-Fi |
| R12/R13, 0 Ω | Escolhem o sensor em 3,3 V (R12, padrão) ou 5 V (R13, não montado) |
| Q1, Q2, R14, R15, R16, C11 | O GPIO10 desliga e religa o sensor se ele travar |
| R17 (não montado) | Divisor, caso o TX do sensor seja de 5 V |
| J3.1 aberto, R18, U5 | O `+3V3` não vai mais para o cabo; botão e LED com resistor em série e ESD |
| R9: 1 k → 100 Ω | Serve para LED comum e para LED de painel com resistor interno |
| TP1 a TP6 | 5 V, 3,3 V, GND, EN, TX0 e RX0 |
| Tab do U3 em cobre sólido, 20 vias e ilha de `+3V3` no Bottom | Dissipação |

### Alimentação do sensor

O `A02YYUW` trabalha de 3,3 a 5 V, então em 3,3 V está no limite mínimo. Para
passar a 5 V (na Rev 1.2, cerca de 4,6 V depois do PTC e do diodo):

1. Meça o TX do sensor alimentado em 5 V, fora da placa. O ESP32-C3 não aceita
   5 V no pino.
2. Retire R12 e monte R13. **Nunca os dois juntos**: isso liga o 5 V ao `+3V3`.
3. Se o TX for de 5 V, monte também R17 (10 k) e troque R7 por 5,1 k. O GPIO4
   recebe cerca de 3,3 V.

### Desligar o sensor (GPIO10)

O sensor fica **ligado** com o GPIO10 solto ou em nível alto, então o firmware
atual funciona sem mudança. Para religar um sensor travado: ponha o GPIO5 (TX)
em nível baixo, o GPIO10 em nível baixo por pelo menos 1 s e volte os dois. Sem
baixar o GPIO5, o sensor continua recebendo energia pelo pino RX.

## Decisões tomadas neste esquemático (revisar)

1. **D1 no GPIO7** (ativo alto, via R10 1 k): fica controlável por firmware e não
   consome corrente o tempo todo. Se preferir LED de power, ligue R10 em `+3V3`.
2. **R11 10 k de pull-up no GPIO2** (não estava na BOM). O GPIO2 é strapping e a
   Espressif recomenda nível alto no boot. Usa o mesmo código Basic do R3–R6
   (`C25804`), então não gera taxa extra.
3. **U2 (USBLC6) referenciado no `USB_5V`, depois do F1**: um surto prolongado
   passa pelo PTC antes de chegar ao diodo de clamp.
4. **J2, ordem dos pinos**: segui o chicote padrão DFRobot (1 VCC vermelho,
   2 GND preto, 3 RX amarelo, 4 TX branco). O sensor ainda não foi comprado,
   então essa é a ordem de referência do projeto. Ao receber o sensor, confira
   as cores e o datasheet do fornecedor. Se vier diferente, dá para reordenar
   os terminais crimpados dentro do housing JST-PH (sem solda e sem mudar a
   PCB) ou trocar os números de pino de `J2` no script antes do layout.
5. **Shield do USB-C direto no GND.**
6. **J2/J3** usam o símbolo `Conn_01x04_MountingPin` para casar com os pads
   MP do footprint `B4B-PH-SM4-TB`. Os MP ficam no **GND**: os dois pads têm o
   mesmo número, então como NC o KiCad pedia uma trilha entre eles; no GND eles
   ancoram no plano e ajudam na fixação mecânica e no ESD.
7. **U1 usa o footprint local `MonitorNivel:ESP32-C3-WROOM-02`**: é o do KiCad
   com as vias do EPAD trocadas de 15× 0,2 mm por 9× 0,3 mm (furo mínimo da
   JLCPCB em 2 camadas). Pads e keep-out da antena são os mesmos.

## PCB

![Top](docs/monitor_nivel_v0_pcb_top.png)

| Item | Valor |
|---|---|
| Placa | 66 × 50 mm, cantos R2, 2 camadas, 1,6 mm, HASL sem chumbo |
| Montagem | todos os componentes no **Top** (Economic PCBA, um estêncil). O J4 é de furo e tem solda à parte |
| Fixação | 4 furos M3 (3,2 mm, NPTH) a 3,5 mm das bordas; a caixa impressa em 3D segue a placa |
| Regras | trilha mín. 0,15 mm, folga mín. 0,15 mm, via 0,6/0,3 mm, furo mín. 0,3 mm, cobre a 0,4 mm da borda |

Classes de rede (ficam no `.kicad_pro`):

| Classe | Redes | Trilha | Folga |
|---|---|---|---|
| Default | sinais | 0,25 mm | 0,2 mm |
| Power | `VBUS`, `USB_5V`, `VIN_EXT`, `VIN_F`, `VIN_OR`, `+5V`, `+3V3`, `VSENS`, `SENS_SRC`, `SENS_SW` | 0,5 mm | 0,2 mm |
| GND | `GND` | 0,4 mm | 0,2 mm |
| USB | `USB_DP`, `USB_DN` | 0,2 mm | 0,15 mm |

O USB usa 0,2 mm para passar entre os pads de 0,5 mm do USB-C. Em USB
Full-Speed (12 Mbit/s) a impedância e o casamento de comprimento não são
críticos; o par é curto, paralelo e fica no Top, exceto o cruzamento de 4,6 mm
do D- atrás do USB-C.

### Posicionamento

- **U1** na borda superior, com o topo do módulo a 0,3 mm da borda. A área da
  antena tem keep-out de cobre em F.Cu e B.Cu duas vezes: a zona que já vem no
  footprint e a área `ANTENA_KEEPOUT` da placa (cerca de 5 mm além de cada lado do módulo).
- **Sob o corpo do U1** (área `U1_SEM_TRILHAS`): nenhuma trilha ou via nas duas
  camadas, só o plano de GND. O EPAD vai ao GND do Bottom pelas 9 vias.
- **J1 (USB-C)** na borda inferior, 0,5 mm para fora da placa para o plugue
  encaixar até o fim. **U2** fica logo acima. Sob a carcaça metálica do J1
  (área `J1_SEM_TRILHAS`, Top) não passam trilhas nem vias: a carcaça é GND e
  encosta na máscara.
- **J2 (sensor)** na borda esquerda, com **U4**, **R7/R8** e os capacitores do
  filtro Pi (**C2/C4/C8**, **FB1**) colados nele. **J3 (tampa)** na borda direita.
- **J4 (fonte)** na borda inferior, à direita do J1, com os fios saindo para baixo.
  **F2** e **D3** ficam logo acima; **F1** e **D2**, à esquerda do J1. As duas
  entradas se juntam no **U6**.
- **C5 → U3** na parte de baixo. O tab do **U3** (`+3V3`) liga em cobre
  sólido a uma área de 11 × 12 mm no Top (`U3_DISSIPACAO`) e, por 20 vias, a uma
  ilha de 8,6 × 12 mm no Bottom (`U3_DISSIPACAO_B`). O GND de **C1/C6/C7** fica
  fora dessa área, direto no plano.
- **Chave do sensor** (**R12/R13**, **Q1**, **Q2**) à direita do **FB1**.
- **U5**, **R9** e **R18** colados no **J3**. **TP3/TP5/TP6** (GND, TX0, RX0)
  juntos na borda direita, para ligar um conversor USB-serial.
- **C3** e **C10** colados ao pino 3V3 do U1; **R3/C9** e **SW1** no `EN`; **R4/R5** e
  **SW2** nos strappings; **R6/R11** à direita do módulo, junto do `GPIO3`/`GPIO2`.

### Roteamento

- **Par USB pré-roteado à mão** (`preroute_usb` em `gen_pcb.py`, trilhas
  travadas): J1 → U2 em flow-through (pinos 1↔6 e 3↔4) → U1 pelos pinos 13/14,
  subindo pela direita do módulo com D+ por fora. No USB-C, A7 (D-) desce por
  uma via atrás dos pads e volta ao Top entre as trilhas. O GND e o VBUS do U2
  ficam presos entre D+ e D- e saem por vias.
- **Alimentação pré-roteada** (`preroute_efuse` e `preroute_3v3`): ligações do U6,
  tronco do `+3V3` do U3 até o U1 e a ida até o J3. O `preroute_vsens` liga o U4.
- **Restante pelo Freerouting 1.9**, com o GND do Bottom passado como plano.
  O Bottom ficou quase inteiro de GND: cerca de 135 mm de trilha, metade em
  `+3V3` e `LED_STATUS`, o resto em trechos curtos.
- **J3 → U5 pré-roteado** (`preroute_tampa`), para o surto do cabo passar pelo
  USBLC6 antes dos resistores.
- **Costura de GND**: 76 vias em grade de 4 mm (`add_gnd_stitching`), postas
  depois do roteamento, unem os planos do Top e do Bottom.
- **GND** em zona nas duas camadas, com alívio térmico (a blindagem do J1 liga
  direto). Ilhas sem conexão são removidas.

### Como gerar e conferir

```bash
/usr/bin/python3 hardware/kicad/tools/gen_pcb.py --ses hardware/kicad/tools/monitor_nivel_v0.ses
```

```bash
/usr/bin/python3 hardware/kicad/tools/check_pcb.py
```

```bash
/usr/bin/python3 hardware/kicad/tools/gen_production.py
```

O primeiro comando refaz a placa a partir da netlist do esquemático e reaplica
o roteamento salvo. O último gera Gerbers,
furação, BOM e CPL em `production/`. Para rotear do zero (depois de mudar o posicionamento),
baixe o [Freerouting 1.9.0](https://github.com/freerouting/freerouting/releases/tag/v1.9.0)
(precisa de Java 17+; sem tela, o script usa `xvfb-run`) e rode:

```bash
FREEROUTING_JAR=~/freerouting-1.9.0.jar /usr/bin/python3 hardware/kicad/tools/gen_pcb.py --route
```

O `check_pcb.py` confere se cada pad está na rede que o esquemático manda, se
footprint, valor e LCSC batem, se tudo está no Top, se não há cobre na área da
antena e se o DRC está limpo, sem conexões faltando. O único aviso aceito é o
`lib_footprint_mismatch` do J1: a serigrafia que passa da borda foi cortada e a
blindagem liga direto ao GND, de propósito.

Use `/usr/bin/python3`: o módulo `pcbnew` vem com o pacote do KiCad e não
existe em outros Pythons. Fora da GUI, o script define `KICAD7_FOOTPRINT_DIR`
(padrão `/usr/share/kicad/footprints`).

> Como no esquemático, **regenerar sobrescreve as edições manuais** no
> `.kicad_pcb`. Quando começar a mexer na PCB pelo KiCad, abandone o script.
> Mudanças no esquemático entram pelo **Atualizar PCB a partir do esquemático
> (F8)**, que já casa os footprints pelos UUIDs dos símbolos.

### Pendências (antes de pedir as placas)

- [ ] **Ordem dos pinos do J2**: confirmar no chicote do `A02YYUW` comprado
      (hoje segue o padrão DFRobot). Se mudar, só o roteamento do J2 é afetado.
- [x] **Furos de fixação e tamanho da placa**: mantidos. A caixa será impressa em 3D
      em volta da placa ([medidas](docs/medidas_para_caixa.md)).
- [ ] **Revisão manual das rotas automáticas**: o Freerouting deixou alguns
      desvios que podem ser limpos à mão (por exemplo, o `UART1_RX` em volta do `SW2`).
- [ ] **Prensa-cabos**: um cabo com conector não passa no PG7 (3 a 6,5 mm). No
      sensor, dá para soltar os terminais do housing JST-PH, passar os fios e
      encaixar de novo. O cabo da fonte passa em um PG7 comum, sem o plugue.
- [ ] **Fonte**: confirmar que a escolhida é de 5 V DC, 1 A ou mais.
- [ ] **Borne J4**: o footprint é o do Phoenix PT 1,5/2-3,5-H (passo de 3,5 mm,
      furo de 1,2 mm). Conferir com o desenho do `C474892` e no *3D Placement
      Preview* o tamanho do pino e o lado da entrada dos fios, que é a borda da placa.
- [ ] **Antena**: há placa sob a antena, e a Espressif prefere a antena para
      fora. Aceito no protótipo; medir o sinal Wi-Fi dentro da caixa.
- [x] **Gerbers e furação**: `production/gerbers_jlcpcb.zip`. Gerar de novo se a PCB mudar.
- [ ] **Rotação no CPL**: `cpl_jlcpcb.csv` usa os ângulos do KiCad. Conferir o
      pino 1 de J1 a J4, U1 a U6, Q1, Q2 e D1 a D3 no *3D Placement Preview*.

## Opções do pedido na JLCPCB

2 camadas, 66 × 50 mm, FR-4 de 1,6 mm, cobre de 1 oz, HASL sem chumbo, furo
mínimo de 0,3 mm. Montagem *Economic* só no Top, com `bom_jlcpcb.csv` e
`cpl_jlcpcb.csv`. O J4 é a única peça de furo: a JLCPCB cobra a solda à parte
(cerca de US$ 3,50 por pedido em 2026-12-27) e pode levar um dia a mais. **R13 e R17 ficam sem montar**: não estão na BOM.

## Pontos para conferir antes do pedido

- **Códigos LCSC**: conferidos em 2026-12-26 na LCSC/JLCPCB os de U3, F1, J2/J3,
  FB1, C9/C11, D1, Q1 e Q2. `C56390104` (F1) existe: JDTfuse 1206L075/16J, 750 mA/16 V.
  Estoque e classe *Basic*/*Extended* mudam: confira no dia do pedido.
- **`+3V3` na bancada**: medir a ondulação durante a transmissão Wi-Fi.
- **Códigos novos na Rev 1.2**: `C474892` (J4), `C128401` (U6), `C8598` (D2/D3) e
  `C23024` (R20). J4 e U6 são *Extended*; confira a classe de D2/D3 e R20.
- **Teste da entrada na bancada**, antes de ligar o sensor: fonte de 5 V, fios
  invertidos e 12 V com limite de corrente. Nos dois últimos, TP1 deve ficar em 0 V.
