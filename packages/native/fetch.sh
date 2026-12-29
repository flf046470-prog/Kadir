#!/bin/bash
# miniaudio 0.11.21, a single header (public domain or MIT-0), which packages/native/addon/audio.cc is built with. Not kept in git: 4 MB.
set -e; cd "$(dirname "$0")"; SUM=6b2029714f8634c4d7c70cc042f45074e0565766113fc064f20cd27c986be9c9; F=vendor/miniaudio.h
[ -f $F ] && echo "$SUM  $F" | sha256sum -c --quiet && exit 0
mkdir -p vendor; curl -fsSL https://raw.githubusercontent.com/mackron/miniaudio/0.11.21/miniaudio.h -o $F.new; echo "$SUM  $F.new" | sha256sum -c --quiet; mv $F.new $F
