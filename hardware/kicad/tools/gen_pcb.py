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
from gen_schematic import dump, parse, find, findall  # noqa: E402


def _xy_points(node):
    """Pontos (start/end/xy) de um item gráfico em s-expression."""
    pts = []
    for x in node:
        if isinstance(x, list) and x:
            if str(x[0]) in ("start", "end", "xy", "mid"):
                pts.append(x)
            else:
                pts.extend(_xy_points(x))
    return pts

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
BOARD_W, BOARD_H = 52.0, 34.0
CORNER_R = 2.0
# Furos M3 (3,2 mm) a 3,5 mm das bordas. Ajustar à caixa hermética escolhida.
HOLES = [(3.5, 3.5), (BOARD_W - 3.5, 3.5), (3.5, BOARD_H - 3.5), (BOARD_W - 3.5, BOARD_H - 3.5)]

# --------------------------------------------------------------------------
# Posicionamento: ref -> (x, y, rotação em graus). Tudo no Top Layer.
# --------------------------------------------------------------------------
# Antena para FORA da borda superior (posição preferida pela Espressif): a
# borda da placa passa na divisa entre a antena e os pads do módulo, então não
# sobra área morta de keep-out dentro da placa.
U1_X, U1_Y = 26.0, 6.85
PLACEMENT = {
    # Núcleo MCU
    "U1": (U1_X, U1_Y, 0),
    "C3": (14.4, 1.1, 180),  # colado ao pino 3V3 (1)
    # EN: R3/C9 no alto à esquerda; strappings ao lado dos pinos 7/8
    "R3": (10.8, 1.1, 0),
    "C9": (10.8, 2.7, 180),
    "R4": (14.6, 9.85, 0),
    "R5": (14.6, 11.45, 0),
    # Botões e LED de debug logo abaixo do módulo
    "SW1": (19.9, 16.9, 0),
    "SW2": (27.45, 16.9, 0),
    "R10": (18.0, 21.8, 0),
    "D1": (21.2, 21.8, 0),
    # Filtro Pi + sensor A02YYUW (J2 na borda esquerda, U4/R7/R8 colados)
    "J2": (5.2, 17.0, 90),
    "U4": (11.0, 15.0, 0),
    "R7": (14.6, 14.05, 180),
    "R8": (14.6, 15.95, 180),
    "C4": (11.2, 19.9, 0),
    "C2": (11.2, 21.6, 0),
    "C8": (11.2, 23.5, 0),
    "FB1": (14.4, 23.5, 180),
    # Proteção e regulação 3,3 V (cobre de dissipação no tab do U3)
    "U3": (16.5, 29.6, 180),
    "C6": (8.4, 29.6, 270),
    "C7": (10.6, 29.6, 90),
    "C1": (17.5, 25.0, 0),
    "F1": (23.2, 29.6, 90),
    "C5": (23.2, 24.6, 0),
    # USB-C na borda inferior + ESD logo acima
    "J1": (33.0, BOARD_H - 3.15, 0),
    "U2": (33.0, 19.6, 270),
    "R1": (26.4, 26.3, 90),
    "R2": (39.6, 26.3, 90),
    # GPIO2/GPIO3 à direita do módulo e interface da tampa (J3 na borda direita)
    "R11": (38.4, 3.85, 180),
    "R6": (38.4, 5.45, 180),
    "R9": (40.5, 18.0, 0),
    "J3": (47.2, 17.0, 90),
}

# --------------------------------------------------------------------------
# Regras de projeto (capacidades JLCPCB 2 camadas, com margem)
# --------------------------------------------------------------------------
NETCLASSES = {
    # nome: (largura da trilha, folga, via diâmetro, via furo, redes)
    "Default": (0.25, 0.2, 0.6, 0.3, []),
    "Power": (0.5, 0.2, 0.8, 0.4, ["VBUS", "+5V", "+3V3", "+3V3_SENS"]),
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

SILK_LABELS = [
    # (texto, x, y, rotação, tamanho)
    ("J1 (5V USB-C)", 42.3, 29.2, 90, 0.8),
    ("SW1 RST", 19.9, 20.35, 0, 0.8),
    ("SW2 BOOT", 27.45, 20.35, 0, 0.8),
    # J2: nomes do lado do sensor (chicote DFRobot), pino 1 embaixo
    ("J2 A02YYUW", 4.6, 24.7, 0, 0.8),
    ("4TX 3RX", 4.6, 7.9, 0, 0.8),
    ("2GND 1VCC", 4.6, 9.2, 0, 0.8),
    ("J3 TAMPA", 47.2, 24.7, 0, 0.8),
    ("4GND 3BTN", 47.2, 7.9, 0, 0.8),
    ("2LED 1 3V3", 47.2, 9.2, 0, 0.8),
]
# Serigrafia do Bottom (espelhada): identificação da placa
BOTTOM_LABELS = [
    ("Monitor-Nivel-V0 Rev1.0", 29.5, 10.4, 0, 0.9),
    ("ESP32-C3 + A02YYUW", 29.5, 12.2, 0, 0.9),
]

# Posição absoluta das referências onde a padrão (acima do componente)
# colide com vizinhos: ref -> (x, y, rotação). None = esconder (o rótulo
# de SILK_LABELS já identifica o componente).
REF_POS = {
    "J1": None, "J2": None, "J3": None, "SW1": None, "SW2": None,
    "U1": (26.0, 10.0, 0), "U3": (13.0, 26.4, 0),
    "R3": (8.3, 1.1, 0), "C9": (8.3, 2.7, 0),
    "R4": (12.2, 9.85, 0), "R5": (12.2, 11.45, 0),
    "R7": (14.6, 12.9, 0), "R8": (14.6, 17.1, 0),
    "C4": (13.5, 19.9, 0), "C2": (13.5, 21.6, 0), "C8": (11.2, 25.1, 0), "FB1": (16.9, 23.5, 0),
    "R10": (15.55, 21.8, 0), "D1": (23.6, 21.8, 0), "C1": (20.2, 25.0, 0),
    "C6": (8.4, 32.0, 0), "C7": (10.6, 32.0, 0),
    "R11": (41.0, 3.85, 0), "R6": (41.0, 5.45, 0), "R2": (41.0, 26.3, 90),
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
    # A antena fica para fora da placa: a serigrafia que passa da linha dos
    # pads (y < -6.85) não seria impressa e só gera aviso de borda no DRC.
    tree = parse(text)[0]
    keep = []
    for item in tree:
        if isinstance(item, list) and item and str(item[0]) in ("fp_line", "fp_poly") \
                and find(item, "layer") and find(item, "layer")[1] == "F.SilkS":
            ys = [float(v[2]) for v in _xy_points(item)]
            if min(ys) < -6.85:
                continue
        keep.append(item)
    text = dump(keep) + "\n"
    text = text.replace('(descr "RF Module,', '(descr "EPAD com vias 0,3 mm (JLCPCB 2 camadas); sem serigrafia na antena. RF Module,', 1)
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
        props = {find(p, "name")[1]: find(p, "value")[1] for p in findall(c, "property")}
        comps[ref] = dict(
            value=find(c, "value")[1],
            footprint=find(c, "footprint")[1],
            lcsc=props.get("LCSC", ""),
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
    tb.SetRevision("1.0")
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
             rect_poly(U1_X - 14.25, ko_y1 - 6.5, U1_X + 14.25, ko_y1), name="ANTENA_KEEPOUT", rule_area=True)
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
    # Cobre de dissipação do AMS1117 (tab = VOUT = +3V3) no Top, prioridade maior
    tx, ty, _ = PLACEMENT["U3"]
    add_zone(board, netinfo["+3V3"], pcbnew.F_Cu, rect_poly(tx - 8.6, ty - 3.4, tx - 1.6, ty + 3.4),
             name="U3_DISSIPACAO", priority=1)

    for text, x, y, rot, size in SILK_LABELS:
        add_text(board, text, x, y, rot, size)
    for text, x, y, rot, size in BOTTOM_LABELS:
        add_text(board, text, x, y, rot, size, layer=pcbnew.B_SilkS).SetMirrored(True)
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
    # VBUS (pino 5) e GND (pino 2) do U2 por vias
    v5 = (u2["5"][0], u2["5"][1] + 1.45)
    add_track(board, nets["+5V"], [u2["5"], v5], 0.3)
    add_via(board, nets["+5V"], v5)
    v_gnd = (u2["2"][0], u2["2"][1] - 1.15)
    add_track(board, nets["GND"], [u2["2"], v_gnd], 0.3)
    add_via(board, nets["GND"], v_gnd)
    # U2 → U1: sobe pela direita do módulo, D+ por fora (pino 14 fica acima)
    xdn, xdp = U1_X + 10.0, U1_X + 10.8
    y0 = u2["3"][1] - 1.25
    c = xn + y0  # diagonal x + y = c
    add_track(board, dn, [u2["3"], (xn, y0), (xdn, c - xdn), (xdn, u1_dn[1] + 0.5),
                          (xdn - 0.5, u1_dn[1]), u1_dn], w)
    c2 = c + 0.8 * math.sqrt(2)
    add_track(board, dp, [u2["1"], (xp, c2 - xp), (xdp, c2 - xdp), (xdp, u1_dp[1] + 0.5),
                          (xdp - 0.5, u1_dp[1]), u1_dp], w)


def preroute_sensor(board):
    """UART do sensor em linha reta: J2 → U4 (USBLC6, flow-through) → R7/R8.
    O GND (pino 2) e o +3V3_SENS (pino 5) do U4 ficam entre as duas linhas e
    saem por vias."""
    nets = board.GetNetsByName()
    tx, rx = nets["/SENS_TX"], nets["/SENS_RX"]
    w = NETCLASSES["Default"][0]
    u4 = {n: pad_xy(board, "U4", n) for n in "123456"}
    add_track(board, tx, [pad_xy(board, "J2", "4"), u4["1"], u4["6"], pad_xy(board, "R7", "2")], w)
    add_track(board, rx, [pad_xy(board, "J2", "3"), u4["3"], u4["4"], pad_xy(board, "R8", "2")], w)
    vg = (u4["2"][0] - 1.0, u4["2"][1])
    add_track(board, nets["GND"], [u4["2"], vg], 0.3)
    add_via(board, nets["GND"], vg)
    vs = (u4["5"][0] + 0.85, u4["5"][1])
    add_track(board, nets["/+3V3_SENS"], [u4["5"], vs], 0.3)
    add_via(board, nets["/+3V3_SENS"], vs)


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


def freeroute(board, ses_out, passes=60):
    """Exporta DSN, roda o Freerouting e grava o .ses em ses_out."""
    jar = os.environ.get("FREEROUTING_JAR")
    if not jar or not os.path.exists(jar):
        sys.exit("defina FREEROUTING_JAR com o caminho do freerouting-1.9.0.jar")
    with tempfile.TemporaryDirectory() as tmp:
        dsn = os.path.join(tmp, "board.dsn")
        if not pcbnew.ExportSpecctraDSN(board, dsn):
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
    preroute_sensor(board)
    board.Save(PCB)
    # Recarrega para que as classes de rede do .kicad_pro sejam aplicadas
    board = pcbnew.LoadBoard(PCB)
    ses = args.ses
    if args.route:
        ses = os.path.join(HERE, "monitor_nivel_v0.ses")
        freeroute(board, ses)
    if ses:
        import_ses(board, ses)
    fill_and_save(board)
    print("PCB:", PCB)
    if args.drc:
        drc(pcbnew.LoadBoard(PCB), args.drc)


if __name__ == "__main__":
    main()
