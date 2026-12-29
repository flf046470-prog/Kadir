#!/usr/bin/env python3
"""The picture all round, made light enough for Meta (2.3 MB, JPEG quality 80 or better).

    python3 scripts/pack-panorama.py <whole.png> <out.jpg>          # needs opencv-python-headless

What weighs is grain: leaf litter, bark and grass, a pixel or two across. It is smoothed with its edges kept
(a bilateral filter), harder towards one's feet and overhead, so that trunks, ledges and the cage stay sharp.
"""
import io
import sys

import cv2
import numpy as np
from PIL import Image

MOST = 2_290_000
source, out = sys.argv[1:3]
whole = np.asarray(Image.open(source).convert('RGB'))
h, w = whole.shape[:2]
lat = 90 - (np.arange(h) + 0.5) / h * 180
# 0 at the horizon, 1 from 40 degrees under it and 70 over it.
away = np.clip(np.where(lat < 0, -lat / 40, (lat - 30) / 40), 0, 1)[:, None, None].astype(np.float32)


def smooth(strength, times):
    picture = whole
    for _ in range(times):
        picture = cv2.bilateralFilter(picture, 9, strength, 4)
    return picture.astype(np.float32)


for near, far in ((12, 40), (22, 60), (32, 80), (45, 110), (48, 118), (53, 130), (60, 150), (80, 200)):
    mixed = smooth(near, 2) * (1 - away) + smooth(far, 4) * away
    data = io.BytesIO()
    Image.fromarray(np.clip(mixed + 0.5, 0, 255).astype(np.uint8)).save(data, 'JPEG', quality=80, optimize=True, progressive=True)
    print(f'strength {near}/{far}: {data.tell() / 1e6:.2f} MB')
    if data.tell() <= MOST:
        with open(out, 'wb') as f:
            f.write(data.getvalue())
        break
else:
    sys.exit('too heavy however smooth')
