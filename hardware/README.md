# Hardware — Monitor de Nível de Água V0

```text
hardware/
├── kicad/
│   ├── monitor_nivel_v0.kicad_pro / .kicad_sch   # projeto e esquemático
│   ├── MonitorNivel.kicad_sym                    # símbolo local ESP32-C3-WROOM-02
│   ├── sym-lib-table                             # registra a biblioteca local
│   └── tools/
│       ├── gen_schematic.py                      # gera o esquemático (fonte da verdade)
│       ├── check_netlist.py                      # confere netlist e regras de projeto
│       └── expected_nets.json                    # mapa de redes esperado (gerado)
├── docs/monitor_nivel_v0_esquematico.pdf         # esquemático em PDF
└── production/                                   # Gerber/BOM/CPL (futuro)
```

## Como abrir

Abra `kicad/monitor_nivel_v0.kicad_pro` no KiCad (testado com 7.0; o KiCad 8/9/10
converte o arquivo para o formato novo ao salvar). O símbolo do
`ESP32-C3-WROOM-02` está embutido no esquemático e também em
`MonitorNivel.kicad_sym`. Os footprints são todos da biblioteca padrão do KiCad.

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

Sem conexão (NC): IO0, IO1, IO10, RXD0/IO20, TXD0/IO21, SBU1/SBU2 e os pinos MP dos JST.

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
   MP do footprint `B4B-PH-SM4-TB`.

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
