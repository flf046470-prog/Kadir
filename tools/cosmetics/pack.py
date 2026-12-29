"""
The cloths, hides and metals that everything a player can wear is made of (`render/wearCloth.ts`).

    python3 tools/cosmetics/pack.py <folder of downloads> <folder for the pictures>

Each material is two pictures. `<name>_detail`: how light the material is against its own mean (red, 128 is
the mean, so an item gives the colour), how rough it is (green), and how high it stands, or for metal where
rust takes hold first (blue). `<name>_normal`: its relief. Then, for each:

    node scripts/scan.mjs <name>_detail.png packages/client/public/cosmetics/<name>_detail.ktx2 --kind data --size 512
    node scripts/scan.mjs <name>_normal.png packages/client/public/cosmetics/<name>_normal.ktx2 --kind normal --size 512

Sources: `assets/scans/cosmetics.json`, all CC0.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

SRC, OUT = Path(sys.argv[1]), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
SIZE = 512


def read(name, box=None, grey=True):
    im = Image.open(SRC / name).convert('RGB')
    if box:
        im = im.crop(box)
    a = np.asarray(im.resize((SIZE + 64, SIZE + 64) if box else (SIZE, SIZE), Image.LANCZOS)).astype(np.float32) / 255
    if box:
        a = tile(a)
    return a @ np.float32([0.2126, 0.7152, 0.0722]) if grey else a


def tile(a):
    """A crop repeats once its last strip is faded into what comes before its first."""
    e = 64
    t = np.linspace(0, 1, e, dtype=np.float32)
    a = a.copy()
    a[:e] = a[:e] * t[:, None, None] + a[-e:] * (1 - t[:, None, None])
    a = a[:-e]
    a[:, :e] = a[:, :e] * t[None, :, None] + a[:, -e:] * (1 - t[None, :, None])
    return a[:, :-e]


def level(a, mean, spread):
    """Move a picture onto a mean and a spread."""
    return np.clip((a - a.mean()) / max(a.std(), 1e-4) * spread + mean, 0, 1)


def write(name, light, rough, high, normal, relief=1.0):
    detail = np.stack([light, rough, high], -1)
    Image.fromarray((np.clip(detail, 0, 1) * 255).round().astype(np.uint8)).save(OUT / f'{name}_detail.png')
    n = normal * 2 - 1
    n[..., :2] = (n[..., :2] - n[..., :2].mean((0, 1))) * relief
    n[..., 2] = np.sqrt(np.clip(1 - (n[..., :2] ** 2).sum(-1), 0.05, 1))
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    Image.fromarray(((n * 0.5 + 0.5) * 255).round().astype(np.uint8)).save(OUT / f'{name}_normal.png')


F = 'Fabric034/Fabric034_1K-JPG_'
height = read(F + 'Displacement.jpg')
write('felt', level(read(F + 'Color.jpg') * 0.6 + height * 0.12, 0.5, 0.055), level(height, 0.9, 0.04), level(height, 0.5, 0.2), read(F + 'NormalGL.jpg', grey=False), 1.1)

# Between two of its seams.
L, box = 'fabric_leather_02_', (575, 40, 575 + 420, 40 + 420)
arm = read(L + 'arm.jpg', box, False)
write('leather', level(read(L + 'diff.jpg', box), 0.5, 0.075), level(arm[..., 1], 0.62, 0.09), level(read(L + 'disp.jpg', box), 0.5, 0.2), read(L + 'nor_gl.jpg', box, False), 1.7)

C, box = 'rough_linen_', (100, 100, 640, 640)
height = read(C + 'disp.jpg', box)
write('canvas', level(read(C + 'diff.jpg', box) * 0.5 + height * 0.2, 0.5, 0.07), level(height, 0.86, 0.04), level(height, 0.5, 0.2), read(C + 'nor_gl.jpg', box, False), 2.2)

M = 'Metal046A/Metal046A_1K-JPG_'
rusty = read('rusty_metal_04_diff.jpg', grey=False)
rust = np.clip((rusty[..., 0] - rusty[..., 2]) * 3.2, 0, 1)
write('metal', level(read(M + 'Color.jpg'), 0.5, 0.05), level(read(M + 'Roughness.jpg'), 0.5, 0.13), rust, read(M + 'NormalGL.jpg', grey=False), 1.5)

W, box = 'wood_table_worn_', (100, 100, 700, 700)
arm = read(W + 'arm.jpg', box, False)
write('wood', level(read(W + 'diff.jpg', box), 0.5, 0.11), level(arm[..., 1], 0.62, 0.08), level(read(W + 'disp.jpg', box), 0.5, 0.2), read(W + 'nor_gl.jpg', box, False), 1.4)
