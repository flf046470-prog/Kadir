"""Assemble the hosted web build (Meta Quest PWA / browser) from the iOS Game folder.

    python3 tools/build_web.py [out_dir]        (default: antarktika/dist/web)

Copies ios/Antarktika/Game, adds quest/manifest.webmanifest and quest/icons, and links the manifest
from index.html. If quest/assetlinks.json exists (made from assetlinks.template.json once the
signing key is chosen) it is published at /.well-known/assetlinks.json. The output is a static
site: deploy it as its own project (root = the output folder) so that it is served from "/".
"""
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
GAME = os.path.join(ROOT, "ios", "Antarktika", "Game")
QUEST = os.path.join(ROOT, "quest")
out = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, "dist", "web")

if os.path.exists(out):
    shutil.rmtree(out)
shutil.copytree(GAME, out)
shutil.copy(os.path.join(QUEST, "manifest.webmanifest"), os.path.join(out, "manifest.webmanifest"))
icons = os.path.join(QUEST, "icons")
if os.path.isdir(icons):
    shutil.copytree(icons, os.path.join(out, "icons"))
links = os.path.join(QUEST, "assetlinks.json")
if os.path.exists(links):
    os.makedirs(os.path.join(out, ".well-known"), exist_ok=True)
    shutil.copy(links, os.path.join(out, ".well-known", "assetlinks.json"))
p = os.path.join(out, "index.html")
s = open(p, encoding="utf-8").read()
tag = '<link rel="manifest" href="manifest.webmanifest"><meta name="theme-color" content="#06202e"><link rel="icon" href="icons/icon-192.png">'
assert "<title>" in s
# App gate (hosted build only; iOS/Steam/Store builds use the Game folder directly and are unaffected).
# The game starts only when opened by the Quest app (TWA): Android passes the package as the referrer
# on launch, the installed app exposes getDigitalGoodsService, and an installed PWA reports
# display-mode standalone. The flag lives for the tab's session so in-app reloads keep working.
# A plain browser visit is sent to kilit.html. This deters casual free play; it is not DRM — the
# static files themselves remain downloadable.
gate = ("<script>(function(){var P='android-app://com.antarktika.whiteout',k='aw_app',ok=false;"
        "try{ok=document.referrer.indexOf(P)===0||'getDigitalGoodsService' in window"
        "||matchMedia('(display-mode: standalone)').matches||sessionStorage.getItem(k)==='1'"
        "||/^(localhost|127\\.0\\.0\\.1)$/.test(location.hostname);}catch(e){}"
        "if(ok){try{sessionStorage.setItem(k,'1')}catch(e){}return}"
        "try{window.stop()}catch(e){}location.replace('/kilit.html')})();</script>")
# Free game + one-time add-on (js/store.js). The SKU must exist as a durable add-on in the Meta dashboard.
iap = "<script>window.ANTARKTIKA_IAP={sku:'tam_oyun'};</script>"
s = s.replace("<title>", gate + iap + tag + "<title>", 1)
open(os.path.join(out, "kilit.html"), "w", encoding="utf-8").write("""<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ANTARKTIKA WHITEOUT</title><link rel="icon" href="icons/icon-192.png">
<style>html,body{margin:0;height:100%;background:#030a10;color:#d8eef7;font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px 16px;box-sizing:border-box}
img{width:112px;height:112px;border-radius:22px;margin-bottom:20px}h1{font-size:22px;letter-spacing:.12em;margin:0 0 12px}
p{max-width:30em;margin:6px 0;color:#9fc3d3}</style></head>
<body><main><img src="icons/icon-192.png" alt=""><h1>ANTARKTIKA WHITEOUT</h1>
<p>Bu oyun Meta Quest uygulamas&#305; olarak oynan&#305;r. Meta Horizon Store'dan y&uuml;kleyip uygulamadan a&ccedil;&#305;n.</p>
<p lang="en">This game is played as a Meta Quest app. Get it from the Meta Horizon Store and open it from the app.</p>
</main></body></html>
""")
open(p, "w", encoding="utf-8").write(s)
# static-host config: correct manifest MIME type, long cache for models
open(os.path.join(out, "vercel.json"), "w").write(
    '{\n  "headers": [\n    { "source": "/manifest.webmanifest", "headers": [{ "key": "Content-Type", "value": "application/manifest+json" }] },\n'
    '    { "source": "/models/(.*)", "headers": [{ "key": "Cache-Control", "value": "public, max-age=604800" }] }\n  ]\n}\n')
# the same rules for Netlify
open(os.path.join(out, "_headers"), "w").write(
    "/manifest.webmanifest\n  Content-Type: application/manifest+json\n"
    "/.well-known/assetlinks.json\n  Content-Type: application/json\n"
    "/models/*\n  Cache-Control: public, max-age=604800\n")
size = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(out) for f in fs)
print("web build →", out, "%.1f MB" % (size / 1e6), "assetlinks:", os.path.exists(links))
