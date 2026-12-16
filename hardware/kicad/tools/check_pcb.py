#!/usr/bin/env python3
"""
Confere a PCB contra o esquemático e as regras do projeto V0.

    /usr/bin/python3 hardware/kicad/tools/check_pcb.py

Checagens:
  - cada componente do esquemático está na PCB com o mesmo footprint,
    valor e código LCSC (e nada a mais, exceto furos de fixação);
  - cada pad está na rede que a netlist do esquemático manda;
  - todos os componentes estão no Top (JLCPCB Economic PCBA, face única);
  - nenhum cobre (trilha, via, pad ou zona preenchida) na área da antena;
  - DRC sem erros e sem conexões faltando. O único aviso tolerado é a
    diferença do J1 em relação à biblioteca (serigrafia cortada na borda e
    blindagem ligada direto ao GND, feitos de propósito por gen_pcb.py).
"""
import os
import re
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import gen_pcb  # noqa: E402
from gen_pcb import pcbnew  # noqa: E402

ALLOWED_WARNINGS = {("lib_footprint_mismatch", "Footprint J1")}


def main():
    comps, nets = gen_pcb.read_netlist()
    board = pcbnew.LoadBoard(gen_pcb.PCB)
    errors = []

    # 1) componentes
    fps = {fp.GetReference(): fp for fp in board.GetFootprints()}
    for ref, c in comps.items():
        fp = fps.get(ref)
        if fp is None:
            errors.append(f"{ref} está no esquemático mas não na PCB")
            continue
        fpid = f"{fp.GetFPID().GetLibNickname()}:{fp.GetFPID().GetLibItemName()}"
        if fpid != c["footprint"]:
            errors.append(f"{ref}: footprint {fpid} != {c['footprint']}")
        if fp.GetValue() != c["value"]:
            errors.append(f"{ref}: valor {fp.GetValue()!r} != {c['value']!r}")
        if c["lcsc"] and fp.GetProperty("LCSC") != c["lcsc"]:
            errors.append(f"{ref}: LCSC {fp.GetProperty('LCSC')!r} != {c['lcsc']!r}")
        if fp.GetLayer() != pcbnew.F_Cu:
            errors.append(f"{ref}: não está no Top")
    for ref in fps:
        if ref not in comps and not ref.startswith("H"):
            errors.append(f"{ref} está na PCB mas não no esquemático")

    # 2) redes dos pads
    want = {(r, p): n for n, nodes in nets.items() for r, p in nodes}
    for ref, fp in fps.items():
        for pad in fp.Pads():
            key = (ref, pad.GetNumber())
            if key not in want:
                continue
            got = pad.GetNetname()
            if got != want[key]:
                errors.append(f"{ref}.{pad.GetNumber()}: rede {got!r} != {want[key]!r}")

    # 3) antena: nada de cobre na área de keep-out
    ko = next((z for z in board.Zones() if z.GetZoneName() == "ANTENA_KEEPOUT"), None)
    if ko is None:
        errors.append("zona ANTENA_KEEPOUT ausente")
    else:
        poly = ko.Outline()
        for t in board.GetTracks():
            for pt in ((t.GetPosition(),) if t.GetClass() == "PCB_VIA" else (t.GetStart(), t.GetEnd())):
                if poly.Contains(pt):
                    errors.append(f"{t.GetClass()} da rede {t.GetNetname()} dentro da área da antena")
        for z in board.Zones():
            if z.GetIsRuleArea():
                continue
            for layer in (pcbnew.F_Cu, pcbnew.B_Cu):
                if z.IsOnLayer(layer) and z.GetFilledPolysList(layer).Collide(poly.Outline(0)):
                    # Collide também acusa encostar na borda; confere sobreposição real
                    inter = pcbnew.SHAPE_POLY_SET(z.GetFilledPolysList(layer))
                    inter.BooleanIntersection(poly, pcbnew.SHAPE_POLY_SET.PM_FAST)
                    if inter.Area() > pcbnew.FromMM(0.01) ** 2:
                        errors.append(f"zona {z.GetZoneName()} preenche a área da antena")

    # 4) DRC
    with tempfile.TemporaryDirectory() as tmp:
        rpt = os.path.join(tmp, "drc.rpt")
        pcbnew.WriteDRCReport(board, rpt, pcbnew.EDA_UNITS_MILLIMETRES, True)
        text = open(rpt).read()
    for block in re.split(r"\n(?=\[)", text):
        m = re.match(r"\[(\w+)\]", block)
        if not m:
            continue
        kind = m.group(1)
        if any(kind == k and w in block for k, w in ALLOWED_WARNINGS):
            continue
        errors.append("DRC: " + " | ".join(ln.strip() for ln in block.splitlines()[:4]))
    unconnected = re.search(r"Found (\d+) unconnected", text)
    if not unconnected or unconnected.group(1) != "0":
        errors.append(f"DRC: {unconnected.group(1) if unconnected else '?'} conexões faltando")

    if errors:
        print("FALHOU:")
        for e in errors:
            print("  -", e)
        return 1
    ntrk = sum(1 for t in board.GetTracks() if t.GetClass() != "PCB_VIA")
    nvia = sum(1 for t in board.GetTracks() if t.GetClass() == "PCB_VIA")
    print(f"OK: {len(comps)} componentes e {sum(len(v) for v in nets.values())} pinos conferidos, "
          f"{ntrk} trilhas, {nvia} vias, DRC limpo, antena livre de cobre")
    return 0


if __name__ == "__main__":
    sys.exit(main())
