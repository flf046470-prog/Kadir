#!/usr/bin/env python3
"""Builds DERİNLİK III on the first game's engine and the second game's systems (cold, battery, light, sound, weather).

Usage (repository root): python3 DerinlikIII/make.py [--offline] [--shared] [--quest] [--out DerinlikIII/dist/index.html]
Same idea as DerinlikII/make.py: take DerinlikWeb/game.html, swap the story, let DerinlikWeb/build.py bundle the page.
"""
import argparse, json, pathlib, re, subprocess, sys

here = pathlib.Path(__file__).resolve().parent
web, two = here.parent / "DerinlikWeb", here.parent / "DerinlikII"
ap = argparse.ArgumentParser()
ap.add_argument("--offline", action="store_true")
ap.add_argument("--out", default=str(here / "dist" / "index.html"))
args, rest = ap.parse_known_args()   # the rest goes on to build.py

src = (web / "game.html").read_text(encoding="utf-8")
PARTS = [two / "src" / f for f in ("systems.js", "realism.js", "kit.js")] + [here / "src" / f for f in ("kulak.js", "ortak.js", "tren.js", "baykal.js", "taklamakan.js", "jirisan.js", "kii.js", "ladakh.js", "son.js")]
chapters = "\n".join(f.read_text(encoding="utf-8") for f in PARTS)


def swap(old, new, count=1, regex=False):
    global src
    n = len(re.findall(old, src, flags=re.S)) if regex else src.count(old)
    if n < 1:
        sys.exit(f"make.py: the core changed, not found: {old[:70]!r}")
    src = re.sub(old, lambda m: new, src, count=count, flags=re.S) if regex else src.replace(old, new, count)


swap("/* ================================================================ CHAPTER 1 — SAKARYA: KAPI */",
     chapters + "\n/* ================================================================ (first game) CHAPTER 1 — SAKARYA: KAPI */")
swap(r"const CHAPTERS = \[.*?\n\];",
     """const CHAPTERS = [
  { place: 'AKTARMA', title: 'GECE TRENİ', year: '2030', build: () => buildTren() },
  { place: 'BAYKAL', title: 'BUZUN ALTINDAKİ KULAK', year: '2030', build: () => buildBaykal() },
  { place: 'TAKLAMAKAN', title: 'KUMUN SAATİ', year: '2030', build: () => buildTaklamakan() },
  { place: 'JIRISAN', title: 'AYNI KORİDOR', year: '2030', build: () => buildJirisan() },
  { place: 'KII', title: 'KİMSENİN AÇMADIĞI TELEFON', year: '2030', build: () => buildKii() },
  { place: 'LADAKH', title: 'ÜÇ ÇİZGİ', year: '2030', build: () => buildLadakh() },
  { place: 'SON VAGON', title: 'BEŞ KELİME', year: '03.17', build: () => buildSon() },
];""", regex=True)
texts = {}
for f in sorted((web / "i18n").glob("*.json")):
    if f.stem == "source": continue
    texts[f.stem] = json.loads(f.read_text(encoding="utf-8"))
    for d in (two, here):
        if (d / "i18n" / f.name).exists(): texts[f.stem].update(json.loads((d / "i18n" / f.name).read_text(encoding="utf-8")))
swap("{/*I18N*/}", json.dumps(texts, ensure_ascii=False).replace("</", "<\\/"))
swap("const SAVE_KEY = 'derinlik.save.v2';", "const SAVE_KEY = 'derinlik3.save.v1';")
swap("try { localStorage.removeItem('derinlik.save.v1'); } catch (_) {} // the old story's saves do not fit the new one", "")
swap("s.chapter < 4", "s.chapter < CHAPTERS.length")
swap("localStorage.setItem('derinlik.legacy.v1'", "void ('derinlik.legacy.v1'")
swap("</style>", (here / "src" / "style.css").read_text(encoding="utf-8") + "\n</style>")
swap("card('03.17\\'den önce oraya var.<br>Bundan sonra kimse sana inanmayacak.', 4200);", "card('03.17 · BEŞ SİNYAL<br>Bizi kim uyandırdı?', 4200);")
swap("<title>Derinlik · The Depths</title>", "<title>DERİNLİK III · Beş Sinyal</title>")
swap('<div class="eyebrow">Birinci şahıs psikolojik korku · 4 bölüm · 7 son</div>', '<div class="eyebrow">Birinci şahıs psikolojik korku · 7 bölüm · 5 son</div>')
swap("<h1>DERİNLİK</h1>", '<h1 style="font-size:min(11.5vw,4.7rem,17vh);white-space:nowrap">DERİNLİK III</h1>')
swap('<p class="sub">THE DEPTHS: ECHOES OF THE FORGOTTEN</p>', '<p class="sub">BEŞ SİNYAL</p>')
swap(r'<p class="lede">2028\. Ekin Yalın.*?</p>', '<p class="lede">2030. Aynı gece beş yerden aynı soru geldi: “Bizi kim uyandırdı?” Ekin nereden bindiğini hatırlamadığı bir gece treninde uyanıyor. Beş durak var, dönüş yok.</p>', regex=True)
swap("<dt>C / Ctrl</dt>", "<dt>R (basılı tut)</dt><dd>Kulak ver: kıpırdamadan dinle, sesin yönünü gör</dd>\n      <dt>C / Ctrl</dt>")

out = here / "build" / "game3.html"
out.parent.mkdir(exist_ok=True)
out.write_text(src, encoding="utf-8")
cmd = [sys.executable, str(web / "build.py"), "--src", str(out), "--out", str(pathlib.Path(args.out).resolve())] + (["--offline"] if args.offline else []) + rest
sys.exit(subprocess.call(cmd))
