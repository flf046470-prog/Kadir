#!/usr/bin/env python3
"""
The jungle's bark, square, for the triplanar surfaces (`packages/client/src/render/Trees.ts`).

    python3 tools/ground/bark.py <folder of downloads> <folder for the pictures>

Poly Haven's Jolcham Oak Bark 01 covers one metre by two. Two of it side by side are a square, so one
scale does for both ways. `oak_orm.png` is occlusion, roughness and nothing.

    node scripts/scan.mjs oak_color.png  packages/client/public/textures/bark/oak_color.ktx2  --kind color  --flip
    node scripts/scan.mjs oak_normal.png packages/client/public/textures/bark/oak_normal.ktx2 --kind normal --flip
    node scripts/scan.mjs oak_orm.png    packages/client/public/textures/bark/oak_orm.ktx2    --kind data   --flip
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

source, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
for name, gain in (("diff", 1.18), ("nor_gl", 1.0), ("arm", 1.0)):
    half = Image.open(source / f"jolcham_oak_bark_01_{name}.jpg").convert("RGB").resize((512, 1024), Image.LANCZOS)
    pixels = np.tile(np.asarray(half, np.float32), (1, 2, 1)) * gain
    if name == "arm":
        pixels[..., 2] = 0
    Image.fromarray(pixels.clip(0, 255).astype(np.uint8)).save(out / {"diff": "oak_color.png", "nor_gl": "oak_normal.png", "arm": "oak_orm.png"}[name])
