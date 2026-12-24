"""
A render of the horizon as the game's two pictures: python3.11 tools/horizon/pack.py <render.exr> <out prefix>

<out>-color.png  the land's own colour, and in alpha where there is land and not sky.
<out>-light.png  red: how much sun a place gets; green: how much sky (both as square roots, which is
                 where the eye wants the steps); blue: how much air is in between, 0..1.
Also <out>-look.jpg, the two put together under a day's light, to be looked at.
"""
import sys
import numpy as np
import OpenEXR
from PIL import Image

AIR = 14000.0  # metres in which two thirds of a colour is lost to the air


def passes(path):
    """Blender writes each pass as a part of its own; named here by what follows the layer's name."""
    return {name.split('.', 1)[1]: np.asarray(c.pixels, dtype=np.float32) for part in OpenEXR.File(path).parts for name, c in part.channels.items()}


def srgb(v):
    v = np.clip(v, 0, 1)
    return np.where(v < 0.0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - 0.055)


def grow(rgb, solid, steps=24):
    """Land colours carried out into the sky, so no small copy of the picture has a dark edge."""
    rgb, solid = rgb.copy(), solid.copy()
    for _ in range(steps):
        total, count = np.zeros_like(rgb), np.zeros(solid.shape)
        for axis, by in ((0, 1), (0, -1), (1, 1), (1, -1)):
            s = np.roll(solid, by, axis)
            if axis == 0:
                s[0 if by == 1 else -1] = False
            total += np.roll(rgb, by, axis) * s[..., None]
            count += s
        new = ~solid & (count > 0)
        rgb[new] = total[new] / count[new][:, None]
        solid |= new
    rgb[~solid] = rgb[solid].mean(0)
    return rgb


def main(path, out):
    got = passes(path)
    alpha = np.clip(got['Combined'][..., 3], 0, 1)
    colour, sun, sky, far = got['Diffuse Color'], got['Combined_sun'], got['Combined_sky'], got['Depth.Z']
    solid = alpha > 0.5
    # A sample that went between two leaves says the land there is as far as the sky: ask those beside it.
    sound = solid & (far < 20000)
    print(f'{100 * (solid & ~sound).sum() / solid.sum():.1f} % of the land had no distance')
    far = grow(np.where(sound, far, 0)[..., None], sound, 40)[..., 0]
    # Air is smooth: a crown is not nearer than its hill by enough to see.
    far = np.asarray(Image.fromarray(far.astype(np.float32), 'F').resize((far.shape[1] // 8, far.shape[0] // 8), Image.BOX).resize((far.shape[1], far.shape[0]), Image.BILINEAR))
    lum = lambda c: c @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    base = np.maximum(lum(colour), 1e-4)
    a = np.maximum(alpha, 1e-3)[..., None]
    data = np.stack([np.sqrt(np.clip(lum(sun) / base, 0, 1)), np.sqrt(np.clip(lum(sky) / base, 0, 1)), 1 - np.exp(-np.minimum(far, 60000) / AIR)], -1)
    if 'glacier' in out:
        # Under a yellow sun the granite went olive beside the map's own blue-grey walls.
        stone = np.clip((0.5 - base) / 0.2, 0, 1)[..., None]
        colour = colour * (1 - stone) + stone * base[..., None] * np.array([0.93, 0.99, 1.12], np.float32)
    if 'jungle' in out:
        # Wet leaves let light through as well as back, which a plain matt leaf does not: brighter, yellower.
        colour = colour * np.array([1.75, 1.95, 1.25], np.float32)
    if 'outback' in out:
        # As red as the ground the map itself stands on.
        colour = colour * np.array([0.98, 0.80, 0.66], np.float32)
    colour, data = grow(colour / a, solid), grow(data, solid)
    Image.fromarray((np.concatenate([srgb(colour), alpha[..., None]], -1) * 255 + 0.5).astype(np.uint8)).save(out + '-color.png')
    # Light is soft and is a share of what it was drawn with: half the size, four times the samples.
    light = Image.fromarray((np.clip(data, 0, 1) * 255 + 0.5).astype(np.uint8))
    light.resize((light.width // 2, light.height // 8 * 4), Image.LANCZOS).save(out + '-light.png')
    air, blue = np.array([0.50, 0.62, 0.76]), np.array([0.25, 0.42, 0.68])
    look = colour * (data[..., :1] ** 2 * np.array([1.5, 1.42, 1.25]) + data[..., 1:2] ** 2 * np.array([0.36, 0.42, 0.52]))
    look = look * (1 - data[..., 2:]) + air * data[..., 2:]
    look = look * alpha[..., None] + blue * (1 - alpha[..., None])
    Image.fromarray((srgb(look) * 255).astype(np.uint8)).save(out + '-look.jpg', quality=92)
    print(out, colour.shape, 'land', round(float(solid.mean()), 2), 'sun', round(float((data[..., 0] ** 2)[solid].mean()), 2), 'sky', round(float((data[..., 1] ** 2)[solid].mean()), 2))


if __name__ == '__main__':
    main(*sys.argv[1:3])
