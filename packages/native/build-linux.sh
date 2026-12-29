#!/bin/bash
# The addon for this machine, to run the native game against a simulated headset.
set -e; cd "$(dirname "$0")"; mkdir -p out; INC=$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")/include/node
./fetch.sh
python3 addon/gen.py ../../node_modules/typescript/lib/lib.dom.d.ts
for f in gl xr audio system; do [ out/$f.o -nt addon/$f.cc ] && [ out/$f.o -nt addon/common.h ] && [ out/$f.o -nt addon/gen.py ] || g++ -c -O2 -fPIC -std=c++17 -w -I"$INC" addon/$f.cc -o out/$f.o & done; wait
g++ -shared -o out/kcnative.node out/{gl,xr,audio,system}.o -lEGL -lGLESv2 -lopenxr_loader -lpthread -ldl -lm
