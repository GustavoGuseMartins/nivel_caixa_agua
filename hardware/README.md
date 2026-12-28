# Hardware — Monitor de Nível de Água V0 (placa Rev 1.5)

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
│   ├── monitor_nivel_v0_montagem.png             # posição e referência de cada peça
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

O verificador confere as 34 redes e as regras do projeto: nenhum capacitor nas
linhas UART, CC1/CC2 com resistores independentes de 5,1 k, pull-ups em
`EN`/`GPIO8`/`GPIO9`/`GPIO3`/`GPIO2`, 10 µF junto do U1, `+3V3` fora dos cabos,
USB-C e fonte passando por D2/D3 e sensor alimentado pelo R12.

O `kicad-cli` 7 não tem ERC. Com o KiCad 8 ou mais novo:

```bash
kicad-cli sch erc --severity-all -o /tmp/erc.rpt hardware/kicad/monitor_nivel_v0.kicad_sch
```

Na Rev 1.5 o ERC do KiCad 9.0.8 deu 0 erros. Os 73 avisos são todos
`lib_symbol_mismatch`: os símbolos vêm da biblioteca do KiCad 7.

## Mapa de redes (resumo)

| Rede | Ligações |
|---|---|
| `VBUS` | J1 VBUS → F1 (PTC) |
| `USB_5V` | F1 → U2.VBUS, D2 |
| `VIN_EXT` | J4.1 (positivo da fonte) → F2 (PTC); J4.2 é GND |
| `VIN_F` | F2 → D3 |
| `VIN_OR` | D2 e D3 → D4 (TVS), C5, C12, C1, U3.VIN, TP1 |
| `BUCK_SW` / `BUCK_BST` | U3 → L1, C13 |
| `BUCK_FB` / `BUCK_SS` | R19 47 k e R20 15 k (definem 3,3 V) / C14 (partida suave) |
| `+3V3` | L1, C6, C7, C15, R19, U1.3V3, C3, C10, pull-ups, R12, TP2 |
| `SENS_SRC` | R12 (de `+3V3`) → Q1, R14, C11 |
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
| `BTN_TAMPA` (GPIO3) | R6 10 k pull-up, SW3 para o GND |
| `LED_STATUS` (GPIO6) | R9 100 Ω → D1 → GND |

Sem conexão (NC): IO0, IO1, GPIO7 e SBU1/SBU2. Os pads
de fixação (MP) do J2 vão ao GND.

## O que mudou na Rev 1.5

A placa continua com 38 × 46,5 mm e os mesmos furos. O botão e o LED passaram para
ela, para a caixa ficar menor e sem cabo na tampa.

| Mudança | Consequência |
|---|---|
| SW3 no lugar do J3, ligado ao GPIO3 | A tampa aperta direto no botão da placa. É a mesma peça do RST e do BOOT |
| D1 passa do GPIO7 para o GPIO6, com o R9 | O LED da placa vira o LED de status, visto por um tubo de luz. O firmware não muda |
| J2 com entrada lateral (`S4B-PH-SM4-TB`) | O cabo do sensor sai pela esquerda. Na placa, o pino 1 agora fica em cima |
| J3, U5, R10 e R18 saem | Sem cabo até a tampa, não precisam existir. O GPIO7 fica livre |

As posições foram conferidas com os modelos da caixa de impressão v10 ([`mechanical/`](../mechanical/README.md)), sem colisão.

## O que mudou na Rev 1.4

A placa foi de 66 × 50 mm para **38 × 46,5 mm**, 46% menos área, ainda com 2 camadas
e tudo de um lado só. O circuito montado é o mesmo da Rev 1.3.

| Mudança | Consequência |
|---|---|
| Peças reposicionadas e rotas refeitas | Rotas do zero; nada foi testado em bancada |
| 4 furos M3 → 2 furos de 2,7 mm junto da antena e 1 furo M2.5 embaixo | H1 e H2 recebem **só pinos de plástico**; metal ali atrapalha o Wi-Fi. No H3 pode ir parafuso |
| R13, U6 e C16 saem | Não há mais lugar na placa para o conversor de 5 V do sensor |
| Trilhas de `+3V3` e do sensor: 0,5 → 0,35 mm; sinais: 0,25 → 0,2 mm | Cabem no espaço menor, ainda com folga para a corrente |
| Referências das peças saem da serigrafia | Não cabem. Use o [desenho de montagem](docs/monitor_nivel_v0_montagem.png) |
| Pinagem de J2, J3 e J4 na face de baixo | Texto legível, sem disputar espaço com as peças |

O limite agora são as peças: o USB-C, o borne e o conversor lado a lado ocupam a
largura, e o ESP32, um conector JST e o conversor empilhados ocupam a altura.

## O que mudou na Rev 1.3

A fonte pode ser de **5 a 12 V DC**, porque a distância até a tomada varia. Cabo
curto usa 5 V; cabo longo usa 12 V, que perde muito menos no fio.

| Mudança | Motivo |
|---|---|
| U3: `TLV1117LV33` → `TPS62933DRLR` com L1 | Conversor step-down de 3,8 a 30 V. Quase não esquenta em 12 V |
| U6 (TPS25200) sai | Não é mais preciso cortar 9 ou 12 V |
| D4, `SMAJ15A` | Surto no cabo longo: grampeia em cerca de 24 V |
| C13 a C15, R19, R20 | Peças do conversor |
| U6 (`HT7550-1`) e C16, não montados | Opção de sensor em 5 V, retirada na Rev 1.4 |
| TP1 | Agora mede a entrada (`VIN`), não 5 V |

### Distância do cabo da fonte

Distância entre a fonte e a placa (o cálculo já conta a ida e a volta):

| Fio | Fonte de 5 V | Fonte de 9 V | Fonte de 12 V |
|---|---|---|---|
| 24 AWG (0,20 mm²) | 5 m | 60 m | 110 m |
| 22 AWG (0,33 mm²) | 8 m | 95 m | 180 m |
| 20 AWG (0,5 mm²) | 13 m | 150 m | mais de 200 m |
| 18 AWG (0,8 mm²) | 20 m | mais de 200 m | mais de 200 m |

É uma estimativa, não uma medição: pico de 370 mA em 3,3 V, conversor a 88%, fonte
5% abaixo do nominal, cobre a 50 °C e pelo menos 4,4 V no borne (5 V na fonte de
9 V e 6 V na de 12 V). O cobre fino com alma de alumínio (CCA) perde mais.
**Acima de 5 m, usar 12 V.**

### Ligar a fonte

1. Conferir na etiqueta: **5 a 12 V DC**, 1 A ou mais. Não usar fonte AC.
   As fontes de "12 V" vendidas como 12,8 V também servem, como a Intelbras EF 1201L
   (no máximo 13,44 V pelo manual). O limite é **14 V medidos no plugue**: o D4 é
   para até 15 V e o F2, para até 16 V.
2. Na caixa v10, a fonte entra por um P4 fêmea, ligado ao J4 por dois fios dentro da haste
   ([montagem](../mechanical/README.md#montagem)). Em bancada, sem a caixa: cortar o plugue e
   desencapar cerca de 6 mm.
3. Com o multímetro, achar o positivo. No plugue P4 costuma ser o pino central,
   mas isso varia.
4. Positivo em `+ 5-12V` e negativo em `GND`. Invertido, a placa só não liga.
5. Medir TP1 (cerca de 0,5 V abaixo da fonte) e TP2 (3,24 a 3,37 V).

## O que mudou na Rev 1.2

A alimentação passou a vir do borne J4, com o USB-C só para gravar o firmware antes
de fechar a caixa.

| Mudança | Motivo |
|---|---|
| J4, borne de 2 vias | Recebe os fios da fonte, com o plugue P4 cortado |
| F2, PTC de 750 mA | Curto na placa ou no cabo |
| D3, B5819W | Fios invertidos: não passa corrente e a placa não liga |
| D2, B5819W | USB-C e fonte podem ficar ligados juntos, sem um alimentar o outro |

## O que mudou na Rev 1.1

| Mudança | Motivo |
|---|---|
| C10, 10 µF, ao lado do C3 | Reserva local para os picos de Wi-Fi |
| R12/R13, 0 Ω | Escolhem o sensor em 3,3 V (R12) ou 5 V (R13, retirado na Rev 1.4) |
| Q1, Q2, R14, R15, R16, C11 | O GPIO10 desliga e religa o sensor se ele travar |
| R17 (não montado) | Divisor, caso o TX do sensor seja de 5 V |
| J3.1 aberto, R18, U5 | O `+3V3` não vai mais para o cabo da tampa (retirados na Rev 1.5) |
| R9: 1 k → 100 Ω | Serve para LED comum e para LED de painel com resistor interno |
| TP1 a TP6 | 5 V, 3,3 V, GND, EN, TX0 e RX0 |

### Alimentação do sensor

O `A02YYUW` trabalha de 3,3 a 5 V, então em 3,3 V está no limite mínimo. Para
testar o sensor em 5 V:

1. Meça o TX do sensor alimentado em 5 V, fora da placa. O ESP32-C3 não aceita
   5 V no pino.
2. Retire o R12 e solde um fio com 5 V externos no pad dele ligado ao Q1 (`SENS_SRC`).
   **Nunca com o R12 montado**: isso liga o 5 V ao `+3V3`.
3. Se o TX for de 5 V, monte também R17 (10 k) e troque R7 por 5,1 k. O GPIO4
   recebe cerca de 3,3 V.

### Desligar o sensor (GPIO10)

O sensor fica **ligado** com o GPIO10 solto ou em nível alto, então o firmware
atual funciona sem mudança. Para religar um sensor travado: ponha o GPIO5 (TX)
em nível baixo, o GPIO10 em nível baixo por pelo menos 1 s e volte os dois. Sem
baixar o GPIO5, o sensor continua recebendo energia pelo pino RX.

## Decisões tomadas neste esquemático (revisar)

1. **D1 no GPIO6** (ativo alto, via R9 100 Ω): é o LED de status do firmware. A
   corrente estimada é de até 15 mA, para a luz aparecer na tampa.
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
6. **J2** usa o símbolo `Conn_01x04_MountingPin` para casar com os pads
   MP do footprint `S4B-PH-SM4-TB`. Os MP ficam no **GND**: os dois pads têm o
   mesmo número, então como NC o KiCad pedia uma trilha entre eles; no GND eles
   ancoram no plano e ajudam na fixação mecânica e no ESD.
7. **U1 usa o footprint local `MonitorNivel:ESP32-C3-WROOM-02`**: é o do KiCad
   com as vias do EPAD trocadas de 15× 0,2 mm por 9× 0,3 mm (furo mínimo da
   JLCPCB em 2 camadas). Pads e keep-out da antena são os mesmos.

## PCB

![Top](docs/monitor_nivel_v0_pcb_top.png)

| Item | Valor |
|---|---|
| Placa | 38 × 46,5 mm, cantos R1, 2 camadas, 1,6 mm, HASL sem chumbo |
| Montagem | todos os componentes no **Top** (Economic PCBA, um estêncil). O J4 é de furo e tem solda à parte |
| Fixação | H1 e H2 (2,7 mm, junto da antena, só pinos de plástico) e H3 (M2.5, 2,7 mm); a caixa também deve apoiar a borda de baixo perto do J4 |
| Regras | trilha mín. 0,15 mm, folga mín. 0,15 mm, via 0,6/0,3 mm, furo mín. 0,3 mm, cobre a 0,4 mm da borda |

Classes de rede (ficam no `.kicad_pro`):

| Classe | Redes | Trilha | Folga |
|---|---|---|---|
| Default | sinais | 0,2 mm | 0,15 mm |
| Alim | `+3V3`, `VSENS`, `SENS_SRC`, `SENS_SW` | 0,35 mm | 0,15 mm |
| Power | `VBUS`, `USB_5V`, `VIN_EXT`, `VIN_F`, `VIN_OR`, `BUCK_SW` | 0,5 mm | 0,2 mm |
| GND | `GND` | 0,4 mm | 0,2 mm |
| USB | `USB_DP`, `USB_DN` | 0,2 mm | 0,15 mm |

O USB usa 0,2 mm para passar entre os pads de 0,5 mm do USB-C. Em USB
Full-Speed (12 Mbit/s) a impedância e o casamento de comprimento não são
críticos; o par é curto, paralelo e fica no Top, exceto o cruzamento de 4,7 mm
do D- atrás do USB-C.

### Posicionamento

- **U1** na borda superior, com o topo do módulo a 0,3 mm da borda. A faixa da
  antena não tem cobre em nenhuma camada, de um lado ao outro da placa
  (`ANTENA_KEEPOUT`).
- **Sob o corpo do U1** (área `U1_SEM_TRILHAS`): nenhuma trilha ou via nas duas
  camadas, só o plano de GND. O EPAD vai ao GND do Bottom pelas 9 vias.
- **Borda inferior**, da esquerda para a direita: conversor, **J1 (USB-C)**, 0,5 mm
  para fora da placa, e **J4 (fonte)**, com os fios saindo para baixo. Sob a carcaça
  metálica do J1 (área `J1_SEM_TRILHAS`, Top) não passam trilhas nem vias.
- **U2** e **F1** logo acima do J1; **F2** acima do J4; **D2** e **D3** acima do conversor.
- **J2 (sensor)** na borda esquerda, com **U4**, **R7/R8** e os capacitores do
  filtro Pi ao lado; o plugue entra pela borda. **SW3 (botão)** à direita e **D1 (LED de
  status)** no centro, nas posições que a caixa espera.
- **Conversor (U3)** no canto inferior esquerdo, o mais longe possível da antena.
  **C1** e **C12** colados à entrada; **C13** e **L1** colados ao `BUCK_SW`, que
  fica pequeno. **R19/R20** ficam do lado oposto ao L1.
- **Chave do sensor** (**R12**, **Q1**, **Q2**) no centro, abaixo do U1.
- **SW1 (RST)** à esquerda do U1 e **SW2 (BOOT)** à direita. **C3**, **C10** e **C9** junto
  dos pinos 3V3 e `EN`.

### Roteamento

- **Par USB pré-roteado à mão** (`preroute_usb` em `gen_pcb.py`, trilhas
  travadas): J1 → U2 em flow-through (pinos 1↔6 e 3↔4) → U1 pelos pinos 13/14,
  subindo pela direita do módulo com D+ por fora. No USB-C, A7 (D-) desce por
  uma via atrás dos pads e volta ao Top entre as trilhas.
- **Alimentação pré-roteada** (`preroute_power`): as ligações curtas em volta do U3 e o
  `+3V3` dos pull-ups da direita.
- **Restante pelo Freerouting 1.9**, com o GND do Bottom passado como plano.
  O Bottom continua quase inteiro de GND: 151 mm de trilha, em trechos curtos.
- **Costura de GND**: 62 vias (`add_gnd_stitching`), postas depois do roteamento, em
  grade de 2 mm e, onde sobra uma ilha de GND no Top, em grade fina.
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
- [x] **Furos de fixação e tamanho da placa**: definidos na Rev 1.4. A caixa será impressa em 3D
      em volta da placa ([medidas](docs/medidas_para_caixa.md)).
- [ ] **Revisão manual das rotas automáticas**: o Freerouting deixou alguns
      desvios que podem ser limpos à mão (por exemplo, o `BOOT` e o `+3V3` em volta do U1).
- [ ] **Pinos do J4**: descem cerca de 3,5 mm sobre a placa do sensor. Aparar e isolar
      depois da montagem.
- [ ] **Fonte**: confirmar que é de 5 a 12 V DC (12,8 V também serve), 1 A ou mais, e a tensão certa para o cabo.
- [ ] **Borne J4**: o footprint é o do Phoenix PT 1,5/2-3,5-H (passo de 3,5 mm,
      furo de 1,2 mm). Conferir com o desenho do `C474892` e no *3D Placement
      Preview* o tamanho do pino e o lado da entrada dos fios, que é a borda da placa.
- [ ] **Antena**: há placa sob a antena, e a Espressif prefere a antena para
      fora, com 15 mm livres. Na caixa v10 o plástico fica a menos de 1 mm. Aceito no protótipo; medir o sinal Wi-Fi dentro da caixa.
- [x] **Gerbers e furação**: `production/gerbers_jlcpcb.zip`. Gerar de novo se a PCB mudar.
- [ ] **Rotação no CPL**: `cpl_jlcpcb.csv` usa os ângulos do KiCad. Conferir o
      pino 1 de J1, J2 e J4, U1 a U4, Q1, Q2 e D1 a D4 no *3D Placement Preview*.

## Opções do pedido na JLCPCB

2 camadas, 38 × 46,5 mm, FR-4 de 1,6 mm, cobre de 1 oz, HASL sem chumbo, furo
mínimo de 0,3 mm. Montagem *Economic* só no Top, com `bom_jlcpcb.csv` e
`cpl_jlcpcb.csv`. O J4 é a única peça de furo: a JLCPCB cobra a solda à parte
(cerca de US$ 3,50 por pedido em 2026-12-27) e pode levar um dia a mais. **O R17 fica sem montar**: não está na BOM.

## Pontos para conferir antes do pedido

- **Códigos LCSC**: conferidos em 2026-12-26 na LCSC/JLCPCB os de F1,
  FB1, C9/C11, D1, Q1 e Q2. `C56390104` (F1) existe: JDTfuse 1206L075/16J, 750 mA/16 V.
  Estoque e classe *Basic*/*Extended* mudam: confira no dia do pedido.
- **`+3V3` na bancada**: medir a ondulação do conversor parado e durante a transmissão Wi-Fi, com
  5 V e com 12 V, e ver se a leitura do sensor muda.
- **Códigos novos nas Rev 1.2 e 1.3**: `C474892` (J4), `C3200405` (U3), `C167874` (L1),
  `C113958` (D4), `C8598` (D2/D3), `C25819` (R19) e `C22809` (R20). J4, U3, L1 e D4
  são *Extended*; confira a classe de D2/D3, R19 e R20.
- **Código novo na Rev 1.5**: `C265102` (J2), *Extended* no lugar do `C160354`.
- **Teste da entrada na bancada**, antes de ligar o sensor: fonte de 5 V, 12 V
  e fios invertidos, com limite de corrente. Invertido, TP1 deve ficar em 0 V.
