#!/usr/bin/env python3
"""
Gera os arquivos de fabricação da JLCPCB: Gerbers, furação, BOM e posições (CPL).

    /usr/bin/python3 hardware/kicad/tools/gen_production.py

Saídas em hardware/production/:
    gerbers_jlcpcb.zip   Gerbers das 2 camadas e furação Excellon (PTH e NPTH)
    bom_jlcpcb.csv   Comment, Designator, Footprint, LCSC Part #
    cpl_jlcpcb.csv   Designator, Mid X, Mid Y, Layer, Rotation

Ficam de fora os componentes marcados como "não montar" (R13 e R17), os pontos
de teste e os furos. As posições usam a mesma origem dos Gerbers do KiCad (folha)
e as rotações são as do KiCad: a JLCPCB usa outra referência para alguns
encapsulamentos, então confira o pino 1 de cada CI no 3D Placement Preview.
"""
import csv
import os
import re
import subprocess
import sys
import tempfile
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import gen_pcb  # noqa: E402
from gen_pcb import pcbnew  # noqa: E402

PROD_DIR = os.path.join(os.path.dirname(gen_pcb.OUT_DIR), "production")


def ref_key(ref):
    m = re.match(r"([A-Z]+)(\d+)$", ref)
    return m.group(1), int(m.group(2))


def write_csv(name, header, rows):
    with open(os.path.join(PROD_DIR, name), "w", newline="") as fh:
        w = csv.writer(fh, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)


GERBER_LAYERS = "F.Cu,B.Cu,F.Paste,F.SilkS,B.SilkS,F.Mask,B.Mask,Edge.Cuts"


def write_gerbers():
    """Exporta Gerbers e furação com o kicad-cli e junta tudo em um .zip."""
    with tempfile.TemporaryDirectory() as tmp:
        out = tmp + os.sep
        for cmd in (["gerbers", "-l", GERBER_LAYERS, "--subtract-soldermask", "-o", out],
                    ["drill", "--excellon-separate-th", "-o", out]):
            subprocess.run(["kicad-cli", "pcb", "export", *cmd, gen_pcb.PCB], check=True, stdout=subprocess.DEVNULL)
        names = sorted(n for n in os.listdir(tmp) if not n.endswith(".gbrjob"))
        with zipfile.ZipFile(os.path.join(PROD_DIR, "gerbers_jlcpcb.zip"), "w", zipfile.ZIP_DEFLATED) as z:
            for n in names:
                z.write(os.path.join(tmp, n), n)
    return len(names)


def main():
    comps, _ = gen_pcb.read_netlist()
    mounted = {r: c for r, c in comps.items() if c["in_bom"] and not c["dnp"]}
    without_code = sorted(r for r, c in mounted.items() if not c["lcsc"])
    if without_code:
        sys.exit(f"sem código LCSC: {without_code}")

    groups = {}
    for ref in sorted(mounted, key=ref_key):
        c = mounted[ref]
        groups.setdefault((c["value"], c["footprint"].split(":")[1], c["lcsc"]), []).append(ref)
    write_csv("bom_jlcpcb.csv", ["Comment", "Designator", "Footprint", "LCSC Part #"],
              [[value, ",".join(refs), fp, lcsc] for (value, fp, lcsc), refs in groups.items()])

    board = pcbnew.LoadBoard(gen_pcb.PCB)
    board.BuildConnectivity()
    missing = board.GetConnectivity().GetUnconnectedCount(False)
    if missing:
        sys.exit(f"a PCB ainda tem {missing} ligações por fazer")
    rows = []
    for ref in sorted(mounted, key=ref_key):
        fp = board.FindFootprintByReference(ref)
        if fp is None:
            sys.exit(f"{ref} não está na PCB")
        pos = fp.GetPosition()
        if fp.GetAttributes() & pcbnew.FP_THROUGH_HOLE:
            # origem no pino 1: a JLCPCB espera o centro da peça
            xs, ys = zip(*((p.GetPosition().x, p.GetPosition().y) for p in fp.Pads()))
            pos = pcbnew.VECTOR2I((min(xs) + max(xs)) // 2, (min(ys) + max(ys)) // 2)
        rows.append([ref, f"{pcbnew.ToMM(pos.x):.4f}mm", f"{-pcbnew.ToMM(pos.y):.4f}mm",
                     "Top" if fp.GetLayer() == pcbnew.F_Cu else "Bottom", f"{fp.GetOrientationDegrees() % 360:g}"])
    write_csv("cpl_jlcpcb.csv", ["Designator", "Mid X", "Mid Y", "Layer", "Rotation"], rows)
    print(f"OK: {write_gerbers()} arquivos de Gerber e furação")
    print(f"OK: {len(groups)} códigos LCSC, {len(rows)} componentes montados")


if __name__ == "__main__":
    main()
