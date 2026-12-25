#!/usr/bin/env python3
"""Builds DERİNLİK: Üçleme — the three games as one app: chapter one free, the rest one purchase, optional packs (0.99 USD each).

    python3 DerinlikUcleme/make.py            # www/: the iPhone and iPad app's pages (ios/ copies them: npx cap sync ios)
    python3 DerinlikUcleme/make.py --quest    # quest/: the Meta Quest web app (index.html is the first game: an installed
                                              #   immersive app has no flat page to start on; the menu is menu.html)
Models, textures and fonts are written once (assets.js, fonts.css) and shared by the three games.
"""
import argparse, json, pathlib, re, shutil, subprocess, sys

here = pathlib.Path(__file__).resolve().parent; repo = here.parent
ap = argparse.ArgumentParser(); ap.add_argument("--quest", action="store_true"); a = ap.parse_args()
out = here / ("quest" if a.quest else "www")
if out.exists(): shutil.rmtree(out)
out.mkdir(); tmp = here / "build"; tmp.mkdir(exist_ok=True)
src = here / "src"; first, home = ("index.html", "menu.html") if a.quest else ("g1.html", "index.html")

(tmp / "head.html").write_text(('<link rel="manifest" href="/manifest.webmanifest">\n<meta name="theme-color" content="#050506">\n<link rel="icon" href="/icons/icon-192.png">\n' if a.quest else "")
    + (f'<script>window.DL_HOME="{home}"</script>\n' if a.quest else "") + '<script src="app.js"></script>\n<script src="assets.js"></script>\n<link rel="stylesheet" href="app.css">\n', encoding="utf-8")
(tmp / "extra.js").write_text("\n".join((src / f).read_text(encoding="utf-8") for f in ("passes.js", "touch.js")), encoding="utf-8")
common = ["--offline", "--quest", "--shared", str(out), "--extra", str(tmp / "extra.js"), "--head", str(tmp / "head.html"), "--lang-dir", str(here / "i18n"),
          "--replace", "t('DEMO SONU')=>t('BİRİNCİ BÖLÜM BİTTİ')", "--replace", "t(\"Tam sürüm Meta Horizon Store'da.\")=>t('Satın almalar yalnızca mağazadan kurulan uygulamada yapılabilir.')"]
for game, script, page in (("DerinlikWeb", "build.py", first), ("DerinlikII", "make.py", "g2.html"), ("DerinlikIII", "make.py", "g3.html")):
    subprocess.run([sys.executable, str(repo / game / script), *common, "--out", str(out / page)], check=True)

# the menu: its own texts and the chapter names, in every language
CH = lambda text: [[p, t] for p, t in re.findall(r"\{ place: '([^']+)', title: '([^']+)'", text)]
games = [CH((repo / "DerinlikWeb/game.html").read_text(encoding="utf-8")), CH((repo / "DerinlikII/make.py").read_text(encoding="utf-8")), CH((repo / "DerinlikIII/make.py").read_text(encoding="utf-8"))]
names = {x for g in games for c in g for x in c} | {"Tam sürümü satın al", "Tam sürüm", "Satın alma tamamlanmadı.", "BÖLÜM {0}", "Devam et", "Kayda başla"}
langs = sorted({f.stem for d in ("DerinlikWeb", "DerinlikUcleme") for f in (repo / d / "i18n").glob("*.json")} - {"source"}); texts = {}
for l in langs:
    t = {}
    for d in ("DerinlikWeb", "DerinlikII", "DerinlikIII"):
        f = repo / d / "i18n" / f"{l}.json"
        if f.exists(): t.update({k: v for k, v in json.loads(f.read_text(encoding="utf-8")).items() if k in names})
    f = here / "i18n" / f"{l}.json"
    if f.exists(): t.update(json.loads(f.read_text(encoding="utf-8")))
    texts[l] = t
langdef = re.search(r"const LANGS = (\{.*?\});", (repo / "DerinlikWeb/game.html").read_text(encoding="utf-8"), re.S).group(1)
menu = (src / "menu.html").read_text(encoding="utf-8")
for mark, value in (("/*LANGS*/{}", langdef), ("/*TEXTS*/{}", json.dumps(texts, ensure_ascii=False).replace("</", "<\\/")), ("/*GAMES*/[]", json.dumps(games, ensure_ascii=False)), ("/*FIRST*/", first)):
    assert mark in menu, mark; menu = menu.replace(mark, value)
(out / home).write_text(menu, encoding="utf-8")
for f in ("app.js", "app.css"): shutil.copy2(src / f, out / f)
shutil.copytree(here / "art" / "menu", out / "art")
shutil.copy2(src / "privacy.html", out / "privacy.html")
if a.quest: shutil.copytree(repo / "DerinlikQuest/public/icons", out / "icons"); shutil.copy2(repo / "DerinlikQuest/public/manifest.webmanifest", out)
print(f"{out.relative_to(repo)}: {sum(p.stat().st_size for p in out.rglob('*') if p.is_file()) / 1e6:.1f} MB, {len(langs) + 1} languages")
