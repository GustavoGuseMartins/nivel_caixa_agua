#!/usr/bin/env python3
"""
Gerador do esquemático KiCad (formato KiCad 7) do Monitor de Nível V0.

O esquemático é gerado a partir da tabela COMPONENTS abaixo (fonte única da
verdade): cada pino de cada componente é ligado explicitamente a uma rede.
Conexões são feitas por rótulos de rede (net labels) e símbolos de
alimentação, o que dispensa roteamento de fios e mantém o desenho legível.

Uso:
    python3 hardware/kicad/tools/gen_schematic.py

Saídas (em hardware/kicad/):
    monitor_nivel_v0.kicad_sch   esquemático
    monitor_nivel_v0.kicad_pro   projeto
    MonitorNivel.kicad_sym       biblioteca local (símbolo ESP32-C3-WROOM-02)
    sym-lib-table                tabela de bibliotecas do projeto

Depois de gerado, o esquemático pode (e deve) ser editado à mão no KiCad;
regenerar sobrescreve as edições manuais.
"""
import json
import math
import os
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.dirname(HERE)
PROJECT = "monitor_nivel_v0"
KICAD_SYM_DIR = os.environ.get("KICAD7_SYMBOL_DIR", "/usr/share/kicad/symbols")
LOCAL_LIB = "MonitorNivel"

# UUIDs determinísticos: regenerar o arquivo não muda os identificadores.
_NS = uuid.UUID("6f1d2a8e-6a4b-4d0e-9a51-6e9c1f0a7b00")


def uid(*parts):
    return str(uuid.uuid5(_NS, "/".join(str(p) for p in parts)))


ROOT_UUID = uid("root")

# --------------------------------------------------------------------------
# S-expressions
# --------------------------------------------------------------------------


class Sym(str):
    """Átomo não-string (palavra-chave, número)."""


def parse(text):
    pos = 0
    n = len(text)

    def skip():
        nonlocal pos
        while pos < n and text[pos] in " \t\r\n":
            pos += 1

    def item():
        nonlocal pos
        skip()
        c = text[pos]
        if c == "(":
            pos += 1
            lst = []
            while True:
                skip()
                if text[pos] == ")":
                    pos += 1
                    return lst
                lst.append(item())
        if c == '"':
            pos += 1
            out = []
            while text[pos] != '"':
                if text[pos] == "\\":
                    pos += 1
                    out.append({"n": "\n", "t": "\t"}.get(text[pos], text[pos]))
                else:
                    out.append(text[pos])
                pos += 1
            pos += 1
            return "".join(out)
        start = pos
        while pos < n and text[pos] not in ' \t\r\n()"':
            pos += 1
        return Sym(text[start:pos])

    result = []
    while True:
        skip()
        if pos >= n:
            break
        result.append(item())
    return result


def q(s):
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n") + '"'


def dump(node, indent=0):
    if isinstance(node, Sym):
        return str(node)
    if isinstance(node, str):
        return q(node)
    if isinstance(node, (int, float)):
        return fmt(node)
    # lista
    simple = all(not isinstance(x, list) for x in node)
    if simple:
        return "(" + " ".join(dump(x) for x in node) + ")"
    pad = "  " * (indent + 1)
    parts = []
    line = "(" + " ".join(dump(x) for x in node[:1])
    i = 1
    while i < len(node) and not isinstance(node[i], list):
        line += " " + dump(node[i])
        i += 1
    parts.append(line)
    for x in node[i:]:
        parts.append("\n" + pad + dump(x, indent + 1))
    return "".join(parts) + ")"


def fmt(v):
    v = round(float(v), 4)
    if v == int(v):
        return str(int(v))
    return ("%.4f" % v).rstrip("0").rstrip(".")


def find(node, key):
    for x in node:
        if isinstance(x, list) and x and x[0] == key:
            return x
    return None


def findall(node, key):
    return [x for x in node if isinstance(x, list) and x and x[0] == key]


# --------------------------------------------------------------------------
# Bibliotecas de símbolos
# --------------------------------------------------------------------------

_lib_cache = {}


def load_lib(lib):
    if lib not in _lib_cache:
        if lib == LOCAL_LIB:
            tree = parse(local_library_text())[0]
        else:
            with open(os.path.join(KICAD_SYM_DIR, lib + ".kicad_sym")) as fh:
                tree = parse(fh.read())[0]
        _lib_cache[lib] = {x[1]: x for x in findall(tree, "symbol")}
    return _lib_cache[lib]


def resolve_symbol(lib_id):
    """Retorna o símbolo pronto para lib_symbols (herança 'extends' achatada)."""
    import copy

    lib, name = lib_id.split(":")
    syms = load_lib(lib)
    sym = copy.deepcopy(syms[name])
    ext = find(sym, "extends")
    if ext:
        parent = copy.deepcopy(syms[ext[1]])
        pname = parent[1]
        child_props = findall(sym, "property")
        new = [Sym("symbol"), lib_id]
        for x in parent[2:]:
            if isinstance(x, list) and x[0] == "property":
                continue
            if isinstance(x, list) and x[0] == "symbol":
                x[1] = x[1].replace(pname, name, 1)
            new.append(x)
        # propriedades do filho entram logo após os atributos simples
        idx = next(i for i, x in enumerate(new) if isinstance(x, list) and x[0] == "symbol")
        new[idx:idx] = child_props
        sym = new
    else:
        sym[1] = lib_id
    return sym


def symbol_pins(sym):
    """Lista de pinos: (numero, nome, tipo, x, y, angulo, hidden)."""
    pins = []

    def walk(node):
        for x in node:
            if isinstance(x, list) and x:
                if x[0] == "pin":
                    at = find(x, "at")
                    pins.append(
                        dict(
                            number=find(x, "number")[1],
                            name=find(x, "name")[1],
                            etype=str(x[1]),
                            x=float(at[1]),
                            y=float(at[2]),
                            ang=int(float(at[3])),
                            hidden=Sym("hide") in x,
                        )
                    )
                elif x[0] == "symbol":
                    walk(x)

    walk(sym)
    return pins


# --------------------------------------------------------------------------
# Símbolo local: ESP32-C3-WROOM-02 (não existe na biblioteca do KiCad 7)
# Pinagem conforme datasheet ESP32-C3-WROOM-02 (Espressif), 18 pinos + EPAD.
# --------------------------------------------------------------------------

ESP_LEFT = [  # (numero, nome, tipo, y)
    ("1", "3V3", "power_in", 17.78),
    ("2", "EN", "input", 15.24),
    ("18", "IO0", "bidirectional", 10.16),
    ("17", "IO1", "bidirectional", 7.62),
    ("16", "IO2", "bidirectional", 5.08),
    ("15", "IO3", "bidirectional", 2.54),
    ("3", "IO4", "bidirectional", 0),
    ("4", "IO5", "bidirectional", -2.54),
    ("5", "IO6", "bidirectional", -5.08),
    ("6", "IO7", "bidirectional", -7.62),
]
ESP_RIGHT = [
    ("7", "IO8", "bidirectional", 10.16),
    ("8", "IO9", "bidirectional", 7.62),
    ("10", "IO10", "bidirectional", 5.08),
    ("13", "IO18/USB_D-", "bidirectional", 0),
    ("14", "IO19/USB_D+", "bidirectional", -2.54),
    ("11", "RXD0/IO20", "bidirectional", -7.62),
    ("12", "TXD0/IO21", "bidirectional", -10.16),
]
ESP_BOTTOM = [("9", "GND", "power_in", -2.54), ("19", "EPAD", "passive", 2.54)]


# eFuse TPS25200 (WSON-6): (numero, nome, tipo, x, y, ângulo)
EFUSE_PINS = [
    ("6", "IN", "power_in", -10.16, 2.54, 0),
    ("4", "EN", "input", -10.16, -2.54, 0),
    ("1", "OUT", "power_out", 10.16, 2.54, 180),
    ("2", "ILIM", "passive", 10.16, 0, 180),
    ("3", "~{FAULT}", "open_collector", 10.16, -2.54, 180),
    ("5", "GND", "power_in", -2.54, -7.62, 90),
    ("7", "EP", "passive", 2.54, -7.62, 90),
]


def efuse_symbol_text():
    font = "(effects (font (size 1.27 1.27)))"
    pins = "\n".join(
        f'      (pin {et} line (at {fmt(x)} {fmt(y)} {a}) (length 2.54) (name "{name}" {font}) (number "{num}" {font}))'
        for num, name, et, x, y, a in EFUSE_PINS)
    return f"""  (symbol "TPS25200DRV" (in_bom yes) (on_board yes)
    (property "Reference" "U" (at -7.62 6.35 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Value" "TPS25200DRV" (at -2.54 6.35 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Footprint" "Package_SON:WSON-6-1EP_2x2mm_P0.65mm_EP1x1.6mm" (at 0 -12.7 0) (effects (font (size 1.27 1.27)) hide))
    (property "Datasheet" "https://www.ti.com/lit/ds/symlink/tps25200.pdf" (at 0 -15.24 0) (effects (font (size 1.27 1.27)) hide))
    (property "ki_keywords" "eFuse overvoltage clamp current limit 5V" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "ki_description" "5V eFuse, 20V input tolerant, 5.4V output clamp" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "TPS25200DRV_0_1"
      (rectangle (start -7.62 5.08) (end 7.62 -5.08) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "TPS25200DRV_1_1"
{pins}
    )
  )
"""


def local_library_text():
    W, H = 10.16, 20.32
    font = "(effects (font (size 1.27 1.27)))"
    pins = []
    for num, name, et, y in ESP_LEFT:
        pins.append(f'(pin {et} line (at -12.7 {fmt(y)} 0) (length 2.54) (name "{name}" {font}) (number "{num}" {font}))')
    for num, name, et, y in ESP_RIGHT:
        pins.append(f'(pin {et} line (at 12.7 {fmt(y)} 180) (length 2.54) (name "{name}" {font}) (number "{num}" {font}))')
    for num, name, et, x in ESP_BOTTOM:
        pins.append(f'(pin {et} line (at {fmt(x)} -22.86 90) (length 2.54) (name "{name}" {font}) (number "{num}" {font}))')
    return f"""(kicad_symbol_lib (version 20220914) (generator gen_schematic_py)
  (symbol "ESP32-C3-WROOM-02" (in_bom yes) (on_board yes)
    (property "Reference" "U" (at -10.16 22.86 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Value" "ESP32-C3-WROOM-02" (at 1.27 22.86 0) (effects (font (size 1.27 1.27)) (justify left)))
    (property "Footprint" "MonitorNivel:ESP32-C3-WROOM-02" (at 0 -27.94 0) (effects (font (size 1.27 1.27)) hide))
    (property "Datasheet" "https://www.espressif.com/sites/default/files/documentation/esp32-c3-wroom-02_datasheet_en.pdf" (at 0 -30.48 0) (effects (font (size 1.27 1.27)) hide))
    (property "ki_keywords" "ESP32 C3 WiFi BLE RISC-V module" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (property "ki_description" "ESP32-C3 Wi-Fi/BLE module, PCB antenna, 4 MB flash" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
    (symbol "ESP32-C3-WROOM-02_0_1"
      (rectangle (start -{W} {H}) (end {W} -{H}) (stroke (width 0.254) (type default)) (fill (type background)))
    )
    (symbol "ESP32-C3-WROOM-02_1_1"
      {chr(10).join('      ' + p for p in pins)}
    )
  )
{efuse_symbol_text()})
"""


# --------------------------------------------------------------------------
# Projeto elétrico
# --------------------------------------------------------------------------

G = 2.54  # grade do esquemático (100 mil)


def g(x, y):
    return (x * G, y * G)


NC = None  # pino sem conexão (recebe flag "no connect")

# Redes que usam símbolos de alimentação (o resto usa net labels).
POWER_NETS = {"GND": "power:GND", "+3V3": "power:+3V3", "+5V": "power:+5V", "VBUS": "power:VBUS"}

FP_R = "Resistor_SMD:R_0603_1608Metric"
FP_C0603 = "Capacitor_SMD:C_0603_1608Metric"
FP_C0805 = "Capacitor_SMD:C_0805_2012Metric"


def R(ref, val, lcsc, at, top, bot, note="", dnp=False):
    return dict(ref=ref, lib="Device:R_Small", value=val, fp=FP_R, lcsc=lcsc, at=at, nets={"1": top, "2": bot}, note=note,
                dnp=dnp)


def C(ref, val, lcsc, at, top, bot, fp=FP_C0603):
    return dict(ref=ref, lib="Device:C_Small", value=val, fp=fp, lcsc=lcsc, at=at, nets={"1": top, "2": bot})


def TP(ref, name, at, net):
    """Ponto de teste: só um pad de cobre, fora da BOM e do CPL."""
    return dict(ref=ref, lib="Connector:TestPoint", value=name, fp="TestPoint:TestPoint_Pad_D1.5mm", at=at,
                nets={"1": net}, in_bom=False)


COMPONENTS = [
    # ---------------- Entrada USB-C ----------------
    dict(
        ref="J1", lib="Connector:USB_C_Receptacle_USB2.0_16P", value="TYPE-C-31-M-12",
        fp="Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12", lcsc="C165948", at=g(14, 26),
        nets={
            "A1": "GND", "A12": "GND", "B1": "GND", "B12": "GND", "S1": "GND",
            "A4": "VBUS", "A9": "VBUS", "B4": "VBUS", "B9": "VBUS",
            "A5": "CC1", "B5": "CC2",
            "A6": "USB_DP", "B6": "USB_DP", "A7": "USB_DN", "B7": "USB_DN",
            "A8": NC, "B8": NC,
        },
    ),
    R("R1", "5.1k 1%", "C23186", g(28, 22), "CC1", "GND"),
    R("R2", "5.1k 1%", "C23186", g(32, 22), "CC2", "GND"),
    dict(
        ref="U2", lib="Power_Protection:USBLC6-2SC6", value="USBLC6-2SC6",
        fp="Package_TO_SOT_SMD:SOT-23-6", lcsc="C7519", at=g(40, 33),
        nets={"1": "USB_DP", "6": "USB_DP", "3": "USB_DN", "4": "USB_DN", "5": "USB_5V", "2": "GND"},
    ),
    # ---------------- Proteção e regulação 3,3 V ----------------
    dict(
        ref="F1", lib="Device:Polyfuse_Small", value="PTC 750mA/16V",
        fp="Fuse:Fuse_1206_3216Metric", lcsc="C56390104", at=g(54, 20),
        props={"Reference": (1.905, -0.635, "left"), "Value": (1.905, 1.27, "left")},
        nets={"1": "VBUS", "2": "USB_5V"},
    ),
    C("C5", "10uF 25V X5R", "C15850", g(60, 22), "+5V", "GND", FP_C0805),
    dict(
        # LDO estável com cerâmico (ESR zero) e queda máx. de 0,7 V a 1 A. Mesma
        # pinagem do AMS1117 (1 GND, 2/tab OUT, 3 IN), daí o símbolo reaproveitado.
        # Entrada: 5,5 V no máximo recomendado, 6 V absoluto.
        ref="U3", lib="Regulator_Linear:AMS1117-3.3", value="TLV1117LV33DCYR",
        fp="Package_TO_SOT_SMD:SOT-223-3_TabPin2", lcsc="C15578", at=g(70, 21),
        datasheet="https://www.ti.com/lit/ds/symlink/tlv1117lv.pdf",
        props={"Reference": (0, -8.89, None), "Value": (0, -6.35, None)},
        nets={"3": "+5V", "2": "+3V3", "1": "GND"},
    ),
    C("C1", "100nF 50V X7R", "C14663", g(80, 22), "+3V3", "GND"),
    C("C6", "10uF 25V X5R", "C15850", g(87, 22), "+3V3", "GND", FP_C0805),
    C("C7", "10uF 25V X5R", "C15850", g(94, 22), "+3V3", "GND", FP_C0805),
    # ---------------- Filtro Pi + sensor A02YYUW ----------------
    dict(
        ref="FB1", lib="Device:FerriteBead_Small", value="600R@100MHz",
        fp="Inductor_SMD:L_0603_1608Metric", lcsc="C1002", at=g(108, 20),
        nets={"1": "SENS_SW", "2": "VSENS"},
    ),
    C("C8", "10uF 25V X5R", "C15850", g(116, 22), "VSENS", "GND", FP_C0805),
    C("C2", "100nF 50V X7R", "C14663", g(123, 22), "VSENS", "GND"),
    C("C4", "100nF 50V X7R", "C14663", g(130, 22), "VSENS", "GND"),
    R("R7", "100R 1%", "C22775", g(110, 37), "UART1_RX", "SENS_TX"),
    # Só para o caso de o sensor rodar em 5 V com TX em 5 V: montar R17 e trocar
    # R7 por 5.1k (divisor 5,0 -> 3,3 V). Normalmente não montado.
    R("R17", "10k 1%", "C25804", g(103, 37), "UART1_RX", "GND", dnp=True),
    R("R8", "100R 1%", "C22775", g(118, 37), "UART1_TX", "SENS_RX"),
    dict(
        ref="U4", lib="Power_Protection:USBLC6-2SC6", value="USBLC6-2SC6",
        fp="Package_TO_SOT_SMD:SOT-23-6", lcsc="C7519", at=g(130, 38),
        nets={"1": "SENS_TX", "6": "SENS_TX", "3": "SENS_RX", "4": "SENS_RX", "5": "VSENS", "2": "GND"},
    ),
    dict(
        ref="J2", lib="Connector_Generic_MountingPin:Conn_01x04_MountingPin",
        value="JST-PH 4P SENSOR",
        fp="Connector_JST:JST_PH_B4B-PH-SM4-TB_1x04-1MP_P2.00mm_Vertical", lcsc="C160354", at=g(148, 37),
        # Ordem padrão do chicote DFRobot A02YYUW: vermelho VCC, preto GND,
        # amarelo RX (entrada do sensor), branco TX (saída do sensor).
        # CONFIRMAR NO LOTE COMPRADO antes de fechar o layout.
        nets={"1": "VSENS", "2": "GND", "3": "SENS_RX", "4": "SENS_TX", "MP": "GND"},
    ),
    # ---------------- Núcleo MCU ----------------
    dict(
        ref="U1", lib=f"{LOCAL_LIB}:ESP32-C3-WROOM-02", value="ESP32-C3-WROOM-02-N4",
        fp="MonitorNivel:ESP32-C3-WROOM-02", lcsc="C2934560", at=g(80, 74),
        nets={
            "1": "+3V3", "2": "EN",
            "18": NC, "17": NC, "16": "GPIO2_STRAP", "15": "BTN_TAMPA",
            "3": "UART1_RX", "4": "UART1_TX", "5": "LED_STATUS", "6": "LED_DBG",
            "7": "GPIO8_STRAP", "8": "BOOT", "10": "SENS_EN",
            "13": "USB_DN", "14": "USB_DP",
            "11": "U0RXD", "12": "U0TXD",
            "9": "GND", "19": "GND",
        },
    ),
    C("C3", "100nF 50V X7R", "C14663", g(58, 60), "+3V3", "GND"),
    C("C10", "10uF 25V X5R", "C15850", g(65, 60), "+3V3", "GND", FP_C0805),
    # Reset (EN): RC 10k/1uF + chave
    R("R3", "10k 1%", "C25804", g(36, 62), "+3V3", "EN"),
    C("C9", "1uF 50V X5R", "C15849", g(40, 70), "EN", "GND"),
    dict(
        ref="SW1", lib="Switch:SW_Push", value="RST (TS-1187A)",
        fp="Button_Switch_SMD:SW_Push_1P1T_XKB_TS-1187A", lcsc="C318884", at=g(46, 76),
        nets={"1": "EN", "2": "GND"},
    ),
    # Strapping
    R("R4", "10k 1%", "C25804", g(104, 62), "+3V3", "GPIO8_STRAP"),
    R("R5", "10k 1%", "C25804", g(110, 62), "+3V3", "BOOT"),
    R("R11", "10k 1%", "C25804", g(116, 62), "+3V3", "GPIO2_STRAP"),
    dict(
        ref="SW2", lib="Switch:SW_Push", value="BOOT (TS-1187A)",
        fp="Button_Switch_SMD:SW_Push_1P1T_XKB_TS-1187A", lcsc="C318884", at=g(110, 74),
        nets={"1": "BOOT", "2": "GND"},
    ),
    # LED interno D1 (GPIO7, ativo em nível alto)
    R("R10", "1k 1%", "C21190", g(104, 86), "LED_DBG", "LED_DBG_A"),
    dict(
        ref="D1", lib="Device:LED_Small", value="LED 0603",
        fp="LED_SMD:LED_0603_1608Metric", lcsc="C2286", at=g(112, 92),
        nets={"2": "LED_DBG_A", "1": "GND"},
    ),
    # ---------------- Interface da tampa ----------------
    R("R6", "10k 1%", "C25804", g(136, 62), "+3V3", "BTN_TAMPA"),
    # 100R serve para LED comum (~13 mA) e para LED de painel com resistor interno;
    # em curto no cabo o GPIO6 fornece no máximo ~33 mA.
    R("R9", "100R 1%", "C22775", g(142, 62), "LED_STATUS", "LED_OUT"),
    R("R18", "1k 1%", "C21190", g(134, 86), "BTN_TAMPA", "BTN_IN"),
    dict(
        ref="U5", lib="Power_Protection:USBLC6-2SC6", value="USBLC6-2SC6",
        fp="Package_TO_SOT_SMD:SOT-23-6", lcsc="C7519", at=g(146, 87),
        nets={"1": "BTN_IN", "6": "BTN_IN", "3": "LED_OUT", "4": "LED_OUT", "5": "+3V3", "2": "GND"},
    ),
    dict(
        ref="J3", lib="Connector_Generic_MountingPin:Conn_01x04_MountingPin",
        value="JST-PH 4P TAMPA",
        fp="Connector_JST:JST_PH_B4B-PH-SM4-TB_1x04-1MP_P2.00mm_Vertical", lcsc="C160354", at=g(154, 64),
        # pino 1 aberto: o 3,3 V principal não sai da placa
        nets={"1": NC, "2": "LED_OUT", "3": "BTN_IN", "4": "GND", "MP": "GND"},
    ),
    # ---------------- Alimentação do sensor: seleção 3,3/5 V e chave ----------------
    # Montar SÓ UM: R12 (3,3 V, padrão) ou R13 (5 V).
    R("R12", "0R", "C21189", g(9, 66), "+3V3", "SENS_SRC"),
    R("R13", "0R", "C21189", g(15, 66), "+5V", "SENS_SRC", dnp=True),
    # Chave ligada por padrão (R16 mantém Q2 e Q1 conduzindo). GPIO10 em 0 desliga.
    # C11 com R15 faz a partida suave: carrega o C8 sem derrubar o +3V3.
    R("R14", "100k 1%", "C25803", g(21, 66), "SENS_SRC", "SENS_GATE"),
    C("C11", "1uF 50V X5R", "C15849", g(27, 66), "SENS_SRC", "SENS_GATE"),
    dict(
        ref="Q1", lib="Transistor_FET:AO3401A", value="AO3401A",
        fp="Package_TO_SOT_SMD:SOT-23", lcsc="C15127", at=g(11, 84),
        nets={"1": "SENS_GATE", "2": "SENS_SRC", "3": "SENS_SW"},
    ),
    R("R15", "10k 1%", "C25804", g(17, 84), "SENS_GATE", "SENS_GATE_N"),
    dict(
        ref="Q2", lib="Transistor_FET:2N7002", value="2N7002",
        fp="Package_TO_SOT_SMD:SOT-23", lcsc="C8545", at=g(26, 84),
        nets={"1": "SENS_EN", "2": "GND", "3": "SENS_GATE_N"},
    ),
    R("R16", "10k 1%", "C25804", g(9, 98), "+3V3", "SENS_EN"),
    # ---------------- Entrada da fonte (borne) + USB: diodos e eFuse ----------------
    # Uso normal: fonte de 5 V no J4. O USB-C serve para gravar, com a caixa aberta.
    dict(
        ref="J4", lib="Connector:Screw_Terminal_01x02", value="KF350-3.5-2P",
        fp="TerminalBlock_Phoenix:TerminalBlock_Phoenix_PT-1,5-2-3.5-H_1x02_P3.50mm_Horizontal",
        lcsc="C474892", at=g(39, 92), nets={"1": "VIN_EXT", "2": "GND"},
    ),
    dict(
        ref="F2", lib="Device:Polyfuse_Small", value="PTC 750mA/16V",
        fp="Fuse:Fuse_1206_3216Metric", lcsc="C56390104", at=g(44, 92),
        props={"Reference": (1.905, -0.635, "left"), "Value": (1.905, 1.27, "left")},
        nets={"1": "VIN_EXT", "2": "VIN_F"},
    ),
    # D3 bloqueia fonte invertida; D2 e D3 impedem que uma entrada alimente a outra
    dict(ref="D3", lib="Device:D_Schottky_Small", value="B5819W", fp="Diode_SMD:D_SOD-123", lcsc="C8598",
         at=g(55, 90), nets={"1": "VIN_OR", "2": "VIN_F"}),
    dict(ref="D2", lib="Device:D_Schottky_Small", value="B5819W", fp="Diode_SMD:D_SOD-123", lcsc="C8598",
         at=g(55, 95), nets={"1": "VIN_OR", "2": "USB_5V"}),
    C("C12", "10uF 25V X5R", "C15850", g(63, 92), "VIN_OR", "GND", FP_C0805),
    # eFuse: aguenta 20 V na entrada, limita a saída a 5,55 V e desliga acima de
    # ~7,6 V. É o que salva a placa de uma fonte de 9 ou 12 V ligada por engano.
    dict(
        ref="U6", lib=f"{LOCAL_LIB}:TPS25200DRV", value="TPS25200DRVR",
        fp="Package_SON:WSON-6-1EP_2x2mm_P0.65mm_EP1x1.6mm", lcsc="C128401", at=g(77, 92),
        nets={"6": "VIN_OR", "4": "EFUSE_EN", "1": "+5V", "2": "EFUSE_ILIM", "3": NC, "5": "GND", "7": "GND"},
    ),
    R("R20", "300k 1%", "C23024", g(89, 92), "VIN_OR", "EFUSE_EN"),
    R("R19", "100k 1%", "C25803", g(95, 92), "EFUSE_ILIM", "GND"),  # limite de ~1 A
    # ---------------- Pontos de teste ----------------
    TP("TP1", "5V", g(72, 107), "+5V"),
    TP("TP2", "3V3", g(77, 107), "+3V3"),
    TP("TP3", "GND", g(82, 107), "GND"),
    TP("TP4", "EN", g(87, 107), "EN"),
    TP("TP5", "U0TXD", g(92, 107), "U0TXD"),
    TP("TP6", "U0RXD", g(97, 107), "U0RXD"),
    # ---------------- Flags de alimentação (ERC) ----------------
    dict(ref="#FLG01", lib="power:PWR_FLAG", value="PWR_FLAG", at=g(24, 44), nets={"1": "GND"}),
    dict(ref="#FLG02", lib="power:PWR_FLAG", value="PWR_FLAG", at=g(50, 26), nets={"1": "VBUS"}),
    dict(ref="#FLG03", lib="power:PWR_FLAG", value="PWR_FLAG", at=g(64, 26), nets={"1": "VIN_OR"}),
    dict(ref="#FLG04", lib="power:PWR_FLAG", value="PWR_FLAG", at=g(137, 26), nets={"1": "VSENS"}),
]

TEXTS = [
    # (texto, x, y, tamanho)
    ("1. USB-C (gravação e testes)", g(6, 9), 2.54),
    ("2. PROTEÇÃO E REGULAÇÃO 3,3 V", g(50, 9), 2.54),
    ("3. FILTRO PI + SENSOR A02YYUW (UART1 9600 bps)", g(104, 9), 2.54),
    ("4. NÚCLEO MCU ESP32-C3-WROOM-02", g(34, 52), 2.54),
    ("5. BOOT / STRAPPING / LED", g(100, 52), 2.54),
    ("6. INTERFACE DA TAMPA", g(132, 52), 2.54),
    ("7. ALIMENTAÇÃO DO SENSOR", g(6, 57), 2.54),
    ("8. PONTOS DE TESTE", g(70, 102.5), 2.54),
    ("9. ENTRADA DA FONTE 5 V (borne)", g(34, 83), 2.54),
    ("Fonte de 5 V (2 fios) no J4. USB-C só para gravar; os dois podem ficar ligados juntos.\n"
     "Fonte invertida: D3 bloqueia. Fonte de 9 a 12 V: U6 desliga e a placa não liga.", g(34, 100), 1.27),
    ("Montar SÓ UM: R12 = 3,3 V (padrão) ou R13 = 5 V.\n"
     "Antes de usar 5 V, medir o TX do sensor: o ESP32-C3 não aceita 5 V.\n"
     "Se o TX for 5 V, montar R17 (10k) e trocar R7 por 5.1k.\n"
     "GPIO10: alto ou solto = sensor ligado; baixo = desligado.\n"
     "Ao desligar, pôr também GPIO5 em 0 (senão alimenta pelo RX).", g(6, 110), 1.27),
    ("Layout: U2 colado ao J1; D+/D- curtos, paralelos e com comprimento pareado.\n"
     "R1/R2: um resistor 5,1k independente por pino CC (nunca compartilhar).", g(6, 50), 1.27),
    ("Cobre de VO (tab) do U3 com área de dissipação + vias térmicas.\n"
     "U3 aceita no máximo 5,5 V na entrada: o U6 garante o limite.\n"
     "Somente MLCC (sem eletrolítico).", g(50, 36), 1.27),
    ("SEM CAPACITOR nas linhas UART: apenas R série 100R + USBLC6 (~3,5 pF).\n"
     "U4 e R7/R8 próximos de J2. VCC do sensor somente pela saída do filtro Pi.\n"
     "J2: ordem padrão DFRobot (1 VCC verm., 2 GND preto, 3 RX amarelo, 4 TX branco)\n"
     "  -> CONFIRMAR com multímetro no lote comprado antes do layout.", g(104, 49), 1.27),
    ("Antena na borda da PCB: keep-out de cobre em TODAS as camadas\n"
     "(zona já incluída no footprint MonitorNivel:ESP32-C3-WROOM-02).\n"
     "C3 e C10 colados ao pino 3V3 do U1. GPIO3 = pino RTC (wake-up de deep sleep).", g(34, 109), 1.27),
    ("GPIO8 e GPIO2: strapping, pull-up obrigatório; não ligar cargas ao GND.\n"
     "D1 controlado por firmware no GPIO7 (ativo alto).", g(100, 100), 1.27),
    ("R9 = 100R: serve para LED comum e para LED de painel com resistor interno.\n"
     "J3.1 aberto: o +3V3 não vai para o cabo. U5/R9/R18 perto de J3.", g(126, 77), 1.27),
]

# --------------------------------------------------------------------------
# Geração
# --------------------------------------------------------------------------

FONT = [Sym("font"), [Sym("size"), 1.27, 1.27]]


def effects(justify=None, hide=False, size=1.27, bold=False):
    f = [Sym("font"), [Sym("size"), size, size]]
    if bold:
        f.append(Sym("bold"))
    e = [Sym("effects"), f]
    if justify:
        e.append([Sym("justify")] + [Sym(j) for j in justify.split()])
    if hide:
        e.append(Sym("hide"))
    return e


def rot_vec(x, y, rot):
    """Converte vetor da lib (Y para cima) para coordenadas do esquemático
    (Y para baixo) e aplica rotação anti-horária (visual) de 'rot' graus."""
    y = -y
    a = math.radians(rot)
    c, s = round(math.cos(a)), round(math.sin(a))
    return (x * c + y * s, -x * s + y * c)


OUTWARD = {0: (-1, 0), 90: (0, 1), 180: (1, 0), 270: (0, -1)}  # direção "para fora" do pino


class Builder:
    def __init__(self):
        self.items = []
        self.lib_syms = {}
        self.pwr_count = 0
        self.netmap = {}  # (ref, pin) -> rede esperada

    def add_lib(self, lib_id):
        if lib_id not in self.lib_syms:
            self.lib_syms[lib_id] = resolve_symbol(lib_id)
        return self.lib_syms[lib_id]

    def place_symbol(self, ref, lib_id, value, at, rot=0, fp="", lcsc="", datasheet=None, props_override=None,
                     dnp=False, in_bom=True):
        sym = self.add_lib(lib_id)
        x0, y0 = at
        is_power = ref.startswith("#")
        node = [
            Sym("symbol"), [Sym("lib_id"), lib_id], [Sym("at"), x0, y0, rot], [Sym("unit"), 1],
            [Sym("in_bom"), Sym("no" if is_power or not in_bom else "yes")], [Sym("on_board"), Sym("yes")],
            [Sym("dnp"), Sym("yes" if dnp else "no")], [Sym("uuid"), uid("sym", ref)],
        ]
        lib_props = {p[1]: p for p in findall(sym, "property")}
        if datasheet is None:
            datasheet = lib_props.get("Datasheet", [None, None, "~"])[2]
        values = {"Reference": ref, "Value": value, "Footprint": fp, "Datasheet": datasheet}
        for i, key in enumerate(["Reference", "Value", "Footprint", "Datasheet"]):
            lp = lib_props.get(key)
            if lp:
                at_l = find(lp, "at")
                dx, dy = rot_vec(float(at_l[1]), float(at_l[2]), rot)
                eff = find(lp, "effects")
                just = find(eff, "justify")
                just_s = " ".join(str(j) for j in just[1:]) if just else None
                hidden = Sym("hide") in eff or key in ("Footprint", "Datasheet") or (is_power and key == "Reference")
            else:
                dx, dy, just_s, hidden = 0, 0, None, True
            if props_override and key in props_override:
                dx, dy, just_s = props_override[key]
            node.append([Sym("property"), key, values[key], [Sym("at"), x0 + dx, y0 + dy, 0],
                         effects(just_s, hidden)])
        if lcsc:
            node.append([Sym("property"), "LCSC", lcsc, [Sym("at"), x0, y0, 0], effects(hide=True)])
        for p in symbol_pins(sym):
            node.append([Sym("pin"), p["number"], [Sym("uuid"), uid("pin", ref, p["number"])]])
        node.append([Sym("instances"), [Sym("project"), PROJECT,
                     [Sym("path"), "/" + ROOT_UUID, [Sym("reference"), ref], [Sym("unit"), 1]]]])
        self.items.append(node)
        return sym

    def wire(self, a, b):
        self.items.append([Sym("wire"), [Sym("pts"), [Sym("xy"), a[0], a[1]], [Sym("xy"), b[0], b[1]]],
                           [Sym("stroke"), [Sym("width"), 0], [Sym("type"), Sym("default")]],
                           [Sym("uuid"), uid("wire", a, b)]])

    def label(self, net, at, direction):
        ang = {(-1, 0): 180, (1, 0): 0, (0, -1): 90, (0, 1): 270}[direction]
        just = "left bottom" if ang in (0, 90) else "right bottom"
        self.items.append([Sym("label"), net, [Sym("at"), at[0], at[1], ang], effects(just),
                           [Sym("uuid"), uid("label", net, at)]])

    def power(self, net, at, direction):
        lib_id = POWER_NETS[net]
        if net == "GND":
            rot = {(0, 1): 0, (1, 0): 90, (0, -1): 180, (-1, 0): 270}[direction]
        else:
            # trilhos positivos sempre "para cima" em pinos horizontais (mais legível)
            rot = {(0, -1): 0, (-1, 0): 0, (0, 1): 180, (1, 0): 0}[direction]
        self.pwr_count += 1
        ref = "#PWR%02d" % self.pwr_count
        self.place_symbol(ref, lib_id, net, at, rot)

    def no_connect(self, at):
        self.items.append([Sym("no_connect"), [Sym("at"), at[0], at[1]], [Sym("uuid"), uid("nc", at)]])

    def component(self, c):
        sym = self.place_symbol(c["ref"], c["lib"], c["value"], c["at"], 0, c.get("fp", ""), c.get("lcsc", ""),
                                datasheet=c.get("datasheet"), props_override=c.get("props"),
                                dnp=c.get("dnp", False), in_bom=c.get("in_bom", True))
        x0, y0 = c["at"]
        pins = symbol_pins(sym)
        numbers = {p["number"] for p in pins}
        missing = numbers - set(c["nets"])
        extra = set(c["nets"]) - numbers
        if missing or extra:
            raise SystemExit(f"{c['ref']}: pinos sem rede {sorted(missing)} / inexistentes {sorted(extra)}")
        done = {}
        for p in pins:
            net = c["nets"][p["number"]]
            self.netmap[(c["ref"], p["number"])] = net
            ex, ey = x0 + p["x"], y0 - p["y"]
            key = (round(ex, 3), round(ey, 3))
            if key in done:  # pinos empilhados no mesmo ponto
                if done[key] != net:
                    raise SystemExit(f"{c['ref']}: pinos empilhados com redes diferentes em {key}")
                continue
            done[key] = net
            if net is NC:
                self.no_connect((ex, ey))
                continue
            d = OUTWARD[p["ang"]]
            end = (ex + d[0] * G, ey + d[1] * G)
            self.wire((ex, ey), end)
            if net in POWER_NETS:
                self.power(net, end, d)
            else:
                self.label(net, end, d)

    def text(self, s, at, size):
        self.items.append([Sym("text"), s, [Sym("at"), at[0], at[1], 0],
                           effects("left bottom", size=size, bold=size > 2),
                           [Sym("uuid"), uid("text", s)]])

    def render(self):
        head = [
            Sym("kicad_sch"), [Sym("version"), Sym("20230121")], [Sym("generator"), Sym("eeschema")],
            [Sym("uuid"), ROOT_UUID], [Sym("paper"), "A3"],
            [Sym("title_block"),
             [Sym("title"), "Monitor de Nível de Água - V0"],
             [Sym("date"), "2026-12-27"],
             [Sym("rev"), "1.2"],
             [Sym("company"), "Monitor-Nivel-V0"],
             [Sym("comment"), 1, "ESP32-C3-WROOM-02 + A02YYUW (UART) + fonte 5 V no borne"],
             [Sym("comment"), 2, "Componentes somente no Top (JLCPCB Economic PCBA)"],
             [Sym("comment"), 3, "Gerado por hardware/kicad/tools/gen_schematic.py"]],
            [Sym("lib_symbols")] + list(self.lib_syms.values()),
        ]
        tail = [[Sym("sheet_instances"), [Sym("path"), "/", [Sym("page"), "1"]]]]
        return dump(head[:5] + head[5:] + self.items + tail) + "\n"


def main():
    b = Builder()
    for c in COMPONENTS:
        b.component(c)
    for s, at, size in TEXTS:
        b.text(s, at, size)

    with open(os.path.join(OUT_DIR, PROJECT + ".kicad_sch"), "w") as fh:
        fh.write(b.render())
    with open(os.path.join(OUT_DIR, LOCAL_LIB + ".kicad_sym"), "w") as fh:
        fh.write(local_library_text())
    with open(os.path.join(OUT_DIR, "sym-lib-table"), "w") as fh:
        fh.write('(sym_lib_table\n  (version 7)\n'
                 f'  (lib (name "{LOCAL_LIB}")(type "KiCad")(uri "${{KIPRJMOD}}/{LOCAL_LIB}.kicad_sym")'
                 '(options "")(descr "Símbolos locais do Monitor de Nível"))\n)\n')
    pro = os.path.join(OUT_DIR, PROJECT + ".kicad_pro")
    if not os.path.exists(pro):
        with open(pro, "w") as fh:
            json.dump({"meta": {"filename": PROJECT + ".kicad_pro", "version": 1},
                       "sheets": [[ROOT_UUID, ""]]}, fh, indent=2)
    # Mapa esperado de redes, usado por check_netlist.py
    with open(os.path.join(HERE, "expected_nets.json"), "w") as fh:
        nets = {}
        for (ref, pin), net in sorted(b.netmap.items()):
            if net is not None and not ref.startswith("#"):
                nets.setdefault(net, []).append(f"{ref}.{pin}")
        json.dump(nets, fh, indent=1, sort_keys=True)
    print(f"OK: {len(COMPONENTS)} componentes, {b.pwr_count} símbolos de alimentação")


if __name__ == "__main__":
    main()
