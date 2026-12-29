#!/bin/bash
# The native build on this machine, in a simulated headset (Monado), with nobody watching. Needs `npm run build` first.
#   scripts/run-native.sh [seconds]     KC_SCRIPT=file.cjs runs inside it, for a check to drive it.
cd "$(dirname "$0")/.." || exit 1
export VK_ICD_FILENAMES=${VK_ICD_FILENAMES:-/opt/lavapipe/lvp_icd.json} XR_RUNTIME_JSON=/usr/share/openxr/1/openxr_monado.json SIMULATED_ENABLE=1 XRT_COMPOSITOR_NULL=1 IPC_EXIT_ON_DISCONNECT=1 EGL_PLATFORM=surfaceless
export XDG_RUNTIME_DIR=$(mktemp -d) KC_ROOT=$PWD/package.json KC_ADDON=$PWD/packages/native/out/kcnative.node KC_GAME=$PWD/dist/client KC_QUIET=${KC_QUIET:-1}
export KC_FILES=${KC_FILES:-$XDG_RUNTIME_DIR}
sleep 100000 | monado-service > "$XDG_RUNTIME_DIR/monado.log" 2>&1 &
for _ in $(seq 100); do [ -S "$XDG_RUNTIME_DIR/monado_comp_ipc" ] && break; sleep 0.2; done
timeout "${1:-60}" "${KC_NODE:-node}" --max-old-space-size=1024 ${KC_SCRIPT:+-r "$KC_SCRIPT"} "${KC_BUNDLE:-packages/native/out/game.cjs}"; code=$?
pkill -P $$ monado-service; pkill -P $$ sleep
cp "$XDG_RUNTIME_DIR/monado.log" /tmp/monado.last 2>/dev/null; rm -rf "${XDG_RUNTIME_DIR:?}"; exit $code
