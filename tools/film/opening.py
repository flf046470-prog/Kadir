"""The opening of the store film: a kangaroo through forest, ice and dunes, two real ones boxing, and the blow the game
bursts out of.

    python3 -I tools/film/opening.py <footage dir> <cage shot .mp4> <out .mp4> [--still <frame> <png>]

What the footage is, whose, and under which licence: `assets/trailer/footage.json`. The files themselves are not
committed: both licences forbid handing the clips on as they are. `edit-shorts.mjs` cuts the rest of the film on.
"""
import json, subprocess, sys
from pathlib import Path

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

FF = imageio_ffmpeg.get_ffmpeg_exe()
W, H, FPS = 1920, 1080, 30


def frames(path, start, count, width, height):
    """Every frame as it was filmed. Played at 30 a second, a clip of 24 or 25 runs a fifth faster and never stutters."""
    raw = subprocess.Popen([FF, '-v', 'error', '-ss', f'{start:.4f}', '-i', str(path), '-frames:v', str(count), '-vf', f'scale={width}:{height}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], stdout=subprocess.PIPE)
    for _ in range(count):
        data = raw.stdout.read(width * height * 3)
        if len(data) < width * height * 3:
            break
        yield np.frombuffer(data, np.uint8).reshape(height, width, 3)
    raw.stdout.close()
    raw.wait()


def crop(image, cx, cy, width):
    """`width` pixels of the picture round a point, as a full frame."""
    ih, iw = image.shape[:2]
    height = width * H / W
    x = min(max(cx - width / 2, 0), iw - width)
    y = min(max(cy - height / 2, 0), ih - height)
    return np.asarray(Image.fromarray(image).resize((W, H), Image.LANCZOS, box=(x, y, x + width, y + height)))


ease = lambda t: t * t * (3 - 2 * t)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
VIGNETTE = (1 - 0.42 * np.clip(np.hypot((xx - W / 2) / W, (yy - H / 2) / H) * 1.45 - 0.35, 0, 1) ** 1.5)[..., None]
grain = np.random.default_rng(7)


def grade(image, warm=1.0, lift=1.0):
    """One look over footage from three cameras: deeper shadows, warm light, a little grain."""
    c = (image.astype(np.float32) / 255) ** (1 / lift)
    c = c + 0.16 * (c - 0.5) * (1 - np.abs(2 * c - 1))
    grey = c.mean(-1, keepdims=True)
    c = grey + (c - grey) * 0.92
    c *= np.array([1 + 0.05 * warm, 1.0, 1 - 0.07 * warm], np.float32)
    c = c * VIGNETTE + grain.normal(0, 0.012, (H, W, 1)).astype(np.float32)
    return (np.clip(c, 0, 1) * 255).astype(np.uint8)


# The fight is in 4K, on a tripod, in a memorial park: flowers and plaques lie on the lawn behind. In a film that is
# selling something they have no place, so grass from beside each is laid over it wherever no kangaroo is in front.
#            x     y     w    h    from dx, dy   (of a 1920 frame)
PATCHES = [(1250, 530, 84, 92, 96, 4), (1468, 520, 82, 96, -84, 4), (1552, 588, 112, 34, 0, 36), (1684, 528, 92, 78, 98, 4)]


def lawn(plate):
    clean = plate.copy()
    for x, y, w, h, dx, dy in PATCHES:
        x, y, w, h, dx, dy = (2 * v for v in (x, y, w, h, dx, dy))
        ramp = lambda n: np.clip(np.minimum(np.arange(n), np.arange(n)[::-1]) / 18, 0, 1)
        a = (ramp(h)[:, None] * ramp(w)[None])[..., None]
        clean[y:y + h, x:x + w] = clean[y:y + h, x:x + w] * (1 - a) + plate[y + dy:y + dy + h, x + dx:x + dx + w] * a
    return clean


def tidy(frame, plate, clean):
    out = frame.copy()
    for x, y, w, h, _, _ in PATCHES:
        s = np.s_[2 * y:2 * (y + h), 2 * x:2 * (x + w)]
        far = np.abs(frame[s].astype(np.float32) - plate[s]).mean(-1)
        there = Image.fromarray((np.clip((far - 16) / 22, 0, 1) * 255).astype(np.uint8)).resize((w // 3, h // 3), Image.BOX).resize((2 * w, 2 * h), Image.BICUBIC)
        a = np.clip(np.asarray(there, np.float32) / 255 * 1.6, 0, 1)[..., None]
        out[s] = (frame[s] * a + clean[s] * (1 - a)).astype(np.uint8)
    return out


# Clip, seconds in, frames, warmth, how far the camera pushes in: the forest, the ice and the red dunes the game's
# three maps are of, and an eye that turns to the fight.
SCENES = [
    ('leap.mp4', 3.10, 66, 0.3, 0.05),
    ('leap.mp4', 8.05, 14, 0.3, 0.02),
    ('worlds.mp4', 2.76, 40, 0.3, 0.03),
    ('worlds.mp4', 7.05, 44, 0.0, 0.03),
    ('worlds.mp4', 13.80, 30, 0.2, 0.06),
    ('leap.mp4', 8.76, 18, 0.3, 0.04),
]

# Where the two worlds meet: the real pair and the game's stand alike, so each is cropped until they lie on each other.
REAL = (1000 * 2, 563 * 2, 1700 * 2)
GAME = (972, 492, 968)
BLOW = (937, 277)
FIGHT = 33.20
JABS = (34.60, 35.88)
TURN = 36.40
# Between the first blow and the second the camera is in close: heads, arms and claws.
CLOSE = (985 * 2, 335 * 2, 1080 * 2)


def film(footage, cage):
    footage = Path(footage)
    for clip, start, count, warm, push in SCENES:
        for i, f in enumerate(frames(footage / clip, start, count, W, H)):
            sharp = np.asarray(Image.fromarray(crop(f, W / 2, H * 0.48, W * (0.99 - push * i / count))).filter(ImageFilter.UnsharpMask(2.2, 55, 2)))
            shot = grade(sharp, warm)
            yield (shot * min(1, i / 14)).astype(np.uint8) if (clip, start) == SCENES[0][:2] else shot

    sample = np.stack([f for k, f in enumerate(frames(footage / 'box.mp4', FIGHT - 6, 240, 3840, 2160)) if k % 16 == 0])
    plate = np.median(sample, 0).astype(np.float32)
    del sample
    clean = lawn(plate)
    game = [f for f in frames(cage, 0, 165, W, H)]
    count = round((TURN - FIGHT) * 25)
    shake = 0.0
    last = None
    for i, f in enumerate(frames(footage / 'box.mp4', FIGHT, count, 3840, 2160)):
        t = FIGHT + i / 25
        near = ease(min(1, i / 34))
        width = 3600 + (REAL[2] - 3600) * near
        hit = next((j for j in JABS if 0 <= t - j < 0.095), None)
        if hit is not None and t - hit < 0.045:
            shake = 1.0
        shake *= 0.8
        jolt = 16 * shake * np.array([np.sin(i * 2.7), np.cos(i * 3.9)])
        if hit is not None:
            # For a blink, the same blow in the game.
            k = 8 * JABS.index(hit) + round((t - hit) * 25)
            yield crop(game[k], GAME[0] + jolt[0], GAME[1] + jolt[1], GAME[2])
            continue
        last = tidy(f, plate, clean)
        if JABS[0] < t < JABS[1]:
            drift = 1 - 0.05 * (t - JABS[0]) / (JABS[1] - JABS[0])
            yield grade(crop(last, CLOSE[0] + jolt[0], CLOSE[1] + jolt[1], CLOSE[2] * drift), 0.7)
            continue
        yield grade(crop(last, REAL[0] + jolt[0], REAL[1] + jolt[1], width), 0.7)

    # The blow that lands: a held breath, and the game's world comes out of it in a ring.
    held = grade(crop(last, *REAL), 0.7).astype(np.float32)
    first = 8
    far = np.hypot(xx - BLOW[0], (yy - BLOW[1]) * 1.05)
    around = np.arctan2(yy - BLOW[1], xx - BLOW[0])
    phase = np.random.default_rng(3).uniform(0, 6.28, 40)
    rough = sum(np.sin(around * k + phase[k]) / k ** 0.75 for k in range(2, 40)).astype(np.float32)
    rough /= np.abs(rough).max()
    embers = np.random.default_rng(5)
    heading, pace, size = embers.uniform(0, 6.28, 170), embers.uniform(0.75, 1.35, 170), embers.uniform(2, 6.5, 170)
    for i in range(3):
        yield np.clip(held * (1 + 0.10 * i), 0, 255).astype(np.uint8)
    BURST, BACK = 13, 34
    for i, g in enumerate(game[first:]):
        out = ease(min(1, i / BACK))
        width = GAME[2] + (W - GAME[2]) * out
        cx, cy = GAME[0] + (W / 2 - GAME[0]) * out, GAME[1] + (H / 2 - GAME[1]) * out
        here = crop(g, cx, cy, width) if out < 1 else g
        if i < BURST:
            size_now = 2300 * ((i + 1) / BURST) ** 1.7
            radius = size_now * (1 + 0.13 * rough)
            inside = np.clip((radius - far) / 10, 0, 1)[..., None]
            edge = far - radius
            wide = 26 + 0.05 * size_now
            # White-hot on the line itself, gold beside it, a deep orange trailing outwards.
            core = np.exp(-(edge / (0.22 * wide)) ** 2)[..., None]
            gold = np.exp(-(edge / (0.62 * wide)) ** 2)[..., None]
            heat = np.exp(-np.clip(edge, 0, None) / (1.9 * wide))[..., None] * (1 - inside)
            sparks = Image.new('L', (W, H))
            draw = ImageDraw.Draw(sparks)
            for a, v, s in zip(heading, pace, size):
                d = size_now * v
                x, y = BLOW[0] + np.cos(a) * d, BLOW[1] + np.sin(a) * d
                tail = 10 + 0.05 * size_now
                draw.line((x - np.cos(a) * tail, y - np.sin(a) * tail, x, y), fill=255, width=max(1, round(s)))
            sparks = np.asarray(sparks.filter(ImageFilter.GaussianBlur(1.4)), np.float32)[..., None] / 255
            push = held * (1 - 0.35 * i / BURST)
            mix = push * (1 - inside) + here * inside + heat * np.array([150, 48, 6], np.float32) + gold * np.array([255, 150, 30], np.float32) * 0.9 + core * np.array([255, 235, 190], np.float32) + sparks * np.array([255, 200, 110], np.float32)
            here = np.clip(mix, 0, 255).astype(np.uint8)
        yield here


if __name__ == '__main__':
    footage, cage, out = sys.argv[1:4]
    writer = subprocess.Popen([FF, '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-', '-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', out], stdin=subprocess.PIPE)
    n = 0
    for f in film(footage, cage):
        writer.stdin.write(f.tobytes())
        n += 1
    writer.stdin.close()
    writer.wait()
    before = sum(scene[2] for scene in SCENES)
    at = lambda t: round((before + (t - FIGHT) * 25) / FPS, 3)
    print(json.dumps({'seconds': round(n / FPS, 3), 'blows': [at(j) for j in JABS], 'hit': round(at(TURN) + 3 / FPS, 3)}))
