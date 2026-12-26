#!/usr/bin/env python3
"""Builds DERİNLİK: Üçleme — the three games as one app: chapter one free, the rest one purchase, optional packs (0.99 USD each).

    python3 DerinlikUcleme/make.py            # www/: the iPhone and iPad app's pages (ios/ copies them: npx cap sync ios)
    python3 DerinlikUcleme/make.py --quest [--host <domain> --app-id <Horizon App ID> --keystore <path outside the repository> --version N]
                                              # quest/: the Meta Quest web app (index.html is the first game: an installed immersive app
                                              #   has no flat page to start on; the menu is menu.html); with --host also twa/twa-manifest.json
Models, textures and fonts are written once (assets.js, fonts.css) and shared by the three games.
"""
import argparse, json, pathlib, re, shutil, subprocess, sys

here = pathlib.Path(__file__).resolve().parent; repo = here.parent
ap = argparse.ArgumentParser(); ap.add_argument("--quest", action="store_true")
ap.add_argument("--host"); ap.add_argument("--app-id", default="0"); ap.add_argument("--keystore"); ap.add_argument("--version", type=int, default=1, help="version code: must rise with every uploaded build"); ap.add_argument("--version-name", default="1.0.0"); a = ap.parse_args()
out = here / ("quest" if a.quest else "www")
if out.exists(): shutil.rmtree(out)
out.mkdir(); tmp = here / "build"; tmp.mkdir(exist_ok=True)
src = here / "src"; first, home = ("index.html", "menu.html") if a.quest else ("g1.html", "index.html")

(tmp / "head.html").write_text(('<link rel="manifest" href="/manifest.json">\n<meta name="theme-color" content="#050506">\n<link rel="icon" href="/icons/icon-192.png">\n' if a.quest else "")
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
if a.quest:   # what the site needs besides the pages: icons, manifest, headers, and the proof that the signed app and this domain are one
    shutil.copytree(repo / "DerinlikQuest/public/icons", out / "icons"); sign, first_game = (json.loads((d / "signing.json").read_text(encoding="utf-8")) for d in (here, repo / "DerinlikQuest")); m = json.loads((repo / "DerinlikQuest/public/manifest.webmanifest").read_text(encoding="utf-8"))
    m["description"] = "Three first-person psychological horror games, one story: a camcorder that sees what you don't."; dump = lambda f, d: (f.parent.mkdir(parents=True, exist_ok=True), f.write_text(json.dumps(d, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"))
    dump(out / "manifest.webmanifest", m); dump(out / "manifest.json", m);   # some hosts send the first one without a JSON type
    head = lambda src, k, v: {"source": src, "headers": [{"key": k, "value": v}]}
    dump(out / "vercel.json", {"headers": [head("/manifest.webmanifest", "Content-Type", "application/manifest+json"), head("/.well-known/assetlinks.json", "Content-Type", "application/json"), head("/(.*).html", "Cache-Control", "no-cache"), head("/", "Cache-Control", "no-cache")]})
    dump(out / ".well-known/assetlinks.json", [{"relation": ["delegate_permission/common.handle_all_urls"], "target": {"namespace": "android_app", "package_name": k["package"], "sha256_cert_fingerprints": [k["sha256"]]}} for k in (sign, first_game)])
    if a.host:
        host = re.sub(r"^https?://", "", a.host).rstrip("/"); key = pathlib.Path(a.keystore).resolve() if a.keystore else None
        if key and key.is_relative_to(repo): raise SystemExit("the keystore must stay outside the repository")
        dump(here / "twa/twa-manifest.json", {"packageId": sign["package"], "applicationId": str(a.app_id), "host": host, "name": m["name"], "launcherName": m["short_name"], "display": "standalone", "orientation": "landscape", "startUrl": "/",
            **{k: m["theme_color"] for k in ("themeColor", "backgroundColor", "navigationColor", "themeColorDark", "navigationColorDark")}, "enableNotifications": False, "splashScreenFadeOutDuration": 300, "enableSiteSettingsShortcut": False, "enableMicrophone": False, "enableXRScene": False, "shortcuts": [], "generatorApp": "bubblewrap-cli",
            "iconUrl": f"https://{host}/icons/icon-512.png", "maskableIconUrl": f"https://{host}/icons/icon-512-maskable.png", "webManifestUrl": f"https://{host}/manifest.json", "signingKey": {"path": str(key or ""), "alias": sign["alias"]}, "appVersion": a.version_name, "appVersionCode": a.version,
            "fallbackType": "customtabs", "features": {}, "isMetaQuest": True, "horizonOSAppMode": "immersive", "fingerprints": [], "minSdkVersion": 29})
print(f"{out.relative_to(repo)}: {sum(p.stat().st_size for p in out.rglob('*') if p.is_file()) / 1e6:.1f} MB, {len(langs) + 1} languages")
