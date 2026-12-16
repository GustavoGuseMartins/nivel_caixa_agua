# Hardware — Monitor de Nível de Água V0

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
│       └── check_pcb.py                          # confere PCB × esquemático + DRC
├── docs/
│   ├── monitor_nivel_v0_esquematico.pdf          # esquemático em PDF
│   └── monitor_nivel_v0_pcb_top/bottom.png       # prévia do layout
└── production/                                   # Gerber/BOM/CPL (futuro)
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

O verificador confere as 22 redes e as regras do projeto: nenhum capacitor nas
linhas UART, CC1/CC2 com resistores independentes de 5,1 k e pull-ups em
`EN`/`GPIO8`/`GPIO9`/`GPIO3`/`GPIO2`. **Rode também o ERC no KiCad**: o
`kicad-cli` 7 não tem ERC.

## Mapa de redes (resumo)

| Rede | Ligações |
|---|---|
| `VBUS` | J1 VBUS → F1 (PTC) |
| `+5V` | F1 → U2.VBUS, C5, U3.VI |
| `+3V3` | U3.VO, C1, C6, C7, U1.3V3, C3, pull-ups, FB1, J3.1 |
| `+3V3_SENS` | FB1 → C8, C2, C4, U4.VBUS, J2.1 |
| `USB_DP` / `USB_DN` | J1 D+/D- ↔ U2 ↔ GPIO19 / GPIO18 |
| `CC1` / `CC2` | J1 → R1 / R2 (5,1 k) → GND |
| `UART1_RX` (GPIO4) | R7 100 Ω ↔ `SENS_TX` (J2.4, U4) |
| `UART1_TX` (GPIO5) | R8 100 Ω ↔ `SENS_RX` (J2.3, U4) |
| `EN` | R3 10 k, C9 1 µF, SW1 |
| `BOOT` (GPIO9) | R5 10 k, SW2 |
| `GPIO8_STRAP` / `GPIO2_STRAP` | R4 / R11 10 k pull-up |
| `BTN_TAMPA` (GPIO3) | R6 10 k pull-up, J3.3 |
| `LED_STATUS` (GPIO6) | R9 → `LED_OUT` → J3.2 |
| `LED_DBG` (GPIO7) | R10 1 k → D1 → GND |

Sem conexão (NC): IO0, IO1, IO10, RXD0/IO20, TXD0/IO21 e SBU1/SBU2. Os pads
de fixação (MP) de J2/J3 vão ao GND.

## Decisões tomadas neste esquemático (revisar)

1. **D1 no GPIO7** (ativo alto, via R10 1 k): fica controlável por firmware e não
   consome corrente o tempo todo. Se preferir LED de power, ligue R10 em `+3V3`.
2. **R11 10 k de pull-up no GPIO2** (não estava na BOM). O GPIO2 é strapping e a
   Espressif recomenda nível alto no boot. Usa o mesmo código Basic do R3–R6
   (`C25804`), então não gera taxa extra.
3. **U2 (USBLC6) referenciado no `+5V`, depois do F1**: um surto prolongado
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
   JLCPCB em 2 camadas). Pads e keep-out da antena são os mesmos; a serigrafia
   da região da antena foi tirada, porque ela fica fora da placa.

## PCB (layout V0, versão compacta)

![Top](docs/monitor_nivel_v0_pcb_top.png)

![Bottom (vista espelhada)](docs/monitor_nivel_v0_pcb_bottom.png)

| Item | Valor |
|---|---|
| Placa | **52 × 34 mm** (a 1ª versão tinha 66 × 50 mm, −46 % de área), cantos R2, 2 camadas, 1,6 mm, HASL sem chumbo |
| Antena | a ponta do **ESP32-C3-WROOM-02** (6,85 mm) fica **para fora** da borda superior, posição preferida pela Espressif |
| Montagem | todos os componentes no **Top** (Economic PCBA, um estêncil) |
| Fixação | 4 furos M3 (3,2 mm, NPTH) a 3,5 mm das bordas: **provisório**, ajustar à caixa |
| Regras | trilha mín. 0,15 mm, folga mín. 0,15 mm, via 0,6/0,3 mm, furo mín. 0,3 mm, cobre a 0,4 mm da borda |

Classes de rede (ficam no `.kicad_pro`):

| Classe | Redes | Trilha | Folga |
|---|---|---|---|
| Default | sinais | 0,25 mm | 0,2 mm |
| Power | `VBUS`, `+5V`, `+3V3`, `+3V3_SENS` | 0,5 mm | 0,2 mm |
| GND | `GND` | 0,4 mm | 0,2 mm |
| USB | `USB_DP`, `USB_DN` | 0,2 mm | 0,15 mm |

O USB usa 0,2 mm para passar entre os pads de 0,5 mm do USB-C. Em USB
Full-Speed (12 Mbit/s) a impedância e o casamento de comprimento não são
críticos; o par é curto (D+ 25,5 mm, D- 28,2 mm), paralelo e fica no Top sobre
o plano de GND do Bottom, exceto o cruzamento de 4,6 mm do D- atrás do USB-C.

### Posicionamento

O layout foi compactado tirando os espaços vazios, sem mexer no que protege o
sinal: USB curto no Top sobre GND contínuo, filtro e ESD do sensor colados no
J2, desacoplamento junto dos pinos, plano de GND no Bottom e keep-outs sob o
módulo e sob a carcaça do USB-C.

- **U1** centrado na borda superior, com a **antena para fora da placa**
  (6,85 mm do módulo passam da borda). Assim não há cobre nem FR-4 sob a antena
  e a área de keep-out que antes ocupava a placa deixou de existir. A área
  `ANTENA_KEEPOUT` (5 mm além de cada lado da antena) continua no arquivo e
  fica fora da placa. **A caixa precisa deixar a antena livre** e longe de
  metal e da água.
- **Sob o corpo do U1** (área `U1_SEM_TRILHAS`): nenhuma trilha ou via nas duas
  camadas, só o plano de GND. O EPAD vai ao GND do Bottom pelas 9 vias.
- **J1 (USB-C)** na borda inferior, 0,5 mm para fora da placa para o plugue
  encaixar até o fim. **U2** fica logo acima. Sob a carcaça metálica do J1
  (área `J1_SEM_TRILHAS`, Top) não passam trilhas nem vias: a carcaça é GND e
  encosta na máscara.
- **J2 (sensor)** na borda esquerda, com **U4**, **R7/R8** e os capacitores do
  filtro Pi (**C2/C4/C8**, **FB1**) colados nele. **J3 (tampa)** na borda
  direita, com **R9** ao lado.
- **F1 → C5 → U3 → C6/C7** no canto inferior esquerdo, entre o J2 e o J1. O tab do
  **U3** (`+3V3`) tem uma área de cobre no Top (zona `U3_DISSIPACAO`) para
  dissipar a queda 5 V → 3,3 V.
- **SW1 (RST)** e **SW2 (BOOT)** logo abaixo do módulo, com **R10/D1** embaixo.
- **C3** colado ao pino 3V3 do U1; **R3/C9** no `EN`; **R4/R5** nos
  strappings; **R6/R11** à direita do módulo, junto do `GPIO3`/`GPIO2`.
- O nome da placa fica na **serigrafia do Bottom**, porque não sobrou espaço no Top.
- Os 4 furos M3 ficam nos cantos.

### Roteamento

- **Par USB pré-roteado à mão** (`preroute_usb` em `gen_pcb.py`, trilhas
  travadas): J1 → U2 em flow-through (pinos 1↔6 e 3↔4) → U1 pelos pinos 13/14,
  subindo pela direita do módulo com D+ por fora. No USB-C, A7 (D-) desce por
  uma via atrás dos pads e volta ao Top entre as trilhas. O GND e o VBUS do U2
  ficam presos entre D+ e D- e saem por vias.
- **UART do sensor pré-roteado** (`preroute_sensor`): J2 → U4 em flow-through
  (pinos 1↔6 e 3↔4) → R7/R8, sem desvios. O GND e o `+3V3_SENS` do U4 saem
  por vias curtas.
- **Restante pelo Freerouting 1.9** (60 passes), com o GND do Bottom passado
  como plano. O Bottom ficou quase inteiro de GND: cerca de 116 mm de trilha,
  principalmente `LED_STATUS`, `+3V3` e `EN` atravessando a placa, mais trechos
  curtos de `UART1_TX/RX`, `LED_DBG`, `VBUS`, `+5V`, `+3V3_SENS` e do
  cruzamento do D-. Quatro trilhas do Bottom (`+3V3`, `+5V`, `VBUS` e
  `LED_STATUS`) cruzam sob o par USB em ângulo reto, sem correr paralelas a ele;
  em Full-Speed isso não afeta o sinal.
- **GND** em zona nas duas camadas, com alívio térmico (a blindagem do J1 liga
  direto). Ilhas sem conexão são removidas.

### Como gerar e conferir

```bash
/usr/bin/python3 hardware/kicad/tools/gen_pcb.py --ses hardware/kicad/tools/monitor_nivel_v0.ses
```

```bash
/usr/bin/python3 hardware/kicad/tools/check_pcb.py
```

O primeiro comando refaz a placa a partir da netlist do esquemático e reaplica
o roteamento salvo. Para rotear do zero (depois de mudar o posicionamento),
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

### Pendências do layout (antes de gerar Gerbers)

- [ ] **Ordem dos pinos do J2**: confirmar no chicote do `A02YYUW` comprado
      (hoje segue o padrão DFRobot). Se mudar, só o roteamento do J2 é afetado.
- [ ] **Furos de fixação e tamanho da placa**: ajustar à caixa hermética escolhida.
      A caixa precisa de espaço para a antena que sai da placa (6,85 mm além da
      borda superior) e para o plugue do USB-C.
- [ ] **Bordas de manuseio (edge rails) na JLCPCB**: com o módulo e o USB-C
      passando das bordas superior e inferior, a montagem pode pedir trilhos
      nas bordas esquerda e direita (opção *Edge Rails* no pedido). Se pedir nas
      quatro, o módulo bate no trilho de cima.
- [ ] **Revisão manual das rotas automáticas**: o Freerouting deixou alguns
      desvios que podem ser limpos à mão.
- [ ] **Vias térmicas no U3**, se a bancada mostrar aquecimento (hoje só cobre no Top).
- [ ] **ERC e DRC no KiCad** com a GUI, **3D Viewer** e o plugin
      `kicad-jlcpcb-tools` para Gerber/BOM/CPL e correção de rotação.
- [ ] Os códigos LCSC da seção abaixo continuam valendo.

## Pontos para conferir antes do pedido

- **Códigos LCSC**: `C56390104` (F1) parece inválido, porque os códigos LCSC
  costumam ter até 7 dígitos. Confira também `C15849` (C9: confirmar se é
  0603/50 V), `C160354` (B4B-PH-SM4-TB) e `C2286` (D1, LED 0603 vermelho
  Basic, sugestão minha).
- **AMS1117 com MLCC**: alguns datasheets pedem tantalum de 22 µF na saída.
  2× 10 µF de cerâmica funcionam na maioria dos clones, mas valide a
  estabilidade na bancada (ripple e oscilação em `+3V3` durante TX Wi-Fi).
- **ESD na J3** (botão/LED da tampa): o cabo externo não tem proteção. Se
  quiser, coloque um resistor série de 1 k no GPIO3 (Basic) ou um TVS.
