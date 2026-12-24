"""Real land as a round grid of heights about a place to stand: elevation tiles (USGS 3DEP, public domain)."""
import math, os, urllib.request
import numpy as np
from PIL import Image

TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'


def _tile(cache, z, x, y):
    path = os.path.join(cache, f'{z}-{x}-{y}.png')
    if not os.path.exists(path):
        with urllib.request.urlopen(TILES.format(z=z, x=x, y=y), timeout=30) as r:
            data = r.read()
        with open(path, 'wb') as f:
            f.write(data)
    p = np.asarray(Image.open(path).convert('RGB'), dtype=np.float64)
    return p[..., 0] * 256 + p[..., 1] + p[..., 2] / 256 - 32768


class Dem:
    """Heights within `reach` metres of a place, at the metres a pixel that `zoom` gives there."""

    def __init__(self, cache, lat, lon, reach, zoom):
        os.makedirs(cache, exist_ok=True)
        n = 2 ** zoom
        self.cx = (lon + 180) / 360 * n * 256
        self.cy = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n * 256
        self.pixel = 40075016.686 * math.cos(math.radians(lat)) / (n * 256)
        r = reach / self.pixel + 3
        x0, x1 = int((self.cx - r) // 256), int((self.cx + r) // 256)
        y0, y1 = int((self.cy - r) // 256), int((self.cy + r) // 256)
        from concurrent.futures import ThreadPoolExecutor
        where = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
        with ThreadPoolExecutor(8) as pool:
            got = list(pool.map(lambda p: _tile(cache, zoom, *p), where))
        w = x1 - x0 + 1
        self.h = np.block([[got[j * w + i] for i in range(w)] for j in range(y1 - y0 + 1)])
        self.ox, self.oy = x0 * 256, y0 * 256

    def at(self, east, north):
        """Bicubic (Catmull-Rom): straight lines between samples 10 m apart show as facets on a ridge."""
        u = self.cx + east / self.pixel - self.ox - 0.5
        v = self.cy - north / self.pixel - self.oy - 0.5
        iu, iv = np.floor(u).astype(int), np.floor(v).astype(int)
        fu, fv = u - iu, v - iv
        w = lambda t: (((-0.5 * t + 1) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + 0.5) * t, (0.5 * t - 0.5) * t * t)
        wu, wv = w(fu), w(fv)
        out = np.zeros_like(u)
        for j in range(4):
            y = np.clip(iv + j - 1, 0, self.h.shape[0] - 1)
            for i in range(4):
                out += self.h[y, np.clip(iu + i - 1, 0, self.h.shape[1] - 1)] * wu[i] * wv[j]
        return out


def round_grid(angles, rings, near, far):
    a = np.arange(angles) / angles * 2 * math.pi
    r = near * (far / near) ** (np.arange(rings) / (rings - 1))
    return a[:, None], r[None, :]
