"""
Corrugated iron that has stood in the desert: python3 tools/timber/iron.py <folder for downloads> <textures folder>
A photographed sheet with its screws (`corrugated_iron_03`), rusting where another photograph (`rusty_metal_sheet`)
does and down from every screw. Poly Haven, CC0. Both tile at two metres, so this does.
"""
import json, os, sys, urllib.request
import numpy as np
from PIL import Image

N = 1024


def get(folder, scan, kind):
    path = f'{folder}/{scan}-{kind}.jpg'
    if not os.path.exists(path):
        ask = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'game-build'}), timeout=90).read()
        with open(path, 'wb') as f:
            f.write(ask(json.loads(ask(f'https://api.polyhaven.com/files/{scan}'))[kind]['2k']['jpg']['url']))
    return np.asarray(Image.open(path).convert('RGB').resize((N, N), Image.LANCZOS), np.float32) / 255


def soft(p, r):
    """Blurred, round the edges of the tile."""
    wave = np.exp(-2 * (np.pi * r * np.fft.fftfreq(N)) ** 2)
    return np.real(np.fft.ifft2(np.fft.fft2(p) * wave[:, None] * wave[None, :])).astype(np.float32)


def main(down, out):
    sheet, sheet_n, sheet_arm = (get(down, 'corrugated_iron_03', k) for k in ('Diffuse', 'nor_gl', 'arm'))
    old, old_arm = get(down, 'rusty_metal_sheet', 'Diffuse'), get(down, 'rusty_metal_sheet', 'arm')
    grey = sheet.mean(-1, keepdims=True)
    zinc = grey / grey.mean() * np.array([0.50, 0.485, 0.45]) * (0.55 + 0.45 * sheet_arm[..., :1] / sheet_arm[..., 0].mean())
    # Rust: where the old sheet is orange, more of it in the valleys, and a run below each screw.
    orange = np.clip((old[..., 0] - old[..., 2]) * 3.2 - 0.25, 0, 1)
    screw = np.clip((sheet[..., 0] - sheet[..., 2] - np.median(sheet[..., 0] - sheet[..., 2])) * 9 - 0.35, 0, 1)
    run = screw.copy()
    for step in range(1, 90):
        run = np.maximum(run, np.roll(screw, step, 0) * (1 - step / 90) * 0.8)
    rust = np.clip(orange * 0.62 + soft(run, 1.5) * 0.9, 0, 1)[..., None]
    brown = old / old.mean() * 0.25 * np.array([1.35, 0.82, 0.55]) * (0.7 + 0.3 * grey / grey.mean())
    # The desert it stands in, blown against it.
    dust = np.clip(soft(old_arm[..., 1], 20) * 1.2 - 0.55, 0, 0.35)[..., None]
    colour = zinc * (1 - rust) + brown * rust
    colour = colour * (1 - dust) + np.array([0.46, 0.25, 0.15]) * dust
    rough = np.clip(0.5 + 0.4 * rust + 0.4 * dust, 0, 1)
    orm = np.concatenate([sheet_arm[..., :1], rough, 0.7 * (1 - rust) * (1 - dust)], -1)
    for name, p in (('color', colour), ('normal', sheet_n), ('orm', orm)):
        Image.fromarray((np.clip(p, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{out}/metal_{name}.jpg', quality=86)


main(*sys.argv[1:3])
