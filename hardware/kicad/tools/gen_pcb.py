#!/usr/bin/env python3
"""
Gerador da PCB (KiCad 7) do Monitor de Nível V0.

Lê a netlist exportada do esquemático (fonte da verdade das ligações), cria a
placa com contorno, furos de fixação, posicionamento dos componentes, zonas
(GND nas duas camadas, keep-out da antena), textos de serigrafia e regras de
projeto da JLCPCB. Opcionalmente importa o roteamento feito pelo Freerouting.

Precisa do módulo Python `pcbnew` (vem com o KiCad; no Ubuntu use
/usr/bin/python3) e do `kicad-cli` no PATH.

Uso (a partir da raiz do repositório):
    # só posiciona (sem trilhas)
    /usr/bin/python3 hardware/kicad/tools/gen_pcb.py --drc /tmp/drc.rpt
    # posiciona e reaproveita o roteamento salvo em tools/monitor_nivel_v0.ses
    /usr/bin/python3 hardware/kicad/tools/gen_pcb.py --ses hardware/kicad/tools/monitor_nivel_v0.ses
    # posiciona, roteia de novo com o Freerouting 1.9 e grava o .ses
    FREEROUTING_JAR=~/freerouting-1.9.0.jar /usr/bin/python3 hardware/kicad/tools/gen_pcb.py --route

O Freerouting roda em modo GUI; sem tela, o script usa xvfb-run. Assim como o esquemático, a PCB gerada passa a ser editada à mão
no KiCad: regenerar sobrescreve as edições manuais no .kicad_pcb.
"""
import argparse
import json
import math
import os
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from gen_schematic import parse, find, findall  # noqa: E402

# o fp-lib-table global do KiCad usa esta variável (fora da GUI ela não existe)
os.environ.setdefault("KICAD7_FOOTPRINT_DIR", "/usr/share/kicad/footprints")
import pcbnew  # noqa: E402

OUT_DIR = os.path.dirname(HERE)
PROJECT = "monitor_nivel_v0"
SCH = os.path.join(OUT_DIR, PROJECT + ".kicad_sch")
PCB = os.path.join(OUT_DIR, PROJECT + ".kicad_pcb")
PRO = os.path.join(OUT_DIR, PROJECT + ".kicad_pro")
KICAD_FP_DIR = os.environ["KICAD7_FOOTPRINT_DIR"]
LOCAL_FP_LIB = "MonitorNivel"
LOCAL_FP_DIR = os.path.join(OUT_DIR, LOCAL_FP_LIB + ".pretty")

# --------------------------------------------------------------------------
# Mecânica
# --------------------------------------------------------------------------
# Coordenadas da placa em mm, origem no canto superior esquerdo, Y para baixo.
# A placa é deslocada para (OX, OY) na folha do KiCad.
OX, OY = 100.0, 100.0
BOARD_W, BOARD_H = 66.0, 50.0
CORNER_R = 2.0
# Furos M3 (3,2 mm) a 3,5 mm das bordas. Ajustar à caixa hermética escolhida.
HOLES = [(3.5, 3.5), (BOARD_W - 3.5, 3.5), (3.5, BOARD_H - 3.5), (BOARD_W - 3.5, BOARD_H - 3.5)]

# --------------------------------------------------------------------------
# Posicionamento: ref -> (x, y, rotação em graus). Tudo no Top Layer.
# --------------------------------------------------------------------------
U1_X, U1_Y = 40.0, 13.4  # antena (topo do módulo) a 0,3 mm da borda superior
PLACEMENT = {
    # Núcleo MCU: antena na borda superior, keep-out total sob ela
    "U1": (U1_X, U1_Y, 0),
    "C3": (27.5, 7.7, 180),  # colado ao pino 3V3 (1)
    "C10": (27.5, 9.8, 180),  # reserva local para os picos de Wi-Fi
    # Reset (EN) e boot/strapping, à esquerda do módulo
    "SW1": (14.5, 8.6, 0),
    "R3": (22.6, 7.3, 0),
    "C9": (22.6, 9.7, 180),
    "SW2": (14.5, 17.0, 0),
    "R4": (26.6, 16.8, 0),
    "R5": (26.6, 18.5, 0),
    "R10": (26.6, 14.9, 180),
    "D1": (23.4, 14.9, 0),
    # Filtro Pi + sensor A02YYUW (J2 na borda esquerda, U4/R7/R8 colados)
    "J2": (5.2, 25.0, 90),
    "U4": (11.5, 23.0, 0),
    "R7": (15.2, 22.05, 180),
    "R8": (15.2, 23.95, 180),
    "C4": (11.2, 28.0, 0),
    "C2": (11.2, 29.8, 0),
    "C8": (11.2, 31.8, 0),
    "FB1": (15.0, 31.8, 180),
    "R17": (18.6, 22.05, 0),  # divisor do TX em 5 V (não montado)
    # Seleção 3,3/5 V e chave do sensor, à direita do FB1
    "Q1": (19.6, 31.8, 180),
    "R12": (24.4, 28.6, 180),
    "R13": (24.4, 30.4, 180),
    "C11": (24.4, 32.4, 180),
    "R14": (24.4, 34.2, 180),
    "R15": (20.4, 35.4, 270),
    "Q2": (28.8, 33.6, 180),
    "R16": (32.6, 33.6, 90),
    # Conversor de 3,3 V: C1/C12 colados à entrada, L1 e C13 ao SW, FB longe do L1
    "U3": (27.9, 42.0, 180),
    "C1": (29.95, 41.5, 90),
    "C12": (31.7, 41.65, 90),
    "C13": (25.3, 41.92, 90),
    "L1": (21.6, 41.2, 180),
    "C6": (17.0, 40.2, 180),
    "C7": (17.0, 42.4, 180),
    "C15": (17.0, 44.6, 180),
    "C14": (25.9, 45.0, 270),
    "R20": (27.6, 45.0, 270),
    "R19": (29.2, 45.0, 90),
    # USB-C na borda inferior + ESD colado ao conector
    "J1": (45.0, BOARD_H - 3.15, 0),
    "U2": (45.0, 35.6, 270),
    "R1": (39.8, 39.4, 90),
    "R2": (50.2, 39.4, 90),
    # Fonte de 5 a 12 V: borne na borda inferior, com os fios saindo para baixo
    "J4": (52.9, 45.0, 0),
    "F2": (53.6, 38.4, 90),
    "D3": (49.9, 36.0, 0),
    "F1": (36.0, 45.8, 0),
    "D2": (36.6, 42.4, 0),
    "D4": (38.3, 35.6, 0),
    "C5": (33.6, 38.2, 90),
    # Opção de sensor em 5 V (não montada)
    "U6": (39.3, 31.2, 0),
    "C16": (35.2, 31.5, 90),
    # Strapping do GPIO2, pull-up do botão e interface da tampa (J3 à direita)
    "R11": (52.4, 10.4, 180),
    "R6": (52.4, 11.9, 180),
    "U5": (54.2, 25.5, 0),
    "R18": (53.06, 21.8, 270),
    "R9": (53.06, 29.2, 90),
    "J3": (61.2, 25.5, 90),
    # Pontos de teste: UART0 + GND juntos (console de reserva)
    "TP1": (37.2, 39.2, 0),
    "TP2": (24.6, 37.6, 0),
    "TP3": (60.2, 10.0, 0),
    "TP5": (60.2, 12.8, 0),
    "TP6": (60.2, 15.6, 0),
    "TP4": (8.3, 6.75, 0),
}

# --------------------------------------------------------------------------
# Regras de projeto (capacidades JLCPCB 2 camadas, com margem)
# --------------------------------------------------------------------------
NETCLASSES = {
    # nome: (largura da trilha, folga, via diâmetro, via furo, redes)
    "Default": (0.25, 0.2, 0.6, 0.3, []),
    "Power": (0.5, 0.2, 0.8, 0.4, ["VBUS", "+5V", "+3V3", "VSENS", "SENS_SRC", "SENS_SW",
                                      "VIN_EXT", "VIN_F", "VIN_OR", "USB_5V", "BUCK_SW"]),
    "GND": (0.4, 0.2, 0.6, 0.3, ["GND"]),
    # USB FS (12 Mbit/s): 0,2 mm para passar entre os pads de 0,5 mm do USB-C
    "USB": (0.2, 0.15, 0.6, 0.3, ["USB_DP", "USB_DN"]),
}

# Regras extras de DRC (arquivo .kicad_dru do projeto)
DRU = """(version 1)
# Gerado por tools/gen_pcb.py

(rule "Furo minimo JLCPCB 2 camadas"
  (constraint hole_size (min 0.3mm)))

(rule "Cobre a 0,4 mm da borda"
  (constraint edge_clearance (min 0.4mm)))
"""

# Saída do conversor: cobre de +3V3 no Top ligando L1, C6, C7 e C15
OUT_3V3 = (17.5, 37.1, 20.9, 46.0)

SILK_LABELS = [
    # (texto, x, y, rotação, tamanho)
    ("Monitor-Nivel-V0 Rev1.3", 38.0, 24.6, 0, 1.0),
    ("J1 USB", 45.0, 40.4, 0, 0.8),
    ("J4 FONTE", 60.2, 38.0, 0, 0.8),
    ("+ 5-12V", 52.3, 41.1, 0, 0.8),
    ("GND", 56.6, 41.1, 0, 0.8),
    ("SW1 RST", 14.5, 5.0, 0, 0.8),
    ("SW2 BOOT", 14.5, 13.2, 0, 0.8),
    # J2: nomes do lado do sensor (chicote DFRobot), pino 1 embaixo
    ("J2 A02YYUW", 5.6, 34.6, 0, 0.8),
    ("1VCC 2GND 3RX 4TX", 6.8, 36.0, 0, 0.8),
    ("J3 TAMPA", 59.2, 32.6, 0, 0.8),
    ("1 NC 2 LED", 59.2, 34.0, 0, 0.8),
    ("3 BTN 4 GND", 59.2, 35.4, 0, 0.8),
    ("SENSOR", 28.6, 27.2, 0, 0.8),
    ("3V3", 27.2, 28.6, 0, 0.8),
    ("5V", 27.2, 30.4, 0, 0.8),
    # Pontos de teste
    ("VIN", 35.6, 40.6, 0, 0.8),
    ("3V3", 22.4, 36.6, 0, 0.8),
    ("GND", 57.7, 10.0, 0, 0.8),
    ("TX0", 57.7, 12.8, 0, 0.8),
    ("RX0", 57.7, 15.6, 0, 0.8),
    ("EN", 8.3, 8.4, 0, 0.8),
]

# Posição absoluta das referências onde a padrão (acima do componente)
# colide com vizinhos: ref -> (x, y, rotação). None = esconder (o rótulo
# de SILK_LABELS já identifica o componente).
REF_POS = {
    "TP1": None, "TP2": None, "TP3": None, "TP4": None, "TP5": None, "TP6": None,
    "J1": None, "J2": None, "J3": None, "SW1": None, "SW2": None,
    "R4": (24.2, 16.8, 0), "R5": (24.2, 18.5, 0), "R10": (26.6, 13.6, 0),
    "R11": (55.0, 10.4, 0), "R6": (55.0, 12.0, 0),
    "R7": (15.2, 20.9, 0), "R8": (15.2, 25.1, 0),
    "C4": (13.6, 28.0, 0), "C2": (13.6, 29.8, 0), "C8": (11.2, 33.3, 0), "FB1": (15.0, 33.2, 0),
    "R12": (24.4, 27.4, 0), "R13": (21.6, 29.5, 0), "C11": (27.0, 32.0, 0), "R14": (24.4, 35.4, 0),
    "R15": (18.7, 36.0, 0), "R16": (32.4, 31.5, 90), "U2": (42.4, 36.6, 0), "Q1": (18.0, 29.5, 0), "R17": (18.6, 20.9, 0),
    "C3": (27.5, 6.4, 0), "C10": (27.5, 11.2, 0),
    "C6": (14.0, 40.2, 0), "C7": (14.0, 42.4, 0), "C15": (13.8, 44.6, 0),
    "R9": (54.7, 29.2, 90), "R18": (54.7, 21.8, 90), "U5": (55.4, 28.0, 0),
    "R1": (41.2, 39.4, 90), "R2": (48.8, 39.4, 90),
    "J4": None, "F2": (55.4, 38.4, 90), "D3": (49.9, 34.3, 0), "D2": (37.4, 40.9, 0), "D4": (38.6, 37.9, 0),
    "C5": (31.4, 38.4, 90), "C1": (29.1, 39.2, 90), "C12": (31.9, 44.1, 90), "U3": (27.2, 40.2, 180), "L1": (21.6, 44.4, 0),
    "C13": (25.2, 39.4, 90), "C14": (23.9, 45.4, 90), "R20": (27.6, 46.9, 90), "R19": (31.1, 45.4, 90),
    "U6": (39.3, 28.2, 0), "C16": (35.2, 29.2, 90),
}


# --------------------------------------------------------------------------
# Footprint local: ESP32-C3-WROOM-02 com vias do EPAD em 0,3 mm
# --------------------------------------------------------------------------
# O footprint padrão do KiCad 7 tem 15 vias de 0,2 mm no EPAD, abaixo do furo
# mínimo da JLCPCB em placas de 2 camadas (0,3 mm). Esta cópia troca por uma
# grade 3×3 de vias 0,3/0,6 mm e mantém o resto (pads, keep-out da antena).
EPAD_VIAS = [(x, y) for y in (-0.7, 0.2, 1.1) for x in (0.06, 0.96, 1.86)]


def make_local_footprints():
    src = os.path.join(KICAD_FP_DIR, "RF_Module.pretty", "ESP32-C3-WROOM-02.kicad_mod")
    text = open(src).read()
    lines = [ln for ln in text.splitlines() if not re.match(r'\s*\(pad "19" thru_hole', ln)]
    out = []
    for ln in lines:
        if re.match(r'\s*\(pad "19" smd rect', ln):
            for x, y in EPAD_VIAS:
                out.append(f'  (pad "19" thru_hole circle (at {x:g} {y:g}) (size 0.6 0.6) (drill 0.3) '
                           '(property pad_prop_heatsink) (layers "*.Cu" "F.Mask") (zone_connect 2))')
        out.append(ln)
    text = "\n".join(out) + "\n"
    text = text.replace('(descr "RF Module,', '(descr "EPAD com vias 0,3 mm (JLCPCB 2 camadas). RF Module,', 1)
    os.makedirs(LOCAL_FP_DIR, exist_ok=True)
    with open(os.path.join(LOCAL_FP_DIR, "ESP32-C3-WROOM-02.kicad_mod"), "w") as fh:
        fh.write(text)
    with open(os.path.join(OUT_DIR, "fp-lib-table"), "w") as fh:
        fh.write('(fp_lib_table\n  (version 7)\n'
                 f'  (lib (name "{LOCAL_FP_LIB}")(type "KiCad")(uri "${{KIPRJMOD}}/{LOCAL_FP_LIB}.pretty")'
                 '(options "")(descr "Footprints locais do Monitor de Nível"))\n)\n')


# --------------------------------------------------------------------------
# Netlist
# --------------------------------------------------------------------------


def read_netlist():
    with tempfile.TemporaryDirectory() as tmp:
        path = os.path.join(tmp, "net.net")
        subprocess.run(["kicad-cli", "sch", "export", "netlist", "-o", path, SCH],
                       check=True, stdout=subprocess.DEVNULL)
        tree = parse(open(path).read())[0]
    comps = {}
    for c in findall(find(tree, "components"), "comp"):
        ref = find(c, "ref")[1]
        # "dnp" e "exclude_from_bom" vêm sem valor
        props = {find(p, "name")[1]: (find(p, "value") or ["", ""])[1] for p in findall(c, "property")}
        comps[ref] = dict(
            value=find(c, "value")[1],
            footprint=find(c, "footprint")[1],
            lcsc=props.get("LCSC", ""),
            dnp="dnp" in props,
            in_bom="exclude_from_bom" not in props,
            sheetfile=props.get("Sheetfile", ""),
            path=find(find(c, "sheetpath"), "tstamps")[1] + find(c, "tstamps")[1],
        )
    nets = {}
    for n in findall(find(tree, "nets"), "net"):
        nets[find(n, "name")[1]] = [(find(x, "ref")[1], find(x, "pin")[1]) for x in findall(n, "node")]
    return comps, nets


# --------------------------------------------------------------------------
# Construção da placa
# --------------------------------------------------------------------------


def P(x, y):
    return pcbnew.VECTOR2I(pcbnew.FromMM(OX + x), pcbnew.FromMM(OY + y))


def fp_lib_dir(lib):
    return LOCAL_FP_DIR if lib == LOCAL_FP_LIB else os.path.join(KICAD_FP_DIR, lib + ".pretty")


def trim_silk_outside(fp):
    """Remove linhas de serigrafia do footprint que saem da placa (o USB-C
    passa 0,5 mm da borda para o plugue encaixar até o fim)."""
    m = 0.15
    for item in list(fp.GraphicalItems()):
        if item.GetLayer() != pcbnew.F_SilkS or not isinstance(item, pcbnew.FP_SHAPE):
            continue
        for pt in (item.GetStart(), item.GetEnd()):
            x, y = pcbnew.ToMM(pt.x) - OX, pcbnew.ToMM(pt.y) - OY
            if not (m <= x <= BOARD_W - m and m <= y <= BOARD_H - m):
                fp.Remove(item)
                break


def add_outline(board):
    w, h, r = BOARD_W, BOARD_H, CORNER_R
    segs = [((r, 0), (w - r, 0)), ((w, r), (w, h - r)), ((w - r, h), (r, h)), ((0, h - r), (0, r))]
    for a, b in segs:
        s = pcbnew.PCB_SHAPE(board)
        s.SetShape(pcbnew.SHAPE_T_SEGMENT)
        s.SetStart(P(*a))
        s.SetEnd(P(*b))
        s.SetLayer(pcbnew.Edge_Cuts)
        s.SetWidth(pcbnew.FromMM(0.1))
        board.Add(s)
    for cx, cy, sx, sy in ((r, r, 0, r), (w - r, r, w - r, 0), (w - r, h - r, w, h - r), (r, h - r, r, h)):
        s = pcbnew.PCB_SHAPE(board)
        s.SetShape(pcbnew.SHAPE_T_ARC)
        s.SetCenter(P(cx, cy))
        s.SetStart(P(sx, sy))
        s.SetArcAngleAndEnd(pcbnew.EDA_ANGLE(90, pcbnew.DEGREES_T), True)
        s.SetLayer(pcbnew.Edge_Cuts)
        s.SetWidth(pcbnew.FromMM(0.1))
        board.Add(s)


def add_text(board, text, x, y, rot=0, size=1.0, layer=pcbnew.F_SilkS):
    t = pcbnew.PCB_TEXT(board)
    t.SetText(text)
    t.SetPosition(P(x, y))
    t.SetLayer(layer)
    t.SetTextSize(pcbnew.VECTOR2I(pcbnew.FromMM(size), pcbnew.FromMM(size)))
    t.SetTextThickness(pcbnew.FromMM(0.15 if size >= 1 else 0.12))
    t.SetTextAngle(pcbnew.EDA_ANGLE(rot, pcbnew.DEGREES_T))
    t.SetHorizJustify(pcbnew.GR_TEXT_H_ALIGN_CENTER)
    board.Add(t)
    return t


def rect_poly(x0, y0, x1, y1):
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def add_zone(board, net, layer, pts, name="", priority=0, rule_area=False):
    z = pcbnew.ZONE(board)
    if isinstance(layer, pcbnew.LSET):
        z.SetLayerSet(layer)
    else:
        z.SetLayer(layer)
    ol = z.Outline()
    ol.NewOutline()
    for x, y in pts:
        ol.Append(pcbnew.FromMM(OX + x), pcbnew.FromMM(OY + y))
    if net is not None:
        z.SetNet(net)
    z.SetZoneName(name)
    z.SetAssignedPriority(priority)
    if rule_area:
        z.SetIsRuleArea(True)
        z.SetDoNotAllowCopperPour(True)
        z.SetDoNotAllowTracks(True)
        z.SetDoNotAllowVias(True)
        z.SetDoNotAllowPads(True)
        z.SetDoNotAllowFootprints(False)
    else:
        z.SetMinThickness(pcbnew.FromMM(0.2))
        z.SetLocalClearance(pcbnew.FromMM(0.3))
        z.SetThermalReliefGap(pcbnew.FromMM(0.3))
        z.SetThermalReliefSpokeWidth(pcbnew.FromMM(0.4))
        z.SetPadConnection(pcbnew.ZONE_CONNECTION_THERMAL)
        z.SetIslandRemovalMode(pcbnew.ISLAND_REMOVAL_MODE_ALWAYS)
    board.Add(z)
    return z


def setup_rules(board):
    ds = board.GetDesignSettings()
    ds.SetCopperLayerCount(2)
    ds.SetBoardThickness(pcbnew.FromMM(1.6))
    ds.m_MinClearance = pcbnew.FromMM(0.15)
    ds.m_TrackMinWidth = pcbnew.FromMM(0.15)
    ds.m_ViasMinSize = pcbnew.FromMM(0.5)
    ds.m_ViasMinAnnularWidth = pcbnew.FromMM(0.13)
    ds.m_MinThroughDrill = pcbnew.FromMM(0.3)
    ds.m_HoleClearance = pcbnew.FromMM(0.25)
    ds.m_HoleToHoleMin = pcbnew.FromMM(0.25)
    ds.m_CopperEdgeClearance = pcbnew.FromMM(0.4)
    ds.m_SilkClearance = pcbnew.FromMM(0.0)
    ds.m_MinSilkTextHeight = pcbnew.FromMM(0.8)
    ds.m_MinSilkTextThickness = pcbnew.FromMM(0.12)


def write_project_rules():
    """Classes de rede e regras no .kicad_pro (o KiCad 7 guarda ali)."""
    pro = json.load(open(PRO))
    classes, patterns = [], []
    for name, (tw, cl, vd, vh, nets) in NETCLASSES.items():
        classes.append({
            "name": name, "clearance": cl, "track_width": tw, "via_diameter": vd, "via_drill": vh,
            "microvia_diameter": 0.3, "microvia_drill": 0.1, "diff_pair_gap": 0.25,
            "diff_pair_via_gap": 0.25, "diff_pair_width": 0.2, "line_style": 0, "pcb_color": "rgba(0, 0, 0, 0.000)",
            "schematic_color": "rgba(0, 0, 0, 0.000)", "wire_width": 6, "bus_width": 12,
        })
        # redes de rótulo local ganham o prefixo "/" na netlist
        patterns += [{"netclass": name, "pattern": p} for n in nets for p in (n, "/" + n)]
    pro["net_settings"] = {"classes": classes, "meta": {"version": 3}, "net_colors": None,
                           "netclass_assignments": None, "netclass_patterns": patterns}
    pro.setdefault("libraries", {"pinned_footprint_libs": [], "pinned_symbol_libs": []})
    with open(PRO, "w") as fh:
        json.dump(pro, fh, indent=2)
        fh.write("\n")
    with open(os.path.join(OUT_DIR, PROJECT + ".kicad_dru"), "w") as fh:
        fh.write(DRU)


def build():
    make_local_footprints()
    comps, nets = read_netlist()
    missing = set(comps) - set(PLACEMENT)
    if missing:
        sys.exit(f"sem posição: {sorted(missing)}")

    board = pcbnew.NewBoard(PCB)
    setup_rules(board)
    tb = board.GetTitleBlock()
    tb.SetTitle("Monitor de Nível de Água V0")
    tb.SetRevision("1.3")
    tb.SetCompany("Monitor de Nível")
    tb.SetComment(0, "PCB 2 camadas, 1,6 mm, HASL sem chumbo")
    tb.SetComment(1, "SMD somente no Top Layer (JLCPCB Economic PCBA)")
    tb.SetComment(2, "Gerado por hardware/kicad/tools/gen_pcb.py")

    netinfo = {}
    for name in sorted(nets):
        ni = pcbnew.NETINFO_ITEM(board, name)
        board.Add(ni)
        netinfo[name] = ni
    pin_net = {(r, p): n for n, nodes in nets.items() for r, p in nodes}

    for ref in sorted(comps):
        c = comps[ref]
        lib, name = c["footprint"].split(":")
        fp = pcbnew.FootprintLoad(fp_lib_dir(lib), name)
        if fp is None:
            sys.exit(f"footprint não encontrado: {c['footprint']}")
        fp.SetFPID(pcbnew.LIB_ID(lib, name))
        fp.SetReference(ref)
        fp.SetValue(c["value"])
        fp.SetPath(pcbnew.KIID_PATH(c["path"]))
        fp.SetProperty("Sheetfile", c["sheetfile"])
        fp.SetProperty("Sheetname", "")
        if c["lcsc"]:
            fp.SetProperty("LCSC", c["lcsc"])
        x, y, rot = PLACEMENT[ref]
        board.Add(fp)
        fp.SetPosition(P(x, y))
        fp.SetOrientationDegrees(rot)
        for pad in fp.Pads():
            n = pin_net.get((ref, pad.GetNumber()))
            if n:
                pad.SetNet(netinfo[n])
        # Referência: fonte pequena (0,8 mm) para caber na placa
        rt = fp.Reference()
        rt.SetTextSize(pcbnew.VECTOR2I(pcbnew.FromMM(0.8), pcbnew.FromMM(0.8)))
        rt.SetTextThickness(pcbnew.FromMM(0.12))
        if ref in REF_POS:
            if REF_POS[ref] is None:
                rt.SetVisible(False)
            else:
                rx, ry, rrot = REF_POS[ref]
                rt.SetPosition(P(rx, ry))
                rt.SetTextAngle(pcbnew.EDA_ANGLE(rrot, pcbnew.DEGREES_T))
        if c["dnp"] or not c["in_bom"]:
            fp.SetAttributes(fp.GetAttributes() | pcbnew.FP_EXCLUDE_FROM_BOM | pcbnew.FP_EXCLUDE_FROM_POS_FILES)
        if ref == "J1":
            # blindagem ligada direto ao GND (sem alívio térmico) e serigrafia
            # cortada na borda: única diferença em relação à biblioteca
            fp.SetZoneConnection(pcbnew.ZONE_CONNECTION_FULL)
            trim_silk_outside(fp)

    for i, (hx, hy) in enumerate(HOLES, 1):
        fp = pcbnew.FootprintLoad(fp_lib_dir("MountingHole"), "MountingHole_3.2mm_M3")
        fp.SetFPID(pcbnew.LIB_ID("MountingHole", "MountingHole_3.2mm_M3"))
        fp.SetReference(f"H{i}")
        fp.SetValue("M3")
        fp.Reference().SetVisible(False)
        board.Add(fp)
        fp.SetPosition(P(hx, hy))

    add_outline(board)

    # Keep-out da antena em nível de placa (redundante com o do footprint,
    # mas fica visível e independe de troca de footprint): todas as camadas,
    # do topo do módulo até 6,85 mm acima dos pads, ±14,25 mm do centro.
    ko_y1 = U1_Y - 6.85
    cu = pcbnew.LSET()
    cu.AddLayer(pcbnew.F_Cu)
    cu.AddLayer(pcbnew.B_Cu)
    add_zone(board, None, cu,
             rect_poly(U1_X - 14.25, -1.0, U1_X + 14.25, ko_y1), name="ANTENA_KEEPOUT", rule_area=True)
    # Sob o corpo do módulo (entre as fileiras de pads): sem trilhas e sem vias
    # em nenhuma camada, para manter o GND contínuo sob o ESP32-C3. O cobre
    # de GND (zonas) continua permitido.
    under = add_zone(board, None, cu, rect_poly(U1_X - 7.9, ko_y1, U1_X + 7.9, U1_Y + 6.9),
                     name="U1_SEM_TRILHAS", rule_area=True)
    under.SetDoNotAllowCopperPour(False)
    under.SetDoNotAllowPads(False)
    # Sob o corpo metálico do USB-C (Top), dos pinos-guia até a frente: sem
    # trilhas e sem vias. A carcaça é GND e encosta na máscara; um risco na
    # máscara não pode virar curto com VBUS. A faixa logo atrás dos pads fica
    # livre para o cruzamento D+/D- (A6/B6 e A7/B7).
    jx, jy, _ = PLACEMENT["J1"]
    fcu = pcbnew.LSET()
    fcu.AddLayer(pcbnew.F_Cu)
    shell = add_zone(board, None, fcu, rect_poly(jx - 4.9, jy - 1.9, jx + 4.9, BOARD_H + 1),
                     name="J1_SEM_TRILHAS", rule_area=True)
    shell.SetDoNotAllowCopperPour(False)
    shell.SetDoNotAllowPads(False)
    # GND nas duas camadas
    gnd = netinfo["GND"]
    outline = rect_poly(0, 0, BOARD_W, BOARD_H)
    add_zone(board, gnd, pcbnew.B_Cu, outline, name="GND_B")
    add_zone(board, gnd, pcbnew.F_Cu, outline, name="GND_F")
    # Saída do conversor no Top, prioridade maior
    out = add_zone(board, netinfo["+3V3"], pcbnew.F_Cu, rect_poly(*OUT_3V3), name="SAIDA_3V3", priority=1)
    out.SetPadConnection(pcbnew.ZONE_CONNECTION_FULL)

    for text, x, y, rot, size in SILK_LABELS:
        add_text(board, text, x, y, rot, size)
    return board


# --------------------------------------------------------------------------
# Roteamento (Freerouting via Specctra DSN/SES)
# --------------------------------------------------------------------------


def pad_xy(board, ref, num):
    p = next(p for p in board.FindFootprintByReference(ref).Pads() if p.GetNumber() == num)
    return pcbnew.ToMM(p.GetPosition().x) - OX, pcbnew.ToMM(p.GetPosition().y) - OY


def add_track(board, net, pts, width, layer=pcbnew.F_Cu):
    for a, b in zip(pts, pts[1:]):
        t = pcbnew.PCB_TRACK(board)
        t.SetStart(P(*a))
        t.SetEnd(P(*b))
        t.SetWidth(pcbnew.FromMM(width))
        t.SetLayer(layer)
        t.SetNet(net)
        t.SetLocked(True)
        board.Add(t)


def add_via(board, net, xy, size=0.6, drill=0.3):
    v = pcbnew.PCB_VIA(board)
    v.SetPosition(P(*xy))
    v.SetWidth(pcbnew.FromMM(size))
    v.SetDrill(pcbnew.FromMM(drill))
    v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
    v.SetNet(net)
    v.SetLocked(True)
    board.Add(v)


def preroute_usb(board):
    """Par USB (D+/D-) roteado à mão no Top, paralelo e curto:
    J1 → U2 (USBLC6, flow-through) → U1 (GPIO19/GPIO18).

    No USB-C, B7 (D-) e A6 (D+) ficam entre o par do outro lado; A7 desce
    para uma via atrás dos pads e volta ao Top entre as trilhas, longe da
    carcaça. O GND (pino 2) e o VBUS (pino 5) do U2 ficam presos entre as
    trilhas e saem por vias."""
    nets = board.GetNetsByName()
    dn, dp = nets["/USB_DN"], nets["/USB_DP"]
    w = NETCLASSES["USB"][0]
    b7, a7 = pad_xy(board, "J1", "B7"), pad_xy(board, "J1", "A7")
    a6, b6 = pad_xy(board, "J1", "A6"), pad_xy(board, "J1", "B6")
    u2 = {n: pad_xy(board, "U2", n) for n in "123456"}
    u1_dn, u1_dp = pad_xy(board, "U1", "13"), pad_xy(board, "U1", "14")
    xn, xp = u2["4"][0], u2["6"][0]  # colunas do D- e do D+ no U2
    yj = a6[1] - 1.5  # linha de junção logo acima dos pads do USB-C
    # J1 → U2
    add_track(board, dn, [b7, (b7[0], yj), (xn, yj - abs(xn - b7[0])), u2["4"]], w)
    add_track(board, dp, [a6, (a6[0], yj), (b6[0], yj)], w)
    add_track(board, dp, [b6, (b6[0], yj), (xp, yj - abs(xp - b6[0])), u2["6"]], w)
    v1 = (a7[0], a7[1] + 1.5)
    v2 = ((xn + xp) / 2, yj - 1.5)
    add_track(board, dn, [a7, v1], w)
    add_via(board, dn, v1)
    add_track(board, dn, [v1, (v2[0] + 0.25, v1[1] - 0.25), (v2[0] + 0.25, v2[1] + 0.25), v2], w, pcbnew.B_Cu)
    add_via(board, dn, v2)
    add_track(board, dn, [v2, (xn, v2[1])], w)
    # flow-through sob o U2 (1↔6 e 3↔4 são o mesmo nó no USBLC6)
    add_track(board, dn, [u2["4"], u2["3"]], w)
    add_track(board, dp, [u2["6"], u2["1"]], w)
    # CC1 → R1 e CC2 → R2 por cima, deixando espaço para as vias do VBUS
    (ax, ay), (rx, ry) = pad_xy(board, "J1", "A5"), pad_xy(board, "R1", "1")
    add_track(board, nets["/CC1"], [(ax, ay), (ax, ry + 1.525), (ax - 0.4, ry + 1.125), (ax - 0.4, ry + 0.775),
                                    (ax - 1.175, ry), (rx, ry)], w)
    b5, r2 = pad_xy(board, "J1", "B5"), pad_xy(board, "R2", "1")
    add_track(board, nets["/CC2"], [b5, (b5[0], r2[1] + 0.8), (b5[0] + 0.8, r2[1]), r2], w)
    # VBUS (pino 5) e GND (pino 2) do U2 por vias
    v5 = (u2["5"][0], u2["5"][1] + 1.45)
    add_track(board, nets["/USB_5V"], [u2["5"], v5], 0.3)
    add_via(board, nets["/USB_5V"], v5)
    v_gnd = (u2["2"][0], u2["2"][1] - 1.15)
    add_track(board, nets["GND"], [u2["2"], v_gnd], 0.3)
    add_via(board, nets["GND"], v_gnd)
    # U2 → U1: sobe pela direita do módulo, D+ por fora (pino 14 fica acima).
    # A folga até os pads deixa espaço para as vias de IO10, RXD0 e TXD0.
    xdn, xdp = U1_X + 11.1, U1_X + 11.9
    y0 = u2["3"][1] - 1.25
    c = xn + y0  # diagonal x + y = c
    add_track(board, dn, [u2["3"], (xn, y0), (xdn, c - xdn), (xdn, u1_dn[1] + 0.5),
                          (xdn - 0.5, u1_dn[1]), u1_dn], w)
    c2 = c + 0.8 * math.sqrt(2)
    add_track(board, dp, [u2["1"], (xp, c2 - xp), (xdp, c2 - xdp), (xdp, u1_dp[1] + 0.5),
                          (xdp - 0.5, u1_dp[1]), u1_dp], w)


def preroute_tampa(board):
    """J3 → U5 em linha reta (o surto passa pelo USBLC6 antes de chegar aos
    resistores), com GND e +3V3 do U5 em vias coladas aos pinos."""
    nets = board.GetNetsByName()
    u5 = {n: pad_xy(board, "U5", n) for n in "123456"}
    for net, inner, outer, j3 in (("/BTN_IN", "1", "6", "3"), ("/LED_OUT", "3", "4", "2")):
        jx, jy = pad_xy(board, "J3", j3)
        x, y = u5[outer]
        dy = jy - y
        add_track(board, nets[net], [u5[inner], u5[outer], (x + 1.2, y), (x + 1.2 + abs(dy), jy), (jx, jy)], 0.25)
    x, y = u5["2"]
    add_track(board, nets["GND"], [(x, y), (x + 1.0, y)], 0.4)
    add_via(board, nets["GND"], (x + 1.0, y))
    x, y = u5["5"]
    add_track(board, nets["+3V3"], [(x, y), (x + 1.3, y)], 0.4)
    add_via(board, nets["+3V3"], (x + 1.3, y))


def preroute_power(board):
    """Entrada e conversor: laços curtos e largos, como pede o layout do TPS62933."""
    nets = board.GetNetsByName()
    vin, v5, usb, gnd = nets["/VIN_OR"], nets["+5V"], nets["/USB_5V"], nets["GND"]

    def pad(ref, num):
        return pad_xy(board, ref, num)

    # VBUS → F1 por fora do D2; F1 → D2; U2 → D2 pelo Bottom
    a4, f1 = pad("J1", "A4"), pad("F1", "1")
    add_track(board, nets["VBUS"], [a4, (a4[0], 41.9), (a4[0] - 0.7, 41.2), (40.9, 41.2), (39.45, 42.65), (39.45, 47.0),
                                    (38.95, 47.5), (f1[0] + 0.7, 47.5), (f1[0], 46.8), f1], 0.5)
    a, f2 = pad("D2", "2"), pad("F1", "2")
    v = (37.4, 44.1)
    add_track(board, usb, [a, (a[0], v[1] - (a[0] - v[0])), v, f2], 0.5)
    u2 = pad("U2", "5")
    y = u2[1] + 1.45  # via do preroute_usb
    add_track(board, usb, [(u2[0], y), (v[0] + v[1] - y, y), v], 0.5, pcbnew.B_Cu)
    add_via(board, usb, v, 0.8, 0.4)

    # D3 → D4 → C5 → D2 → C12 → C1 → U3
    k3, k4, k2, c5 = pad("D3", "1"), pad("D4", "1"), pad("D2", "1"), pad("C5", "1")
    v1, v2 = (47.1, k3[1]), (34.3, 36.0)
    add_track(board, vin, [k3, v1], 0.5)
    add_track(board, vin, [v1, v2], 0.5, pcbnew.B_Cu)
    for q in (v1, v2):
        add_via(board, vin, q, 0.8, 0.4)
    add_track(board, vin, [v2, (k4[0], v2[1])], 0.5)
    add_track(board, vin, [k4, (k4[0], 37.0), (k2[0], 37.0 + k4[0] - k2[0]), k2], 0.8)
    add_track(board, vin, [c5, (k2[0], c5[1])], 0.5)
    c12, c1, p3 = pad("C12", "1"), pad("C1", "1"), pad("U3", "3")
    add_track(board, vin, [k2, c12, c1], 0.8)
    add_track(board, vin, [c1, (c1[0] - 0.35, p3[1]), p3], 0.3)
    # GND do U3 até o C1 e duas vias ao plano
    p4, g1 = pad("U3", "4"), pad("C1", "2")
    add_track(board, gnd, [p4, (g1[0] - 0.4, p4[1]), g1], 0.3)
    for q in ((28.6, 40.3), (30.8, 39.5)):
        add_via(board, gnd, q)
    add_track(board, gnd, [p4, (28.6, 40.3)], 0.3)
    add_track(board, gnd, [g1, (30.8, 39.5)], 0.4)

    # SW → C13 → L1 e bootstrap
    sw, bst = nets["/BUCK_SW"], nets["/BUCK_BST"]
    p5, p6 = pad("U3", "5"), pad("U3", "6")
    l1 = max((pad("L1", n) for n in "12"))
    b1, b2 = pad("C13", "1"), pad("C13", "2")
    add_track(board, sw, [p5, (b2[0] + 0.1, p5[1])], 0.3)
    add_track(board, sw, [b2, (l1[0], b2[1])], 0.8)
    add_track(board, bst, [p6, (p6[0] - 0.75, p6[1]), b1], 0.25)
    # SS e FB descem para C14 e R19/R20
    p7, p8 = pad("U3", "7"), pad("U3", "8")
    c14, r20, r19 = pad("C14", "1"), pad("R20", "1"), pad("R19", "2")
    add_track(board, nets["/BUCK_SS"], [p7, (p7[0] - 0.55, p7[1]), (p7[0] - 0.7, p7[1] + 0.15), (p7[0] - 0.7, c14[1] - 0.6), c14], 0.2)
    add_track(board, nets["/BUCK_FB"], [p8, (p8[0], 43.6), (r20[0], r20[1]), r19], 0.2)
    # realimentação lida na saída, depois dos capacitores
    r19b = pad("R19", "1")
    add_track(board, nets["+3V3"], [(19.0, 45.6), (19.0, 47.6), (r19b[0] - 1.0, 47.6), (r19b[0], 46.6), r19b], 0.3)

    # Opção de 5 V: U6 → C16 → R13 por baixo do tronco de +3V3
    c16, r13, o = pad("C16", "1"), pad("R13", "1"), pad("U6", "3")
    va, vb = (34.0, c16[1]), (28.0, r13[1])
    add_track(board, v5, [o, (c16[0] + abs(o[1] - c16[1]), o[1]), c16], 0.4)
    add_track(board, v5, [c16, va], 0.4)
    add_track(board, v5, [va, (va[0] - abs(va[1] - vb[1]), vb[1]), vb], 0.4, pcbnew.B_Cu)
    add_track(board, v5, [vb, r13], 0.4)
    for q in (va, vb):
        add_via(board, v5, q)


def preroute_3v3(board):
    """Tronco de +3V3 da saída do conversor até perto do U1, curto e no Top. Sem isto o
    autorroteador dá a volta pela borda da placa."""
    r5 = pad_xy(board, "R5", "1")
    add_track(board, board.GetNetsByName()["+3V3"],
              [(19.6, 37.6), pad_xy(board, "TP2", "1"), (29.4, 37.6), (31.4, 35.6), (31.4, 28.0), (r5[0], 28.0 - (31.4 - r5[0])), r5],
              0.5)
    # último trecho pelo Bottom, sob as trilhas do U1, até o C10
    net = board.GetNetsByName()["+3V3"]
    c10 = pad_xy(board, "C10", "1")
    va, vb = (24.4, r5[1]), (c10[0], c10[1] + 1.5)
    add_track(board, net, [r5, va], 0.5)
    add_track(board, net, [va, (va[0], vb[1] + vb[0] - va[0]), vb], 0.5, pcbnew.B_Cu)
    add_track(board, net, [vb, c10], 0.5)
    for v in (va, vb):
        add_via(board, net, v, 0.8, 0.4)
    # lado do conector da tampa (U5, R6 e R11): pouca corrente, pelo Bottom
    u5 = pad_xy(board, "U5", "5")
    va, vb = (31.4, 28.9), (u5[0] + 1.5, u5[1])  # vb: via do preroute_tampa
    add_track(board, net, [va, (vb[0] - (va[1] - vb[1]), va[1]), vb], 0.3, pcbnew.B_Cu)
    add_via(board, net, va)


def preroute_vsens(board):
    """VSENS do U4 até o C4: o pino 5 fica cercado pelas duas linhas do
    sensor e só sai por via."""
    net = board.GetNetsByName()["/VSENS"]
    u4, u4_gnd, c4 = pad_xy(board, "U4", "5"), pad_xy(board, "U4", "2"), pad_xy(board, "C4", "1")
    va, vb = ((u4[0] + u4_gnd[0]) / 2 + 0.1, u4[1]), (c4[0], c4[1] - 1.5)
    add_track(board, net, [u4, va], 0.25)
    add_track(board, net, [va, (va[0], vb[1] - (va[0] - vb[0])), vb], 0.3, pcbnew.B_Cu)
    add_track(board, net, [vb, c4], 0.3)
    for v in (va, vb):
        add_via(board, net, v)


def add_gnd_stitching(board, step=4.0):
    """Vias de GND em grade, onde couber, para unir os planos do Top e do
    Bottom (o roteamento divide o Top em ilhas). Entra depois do roteamento."""
    gnd = board.GetNetsByName()["GND"]
    r = pcbnew.FromMM(0.3 + 0.3)  # raio da via + folga
    shapes = [i.GetEffectiveShape() for i in list(board.GetTracks()) + list(board.GetPads())]
    blocked = [z.Outline() for z in board.Zones() if z.GetIsRuleArea() or z.GetNetname() != "GND"]
    n = 0
    for j in range(int(BOARD_H / step)):
        for i in range(int(BOARD_W / step)):
            x, y = (i + 0.5) * step, (j + 0.5) * step
            pt = P(x, y)
            if not (1.5 <= x <= BOARD_W - 1.5 and 1.5 <= y <= BOARD_H - 1.5):
                continue
            if any(math.hypot(x - hx, y - hy) < 3.6 for hx, hy in HOLES):
                continue
            if any(sh.Collide(pt, r) for sh in shapes) or any(b.Collide(pt, r) for b in blocked):
                continue
            add_via(board, gnd, (x, y))
            n += 1
    print(f"costura de GND: {n} vias")


def import_ses(board, ses_path):
    """Importa trilhas e vias de um arquivo .ses do Freerouting.

    O pcbnew.ImportSpecctraSES do KiCad 7 só funciona com a janela do editor
    aberta, então o .ses é lido aqui."""
    tree = parse(open(ses_path).read())[0]
    routes = find(tree, "routes")
    res = find(routes, "resolution")
    scale = {"um": 1e-3, "mm": 1.0, "mil": 0.0254, "inch": 25.4}[str(res[1])] / float(res[2])
    nets = {n.GetNetname(): n for n in board.GetNetInfo().NetsByName().values()}
    layers = {"F.Cu": pcbnew.F_Cu, "B.Cu": pcbnew.B_Cu}

    def pt(x, y):
        # Specctra: Y para cima
        return pcbnew.VECTOR2I(pcbnew.FromMM(float(x) * scale), pcbnew.FromMM(-float(y) * scale))

    # padstacks de via: "Via[0-1]_600:300_um" -> diâmetro/furo
    vias_def = {}
    lib = find(routes, "library_out")
    for ps in findall(lib, "padstack") if lib else []:
        m = re.search(r"(\d+):(\d+)_um", ps[1])
        if m:
            vias_def[ps[1]] = (int(m.group(1)) / 1000, int(m.group(2)) / 1000)
    ntrk = nvia = 0
    for net in findall(find(routes, "network_out"), "net"):
        ni = nets[net[1]]
        for w in findall(net, "wire"):
            path = find(w, "path")
            layer, width = layers[str(path[1])], float(path[2]) * scale
            coords = path[3:]
            pts = [pt(coords[i], coords[i + 1]) for i in range(0, len(coords), 2)]
            for a, b in zip(pts, pts[1:]):
                t = pcbnew.PCB_TRACK(board)
                t.SetStart(a)
                t.SetEnd(b)
                t.SetWidth(pcbnew.FromMM(width))
                t.SetLayer(layer)
                t.SetNet(ni)
                board.Add(t)
                ntrk += 1
        for v in findall(net, "via"):
            d, h = vias_def.get(v[1], (0.6, 0.3))
            via = pcbnew.PCB_VIA(board)
            via.SetPosition(pt(v[2], v[3]))
            via.SetWidth(pcbnew.FromMM(d))
            via.SetDrill(pcbnew.FromMM(h))
            via.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
            via.SetNet(ni)
            board.Add(via)
            nvia += 1
    print(f"SES: {ntrk} segmentos, {nvia} vias")


def fill_and_save(board):
    pcbnew.ZONE_FILLER(board).Fill(board.Zones())
    board.Save(PCB)


def freeroute(board, ses_out, passes=30):
    """Exporta DSN, roda o Freerouting e grava o .ses em ses_out."""
    jar = os.environ.get("FREEROUTING_JAR")
    if not jar or not os.path.exists(jar):
        sys.exit("defina FREEROUTING_JAR com o caminho do freerouting-1.9.0.jar")
    with tempfile.TemporaryDirectory() as tmp:
        dsn = os.path.join(tmp, "board.dsn")
        ok = pcbnew.ExportSpecctraDSN(board, dsn)
        if not ok:
            sys.exit("falha ao exportar DSN")
        text = open(dsn).read()
        # Só o plano GND do Bottom vai para o autorroteador: ele liga os pads
        # GND do Top ao plano com vias. As zonas do Top são preenchidas depois.
        text = re.sub(r"\n\s*\(plane [^\n]*\(polygon F\.Cu[^)]*\)\)", "", text)
        open(dsn, "w").write(text)
        cmd = ["java", "-jar", jar, "-de", dsn, "-do", ses_out, "-mp", str(passes), "-da"]
        if not os.environ.get("DISPLAY"):
            cmd = ["xvfb-run", "-a"] + cmd
        subprocess.run(cmd, check=True, cwd=tmp, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if not os.path.exists(ses_out):
        sys.exit("o Freerouting não gerou o .ses")


def drc(board, report):
    pcbnew.WriteDRCReport(board, report, pcbnew.EDA_UNITS_MILLIMETRES, True)
    counts = {}
    for ln in open(report):
        m = re.match(r"\[(\w+)\]", ln)
        if m:
            counts[m.group(1)] = counts.get(m.group(1), 0) + 1
    total = re.search(r"Found (\d+) unconnected", open(report).read())
    print("DRC:", ", ".join(f"{k}={v}" for k, v in sorted(counts.items())) or "sem violações",
          "| não conectados:", total.group(1) if total else "?")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--route", action="store_true", help="roteia com o Freerouting (env FREEROUTING_JAR)")
    ap.add_argument("--ses", help="importa um roteamento (.ses) já pronto do Freerouting")
    ap.add_argument("--drc", help="grava o relatório de DRC neste arquivo")
    args = ap.parse_args()

    write_project_rules()
    board = build()
    preroute_usb(board)
    preroute_tampa(board)
    preroute_power(board)
    preroute_3v3(board)
    preroute_vsens(board)
    board.Save(PCB)
    # Recarrega para que as classes de rede do .kicad_pro sejam aplicadas
    board = pcbnew.LoadBoard(PCB)
    ses = args.ses
    if args.route:
        ses = os.path.join(HERE, "monitor_nivel_v0.ses")
        freeroute(board, ses)
    if ses:
        import_ses(board, ses)
    if ses:
        add_gnd_stitching(board)
    fill_and_save(board)
    print("PCB:", PCB)
    if args.drc:
        drc(pcbnew.LoadBoard(PCB), args.drc)


if __name__ == "__main__":
    main()
