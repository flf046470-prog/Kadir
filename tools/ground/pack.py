#!/usr/bin/env python3
"""
Ground scans as the ground shader reads them (`packages/client/src/render/ground.ts`).

    python3 tools/ground/pack.py <folder of downloads> <folder for the pictures> [name ...]

Two pictures a scan, so a layer of ground is two texture reads:
  <name>_ch.png  colour, and how high the surface stands in alpha
  <name>_nr.png  the normal's x and y, roughness, occlusion

`scripts/scan.mjs --flip` squeezes them; the commands are printed. The colour is moved to a measured
mean: these are 8-bit sRGB, and real ground is dark (leaf litter 0.06 linear, wet mud 0.04).
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

# name: (files, mean colour, how much of the photograph's own contrast to keep, mean roughness)
SCANS = {
    "litter": ("forest_leaves_03", (78, 67, 46), 0.8, 0.86),
    "mud": ("mud_forest", (70, 54, 38), 1.0, 0.8),
    "moss": ("forest_leaves_02", (70, 82, 36), 1.0, 0.95),
    "beach": ("gravelly_sand", (158, 136, 102), 0.9, 0.9),
    "redsoil": ("red_mud_stones", (150, 84, 51), 1.0, 0.9),
    "gravel": ("red_dirt_mud_01", (142, 84, 56), 1.0, 0.88),
    "snow": ("Snow010A", (232, 236, 241), 1.3, 0.72),
    "crust": ("Snow008A", (222, 229, 237), 1.6, 0.6),
}


def read(folder: Path, name: str, poly: str, acg: str, mode: str, fallback=None):
    for path in (folder / f"{name}_{poly}.jpg", folder / name / f"{name}_1K-JPG_{acg}.jpg"):
        if path.exists():
            image = Image.open(path)
            if image.mode.startswith("I"):
                values = np.asarray(image, dtype=np.float32) / 257
                image = Image.fromarray(values.clip(0, 255).astype(np.uint8))
            return np.asarray(image.convert(mode).resize((1024, 1024), Image.LANCZOS), dtype=np.float32)
    if fallback is None:
        raise SystemExit(f"{name}: no {poly}/{acg}")
    return np.full((1024, 1024), fallback, np.float32)


def main() -> None:
    source, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    only = sys.argv[3:]  # names to make; all of them without any
    for name, (scan, mean, contrast, rough) in SCANS.items():
        if only and name not in only:
            continue
        colour = read(source, scan, "diff", "Color", "RGB")
        before = colour.mean((0, 1))
        colour = ((colour / before - 1) * contrast + 1) * np.array(mean, np.float32)
        height = read(source, scan, "disp", "Displacement", "L")
        low, high = np.percentile(height, (1, 99))
        height = ((height - low) / max(1, high - low)).clip(0, 1) * 255
        normal = read(source, scan, "nor_gl", "NormalGL", "RGB")
        poly = source / f"{scan}_arm.jpg"
        if poly.exists():
            arm = read(source, scan, "arm", "", "RGB")
            occlusion, roughness = arm[..., 0], arm[..., 1]
        else:
            occlusion = read(source, scan, "ao", "AmbientOcclusion", "L", 255)
            roughness = read(source, scan, "rough", "Roughness", "L")
        roughness = (roughness - roughness.mean()) + rough * 255
        for suffix, planes in (("ch", [*np.moveaxis(colour, 2, 0), height]), ("nr", [normal[..., 0], normal[..., 1], roughness, occlusion])):
            pixels = np.stack(planes, 2).clip(0, 255).round().astype(np.uint8)
            Image.fromarray(pixels, "RGBA").save(out / f"{name}_{suffix}.png")
        print(f"{name:8} {scan:20} was {before.round()} height mean {height.mean() / 255:.2f} std {height.std() / 255:.2f} occlusion {occlusion.mean() / 255:.2f}")


main()
