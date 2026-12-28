#!/usr/bin/env bash
# Tempo e peso de cada STL no PrusaSlicer. STL: pasta com as peças (padrão: mechanical/stl).
G=$(mktemp -d); export G
cd "${STL:-$(dirname "$0")/../stl}" || exit 1
one(){ n=$(basename $1 .stl); S=""; [ "$n" = 10_TPU_botao ] && S="--support-material"; D=1.07; case $n in *TPU*) D=1.21;; esac
prusa-slicer --export-gcode --center 110,110 --bed-shape 0x0,220x0,220x220,0x220 --nozzle-diameter 0.4 --layer-height 0.2 --first-layer-height 0.2 --perimeters 4 --fill-density $2 --fill-pattern rectilinear --top-solid-layers 5 --bottom-solid-layers 5 --filament-density $D --perimeter-speed 60 --infill-speed 80 --external-perimeter-speed 40 $S -o $G/$n.gcode $1 >$G/$n.log 2>&1
echo "$n |$(grep -m1 'estimated printing time (normal' $G/$n.gcode | cut -d= -f2) |$(grep -m1 'filament used \[g\]' $G/$n.gcode|cut -d= -f2) g"; }
export -f one
ls *.stl | while read f; do case $f in G*) echo $f 15%;; *) echo $f 100%;; esac; done | xargs -P 3 -L1 bash -c 'one $0 $1' | sort
