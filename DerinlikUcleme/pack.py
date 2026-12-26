#!/usr/bin/env python3
"""Packs the built app into two zips that need nothing else from this repository:

    python3 make.py && npx cap sync ios && python3 make.py --quest && python3 pack.py <folder>

derinlik-ios.zip    the Xcode project with the game pages and Capacitor inside (no Node needed)
derinlik-quest.zip  the site for Meta Quest, ready for a public HTTPS address
"""
import pathlib, shutil, sys, tempfile

here = pathlib.Path(__file__).resolve().parent; out = pathlib.Path(sys.argv[1]).resolve(); out.mkdir(parents=True, exist_ok=True)
public = here / "ios/App/App/public"
for page in ("index.html", "g1.html", "g2.html", "g3.html", "app.js", "assets.js"):
    if not (public / page).is_file() or (public / page).read_bytes() != (here / "www" / page).read_bytes(): sys.exit(f"{page} is not the last build: run npx cap sync ios")
if not (here / "quest/index.html").is_file(): sys.exit("run make.py --quest")

IOS = """DERİNLİK: Üçleme · iPhone ve iPad (Mac, Xcode ve ücretli Apple Developer hesabı gerekir)

1. ios/App/App.xcodeproj dosyasını Xcode ile aç. Node ya da başka bir kurulum gerekmez.
2. Signing & Capabilities: takımını seç, In-App Purchase yetkisini ekle.
3. Çalıştır. Satın almaları parasız denemek için: Scheme > Run > Options > StoreKit Configuration > Derinlik.storekit
4. magaza/app-store.md içindeki altı ürünü (her biri 0,99 USD) ve metinleri App Store Connect'e gir.
5. ios/App/App/public/privacy.html içindeki [support e-mail] yerine destek adresini yaz.
6. Product > Archive > Distribute App. Önce TestFlight ile gerçek telefonda baştan sona oyna.
"""
QUEST = """DERİNLİK: Üçleme · Meta Quest

1. site/ klasörünü herkese açık bir HTTPS adresinin köküne koy (index.html kökte olmalı).
2. privacy.html içindeki [support e-mail] yerine destek adresini yaz.
3. Depoda: python3 DerinlikUcleme/make.py --quest --host <ALAN> --app-id <APP_ID> --keystore <depo dışındaki anahtar> --version 2
   Bu komut imzalı paket için twa/twa-manifest.json dosyasını ve sitenin .well-known/assetlinks.json dosyasını üretir; siteyi yeniden yükle.
4. APK adımları: DerinlikQuest/README.md
5. Panelde beş Durable eklenti aç (magaza/meta-store.md), her biri 0,99 USD.

Anahtar dosyasını, parolasını ve App Secret'ı kimseyle paylaşma, siteye koyma.
"""
with tempfile.TemporaryDirectory() as t:
    t = pathlib.Path(t)
    skip = shutil.ignore_patterns("build", "DerivedData", "xcuserdata", ".DS_Store")
    for name, text, folders, docs in (("derinlik-ios", IOS, (("ios", "ios"),), ("app-store.md",)), ("derinlik-quest", QUEST, (("quest", "site"),), ("meta-store.md",))):
        root = t / name / name; (root / "magaza").mkdir(parents=True); (root / "OKU.txt").write_text(text, encoding="utf-8")
        for a, b in folders: shutil.copytree(here / a, root / b, ignore=skip)   # follows the link to Capacitor
        for d in docs: shutil.copy(here / "store" / d, root / "magaza")
        if name == "derinlik-ios": shutil.copy(here / "store/shots/iap.png", root / "magaza")
        z = pathlib.Path(shutil.make_archive(str(out / name), "zip", t / name, name)); print(z.name, f"{z.stat().st_size / 1e6:.1f} MB")
