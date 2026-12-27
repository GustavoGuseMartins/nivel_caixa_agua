#!/usr/bin/env python3
"""
Confere a netlist exportada pelo KiCad contra o mapa de redes esperado
(expected_nets.json, gerado por gen_schematic.py) e faz checagens de regras
do projeto (sem capacitor na UART, CC1/CC2 independentes, pull-ups etc.).

Uso:
    kicad-cli sch export netlist -o /tmp/net.net hardware/kicad/monitor_nivel_v0.kicad_sch
    python3 hardware/kicad/tools/check_netlist.py /tmp/net.net
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gen_schematic import parse, find, findall  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))


def load_netlist(path):
    tree = parse(open(path).read())[0]
    nets = {}
    for n in findall(find(tree, "nets"), "net"):
        name = find(n, "name")[1].lstrip("/")
        nodes = {f"{find(x, 'ref')[1]}.{find(x, 'pin')[1]}" for x in findall(n, "node")}
        nets[name] = nodes
    values, dnp = {}, set()
    for c in findall(find(tree, "components"), "comp"):
        values[find(c, "ref")[1]] = find(c, "value")[1]
        if any(find(p, "name")[1] == "dnp" for p in findall(c, "property")):
            dnp.add(find(c, "ref")[1])
    return nets, values, dnp


def main(path):
    actual, values, dnp = load_netlist(path)
    expected = {k: set(v) for k, v in json.load(open(os.path.join(HERE, "expected_nets.json"))).items()}
    errors = []

    # 1) cada rede esperada existe com exatamente os mesmos pinos
    by_pin = {p: n for n, ps in actual.items() for p in ps}
    for net, pins in expected.items():
        found = {by_pin.get(p) for p in pins}
        if len(found) != 1 or None in found:
            errors.append(f"rede {net}: pinos espalhados em {found}")
            continue
        a = actual[found.pop()]
        if a != pins:
            errors.append(f"rede {net}: esperado {sorted(pins)}, obtido {sorted(a)}")
    # pinos que aparecem conectados mas deveriam ser NC
    exp_pins = set().union(*expected.values())
    for net, ps in actual.items():
        for p in ps:
            if p not in exp_pins and not net.startswith("unconnected"):
                errors.append(f"pino {p} conectado em {net} mas não esperado")

    # 2) regras do projeto
    def comps_on(net):
        return {p.split(".")[0] for p in actual.get(by_pin.get(next(iter(expected[net]))), set())}

    for net in ("UART1_RX", "UART1_TX", "SENS_TX", "SENS_RX"):
        caps = [r for r in comps_on(net) if r.startswith("C")]
        if caps:
            errors.append(f"REGRA: capacitor {caps} na linha UART {net}")
    if comps_on("CC1") & comps_on("CC2") - {"J1"}:
        errors.append("REGRA: CC1 e CC2 compartilham componente")
    for net, rref in (("EN", "R3"), ("GPIO8_STRAP", "R4"), ("BOOT", "R5"), ("BTN_TAMPA", "R6"), ("GPIO2_STRAP", "R11")):
        if rref not in comps_on(net):
            errors.append(f"REGRA: pull-up {rref} ausente em {net}")
    if values.get("R1", "").split()[0] != "5.1k" or values.get("R2", "").split()[0] != "5.1k":
        errors.append("REGRA: R1/R2 devem ser 5.1k")

    # seleção de alimentação do sensor: 3,3 V por padrão, 5 V nunca montado junto
    if "R12" in dnp or not {"R13", "U6", "C16"} <= dnp:
        errors.append("REGRA: montar R12 (3,3 V) e deixar R13, U6 e C16 (5 V) sem montar")
    if comps_on("+3V3") & {"J2", "J3"}:
        errors.append("REGRA: +3V3 não pode ir direto a um conector de cabo")
    # as duas entradas se juntam só depois dos diodos, no VIN_OR, que nunca vai ao sensor
    if comps_on("VIN_OR") & {"J1", "J4", "F1", "F2", "R12", "R13"} or not {"D2", "D3", "D4", "U3"} <= comps_on("VIN_OR"):
        errors.append("REGRA: USB e fonte devem passar por D2/D3 antes do U3, com o D4 no VIN_OR")
    if (values.get("R19"), values.get("R20")) != ("47k 1%", "15k 1%"):
        errors.append("REGRA: R19/R20 (47k/15k) definem os 3,3 V do U3")
    if "C10" not in comps_on("+3V3"):
        errors.append("REGRA: falta o 10 uF (C10) junto do U1")

    if errors:
        print("FALHOU:")
        for e in errors:
            print("  -", e)
        return 1
    print(f"OK: {len(expected)} redes conferidas, regras de projeto atendidas")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
