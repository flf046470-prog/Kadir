"""Scores the trilogy's trailers from the cut in timeline.json (film.mjs). The instruments are DerinlikSteam/tools/soundtrack.py's:
oscillators and noise made here, no samples. Usage: python3 score.py <timeline.json> <out.wav>
"""
import json, pathlib, sys, wave
import numpy as np
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "DerinlikSteam/tools"))
from soundtrack import SR, band, boom, breath, chirp, env, footstep, heartbeat, put, reverb, rng, static, thump, whisper


def ring(dur=1.6):
    """An old telephone: two bells struck twenty times a second."""
    t = np.arange(int(dur * SR)) / SR
    bell = sum(np.sin(2 * np.pi * f * t) * a for f, a in ((1180, 1), (1420, .8), (2830, .35), (3410, .25)))
    return bell * (.55 + .45 * np.sign(np.sin(2 * np.pi * 20 * t))) * np.minimum(1, t / .01) * np.exp(-np.maximum(t - dur + .35, 0) / .09)


def rails(dur):
    """The night train: two wheels over a joint, again and again."""
    out = np.zeros(int(dur * SR) + SR)
    for k in np.arange(0, dur, .92):
        for d in (0, .13, .46, .59):
            h = thump(64, .2, 1.1) * .5; i = int((k + d) * SR); out[i:i + len(h)] += h[:len(out) - i]
    return band(out[:int(dur * SR)], lo=40, hi=900) + band(rng.standard_normal(int(dur * SR)), lo=50, hi=240) * .12


def wind(dur, lo=240, hi=900):
    t = np.arange(int(dur * SR)) / SR
    return band(rng.standard_normal(len(t)), lo=lo, hi=hi) * (.6 + .4 * np.sin(2 * np.pi * .5 * t)) * np.minimum(1, t / .2) * np.minimum(1, (dur - t) / .2)


def riser(dur):
    """Pulls towards a cut: a climbing cluster and hiss, stopped dead."""
    t = np.arange(int(dur * SR)) / SR; k = t / dur
    saw = lambda f: 2 * ((np.cumsum(f * (1 + k ** 2 * .5)) / SR) % 1) - 1
    return (band(saw(220) + saw(233) + saw(311), lo=200, hi=3200) * .35 + band(rng.standard_normal(len(t)), lo=1500) * .3) * k ** 2.6


def main(tl_path, out_path):
    tl = json.load(open(tl_path)); shots = tl["shots"]; total = tl["frames"] / tl["fps"]; n = int(total * SR); t = np.arange(n) / SR
    end = next(s["start"] for s in shots if s["kind"] == "end"); hush = next((s["start"] for s in shots if s["kind"] == "behind"), end)
    rise = np.clip(t / hush, 0, 1) ** 1.4 * (t < hush)
    bed, hits, dry = np.zeros((2, n)), np.zeros((2, n)), np.zeros((2, n))
    drone = np.sin(2 * np.pi * 55 * t) + .7 * np.sin(2 * np.pi * 82.6 * t) + .35 * np.sin(2 * np.pi * 110.4 * t) * (.5 + .5 * np.sin(2 * np.pi * .13 * t)) + .3 * np.sin(2 * np.pi * 36.7 * t)
    put(bed, 0, drone * np.clip(t / 1.5, 0, 1) * (.4 + .6 * rise) * (t < hush), .15)
    saw = lambda f: 2 * ((t * f) % 1) - 1
    put(bed, 0, band(saw(220) + saw(220.9) + .6 * saw(329.6) + .5 * saw(233.1), lo=150, hi=1500) * rise ** 2, .034)
    reveal = None
    for i, s in enumerate(shots):
        a, d, kind, name = s["start"], s["dur"], s["kind"], s["name"]
        cut = i > 0 and shots[i - 1]["g"] != s["g"]
        if kind == "card":
            put(hits, a, static(.45), .05)
            if i: put(hits, a, boom(3.2), .55); put(hits, a + .5, chirp(), .05); put(dry, max(0, a - .9), riser(.9), .05)
        elif kind == "pulse":
            put(hits, a, boom(1.1), .5); put(hits, a, static(.3), .09); put(hits, a + .02, whisper(.8), .12, pan=-.4 + .4 * (i % 3))
        elif kind == "step":
            put(hits, a, thump(58, .6, .9), .8); put(hits, a, static(.12), .06)
        elif kind == "end":
            put(hits, a, boom(6.0), .95); put(hits, a, static(.7), .05)
            for k in range(5): put(hits, a + (14 + k * 5) / tl["fps"], chirp() * .8, .03, pan=-.6 + .3 * k)
        elif kind == "behind":
            put(dry, a + .1, whisper(1.0), .13); r = reveal = a + .36 * d
            put(hits, r, static(.5), .17); put(hits, r, boom(2.4), .85); put(hits, r + .05, riser(.6)[::-1], .12)
        else:
            if tl["shots"][0]["kind"] != "card" and i: put(hits, a, thump(90, .35, .6), .22)          # no cards in the app preview: the cuts carry the beat
            if kind == "enemy":
                for k in np.arange(.2, d, .7): put(hits, a + k, thump(72, .3, .5), .34, pan=.45)
                put(hits, a + .5, whisper(min(2.2, d)), .11, pan=.4)
        if s.get("camAt") or kind == "cam":
            up = s.get("camAt") or a + .1; put(dry, up, chirp(), .05); put(hits, up + .2, whisper(1.8), .08, pan=.35)
        if name in ("corridor", "c0", "c1", "c2", "wake", "last"): put(hits, a, rails(d), .16)
        if name in ("whiteout", "storm", "baikal", "listen", "below"): put(bed, a, wind(d), .3)
        if name in ("sand", "dish"): put(bed, a, wind(d, 400, 2600), .5 if name == "sand" else .22)
        if name == "box": put(hits, a + .25, ring(1.3), .055, pan=.1)
        if name == "ray": put(dry, a + .5, breath(1.9), .12)
        if name == "cellar": put(hits, a + .7, footstep(), .22); put(hits, a + 1.35, footstep(), .22); put(hits, a + 2.0, footstep(), .22)
    beat, first = hush * .3, next((s["start"] for s in shots if s["kind"] == "pulse"), hush)
    while beat < hush - .3:
        k = np.clip((beat - hush * .3) / max(first - hush * .3, 1), 0, 1); put(hits, beat, heartbeat(), .3 + .35 * k); beat += 1.02 - .46 * k
    mix = reverb(bed + hits, wet=.3)
    if reveal is not None:
        duck = np.ones(n); hold = (t >= hush) & (t < reveal); duck[hold] = np.maximum(.05, 1 - (t[hold] - hush) / .12); mix *= duck
    mix += dry; mix *= np.clip((total - t) / .7, 0, 1); mix = np.tanh(mix / np.max(np.abs(mix)) * 2.1) / np.tanh(2.1); mix *= 10 ** (-1.2 / 20) / np.max(np.abs(mix))
    with wave.open(out_path, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix.T * 32767).astype("<i2").tobytes())
    print(f"{out_path}: {total:.1f} s, RMS {20 * np.log10(np.sqrt(np.mean(mix ** 2))):.1f} dBFS")


if __name__ == "__main__": main(sys.argv[1], sys.argv[2])
