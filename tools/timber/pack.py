"""
Photographed boards as a sheet of eight, one above another, each running the sheet's whole length:
  python3 tools/timber/pack.py <folder for downloads> <folder for pictures>
Poly Haven scans (CC0). The joints between the boards are found in the picture and cut away, so a board in
the game (`render/Timber.ts`) is one board in the photograph: its own edges, nails and splits.
"""
import io, json, os, sys, urllib.request
import numpy as np
from PIL import Image

# map: scan, whether its boards stand upright in the picture, how wide a joint is at least (share of the picture)
SHEETS = {'jungle-world': ('weathered_brown_planks', False, 0.055), 'outback-station': ('brown_planks_03', True, 0.08), 'glacier-world': ('wood_planks_grey', True, 0.15)}
WIDE, ROW, ROWS = 2048, 128, 8


def get(folder, scan, kind):
    path = f'{folder}/{scan}-{kind}.jpg'
    if not os.path.exists(path):
        ask = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={'User-Agent': 'game-build'}), timeout=90).read()
        files = json.loads(ask(f'https://api.polyhaven.com/files/{scan}'))
        with open(path, 'wb') as f:
            f.write(ask(files[kind]['4k' if kind != 'arm' else '2k']['jpg']['url']))
    return np.asarray(Image.open(path).convert('RGB').resize((4096, 4096), Image.LANCZOS), np.float32) / 255


def joints(grey, least):
    """Where one board stops and the next starts: the darkest lines, no two nearer than a board is wide."""
    n = len(grey)
    line = np.percentile(grey, 30, axis=1)
    around = np.convolve(np.concatenate([line[-60:], line, line[:60]]), np.ones(121) / 121, 'valid')
    dark = around - line
    found = []
    for i in np.argsort(-dark):
        if dark[i] < 0.03:
            break
        if all(min(abs(i - j), n - abs(i - j)) > least * n for j in found):
            found.append(int(i))
    return sorted(found)


def main(down, out):
    os.makedirs(down, exist_ok=True)
    os.makedirs(out, exist_ok=True)
    for level, (scan, upright, least) in SHEETS.items():
        colour, normal, arm = (get(down, scan, k) for k in ('Diffuse', 'nor_gl', 'arm'))
        if upright:  # a quarter turn to the left: what pointed up points left
            colour, normal, arm = (np.rot90(p) for p in (colour, normal, arm))
            normal = np.stack([1 - normal[..., 1], normal[..., 0], normal[..., 2]], -1)
        cut = joints(colour.mean(-1), least)
        spans = [(a, b if b > a else b + 4096) for a, b in zip(cut, cut[1:] + cut[:1])]
        print(level, scan, len(spans), 'boards', [b - a for a, b in spans])
        sheets = {k: np.zeros((ROW * ROWS, WIDE, 3), np.float32) for k in ('color', 'normal')}
        for r in range(ROWS):
            a, b = spans[r % len(spans)]
            trim = round((b - a) * 0.05)
            rows = np.arange(a + trim, b - trim) % 4096
            # More rows than boards: the second time round a board starts half way along and is turned over.
            again = r >= len(spans)

            def strip(p):
                s = p[rows]
                s = np.roll(s, 1730, 1)[::-1, ::-1] if again else s
                im = [Image.fromarray(s[..., k].copy(), 'F').resize((WIDE, ROW), Image.LANCZOS) for k in range(3)]
                return np.stack([np.asarray(i) for i in im], -1)
            c, n, m = strip(colour), strip(normal), strip(arm)
            if again:
                n[..., :2] = 1 - n[..., :2]
            sheets['color'][r * ROW:(r + 1) * ROW] = c * (0.35 + 0.65 * m[..., :1])
            sheets['normal'][r * ROW:(r + 1) * ROW] = n
        for k, p in sheets.items():
            Image.fromarray((np.clip(p, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{out}/{level}-{k}.png')


main(*sys.argv[1:3])
