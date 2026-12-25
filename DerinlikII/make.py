#!/usr/bin/env python3
"""Builds DERİNLİK II on the first game's engine.

Takes DerinlikWeb/game.html (core: renderer, player, camcorder, audio, menus, save) and swaps the story:
the chapter registry, the title screen, the save key. src/ holds the new game: systems.js (cold, battery, figures, the first
game's legacy) and one file per chapter; i18n/*.json its translations (20 languages). The page is written to
DerinlikII/build/game2.html, then DerinlikWeb/build.py bundles it with the shared fx-* modules, models and textures.

Usage (repository root): python3 DerinlikII/make.py [--offline] [--out DerinlikII/dist/index.html]
"""
import argparse, json, pathlib, re, subprocess, sys

here = pathlib.Path(__file__).resolve().parent
web = here.parent / "DerinlikWeb"
ap = argparse.ArgumentParser()
ap.add_argument("--offline", action="store_true")
ap.add_argument("--out", default=str(here / "dist" / "index.html"))
args, rest = ap.parse_known_args()   # the rest goes on to build.py

src = (web / "game.html").read_text(encoding="utf-8")
PARTS = ["systems.js", "realism.js", "kit.js", "chapters.js", "kamp.js", "kuyu.js", "gol.js", "kaynak.js"]   # in this order: each may use the ones before it
chapters = "\n".join((here / "src" / f).read_text(encoding="utf-8") for f in PARTS)


def swap(old, new, count=1, regex=False):
    global src
    n = len(re.findall(old, src, flags=re.S)) if regex else src.count(old)
    if n < 1:
        sys.exit(f"make.py: the core changed, not found: {old[:70]!r}")
    src = re.sub(old, new, src, count=count, flags=re.S) if regex else src.replace(old, new, count)


# story: the new chapters after the core's stalker class (they extend it), and a registry with only them
swap("/* ================================================================ CHAPTER 1 — SAKARYA: KAPI */",
     chapters + "\n/* ================================================================ (first game) CHAPTER 1 — SAKARYA: KAPI */")
swap(r"const CHAPTERS = \[.*?\n\];",
     """const CHAPTERS = [
  { place: 'KERGUELEN-78', title: 'İSTASYON', year: '2029', build: () => buildIstasyon() },
  { place: 'ESKİ KAMP', title: 'YEDİ KİŞİ', year: '2029', build: () => buildKamp() },
  { place: 'KUYU', title: '3.712 M', year: '2029', build: () => buildKuyu() },
  { place: 'GÖL', title: 'BEŞİNCİ YAPI', year: '2029', build: () => buildGol() },
  { place: 'KAYNAK', title: 'HİÇ DOĞMAMIŞ OLANLAR', year: '----', build: () => buildKaynak() },
];""", regex=True)
# no save of the first game on this device: three questions before a new game (a headset starts straight away)
swap("$('startBtn').addEventListener('click', () => ready.then(() => begin(null)));", "$('startBtn').addEventListener('click', () => ready.then(() => askPast(() => begin(null))));")
# languages: the first game's list; every one has a file here for the sequel's own texts, on top of the first game's
texts = {}   # the first game's table with the sequel's own on top; strings.py tells which language still misses what
for f in sorted((web / "i18n").glob("*.json")):
    if f.stem == "source": continue
    own = here / "i18n" / f.name
    texts[f.stem] = {**json.loads(f.read_text(encoding="utf-8")), **(json.loads(own.read_text(encoding="utf-8")) if own.exists() else {})}
swap("{/*I18N*/}", json.dumps(texts, ensure_ascii=False).replace("</", "<\\/"))
# saves and storage: its own key; never touch the first game's keys
swap("const SAVE_KEY = 'derinlik.save.v2';", "const SAVE_KEY = 'derinlik2.save.v1';")
swap("try { localStorage.removeItem('derinlik.save.v1'); } catch (_) {} // the old story's saves do not fit the new one", "")
swap("s.chapter < 4", "s.chapter < CHAPTERS.length")
swap('<p class="note" id="endStats"></p>', '<p class="note" id="endStats"></p>\n    <p class="lede" id="endNext" style="border-left:2px solid var(--rec);padding-left:.9rem"></p>')
swap("localStorage.setItem('derinlik.legacy.v1'", "void ('derinlik.legacy.v1'")
# title screen: on a low screen (a phone held sideways) the buttons stay at the bottom edge while the text scrolls
swap("</style>", "@media (max-height: 520px) { #start .row { position: sticky; bottom: 0; padding-block: .7rem; background: linear-gradient(transparent, #070707 35%); z-index: 1; } #start .screen-inner { gap: .7rem; padding-block: 1rem 0; } #start .lang { padding-bottom: 1rem; } }\n</style>")
swap("card('03.17\\'den önce oraya var.<br>Bundan sonra kimse sana inanmayacak.', 4200);", "card('78° GÜNEY · 03.17<br>Son sinyal buradan geldi.', 4200);")
swap("<title>Derinlik · The Depths</title>", "<title>DERİNLİK II · 78° Güney</title>")
swap('<div class="eyebrow">Birinci şahıs psikolojik korku · 4 bölüm · 7 son</div>', '<div class="eyebrow">Birinci şahıs psikolojik korku · 5 bölüm · 6 son</div>')
# one line, so the start button stays on the first screen
swap("<h1>DERİNLİK</h1>", '<h1 style="font-size:min(11.5vw,4.7rem,17vh);white-space:nowrap">DERİNLİK II</h1>')
swap('<p class="sub">THE DEPTHS: ECHOES OF THE FORGOTTEN</p>', '<p class="sub">78° GÜNEY</p>')
swap(r'<p class="lede">2028\. Ekin Yalın.*?</p>',
     '<p class="lede">2029, kutup gecesi. Dört merkez bir şeyi içeride tutmak için kurulmuştu; KAYIT 00 son sinyalin 78° Güney\'den geldiğini söylüyordu. '
     'Ekin, kaseti gönderen terk edilmiş sondaj istasyonuna iniyor. İlk oyunu bu tarayıcıda bitirdiysen, dünya senin bıraktığın gibi.</p>', regex=True)

out = here / "build" / "game2.html"
out.parent.mkdir(exist_ok=True)
out.write_text(src, encoding="utf-8")
cmd = [sys.executable, str(web / "build.py"), "--src", str(out), "--out", str(pathlib.Path(args.out).resolve())] + (["--offline"] if args.offline else []) + rest
sys.exit(subprocess.call(cmd))
