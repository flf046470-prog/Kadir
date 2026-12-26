# DERİNLİK (üçleme): App Store ve Meta için tek uygulama

Üç oyun tek uygulamada. İlk oyunun ilk bölümü ücretsiz; `derinlik_full` üç oyunun bütün bölümlerini açar. Beş isteğe bağlı paket ayrıca satılır. Altı ürünün her biri 0,99 USD, kalıcı ve geri yüklenebilir. Hiçbiri oyunu kolaylaştırmaz.

| Ürün | Ne verir | iPhone / iPad | Quest |
|---|---|---|---|
| `derinlik_full` | Üç oyunun bütün bölümleri | ✔ | ✔ |
| `derinlik_gear` | Fener, kamera ve vizör görünümleri | ✔ | ✔ |
| `derinlik_mood` | Aynı koridorlar için dört gece | ✔ | ✔ |
| `derinlik_nightmare` | Kâbus modu | ✔ | ✔ |
| `derinlik_trial` | Zaman yarışı ve rekorlar | ✔ | ✔ |
| `derinlik_photo` | Fotoğraf modu | ✔ | – |

## Klasörler

- `make.py` → `www/` (iPhone, iPad), `make.py --quest` → `quest/` (Quest sitesi)
- `src/` menü, mağaza, dokunmatik kontroller, paketler · `i18n/` menü metinleri
- `pack.py` tek başına çalışan iki zip üretir (Xcode projesi ve Quest sitesi)
- `ios/` Xcode projesi · `store/` mağaza metinleri (`python3 store/check.py` uzunlukları denetler)
- `tools/film.mjs`, `cuts.mjs`, `score.py`, `encode.py` fragmanlar ve mağaza görselleri

## App Store'a yükleme (Mac ve ücretli Apple Developer hesabı gerekir)

1. `cd DerinlikWeb && npm ci`, sonra `cd ../DerinlikUcleme && npm ci && npm run sync` (Node 24, Python 3).
2. `ios/App/App.xcodeproj` dosyasını Xcode ile aç. *Signing & Capabilities* bölümünde takımını seç, *In-App Purchase* yetkisini ekle.
3. Simülatörde ya da telefonda çalıştır: satın almalar `Derinlik.storekit` ile parasız denenir (*Scheme → Run → Options → StoreKit Configuration*).
4. App Store Connect: *Paid Apps* sözleşmesini, vergi ve banka bilgilerini tamamla; uygulamayı `com.derinlik.trilogy` ile aç; `store/app-store.md` içindeki altı ürünü ve metinleri gir.
5. `src/privacy.html` içindeki `[support e-mail]` yerine destek adresini yaz ve sayfayı herkese açık bir adrese koy.
6. *Product → Archive → Distribute App*. Önce TestFlight ile gerçek telefonda baştan sona oyna.

## Meta Horizon Store'a yükleme

1. `python3 make.py --quest`, `quest/` klasörünü herkese açık bir HTTPS adresine koy (Vercel kök dizini: `DerinlikUcleme`).
2. `python3 make.py --quest --host <ALAN> --app-id <APP_ID> --keystore <depo dışındaki anahtar> --version 1` → `twa/twa-manifest.json`.
3. APK ve yükleme adımları `DerinlikQuest/README.md` ile aynıdır (`cd DerinlikUcleme/twa`).
4. Panelde beş *Durable* eklenti aç (`store/meta-store.md`), her biri 0,99 USD.

Anahtar dosyası, parolası ve App Secret depoya girmez.

## Testler

```sh
for t in menu gate packs modes rtl; do node test_app.mjs $t; done      # www/ için
python3 make.py --quest && node test_app.mjs vr                        # Quest, benzetilmiş gözlükle
```

`.github/workflows/derinlik-ios.yml` uygulamayı Apple'ın derleyicisiyle derler, iPhone ve iPad simülatöründe açar. `derinlik-film.yml` fragman karelerini çeker.

Denenmeyenler: gerçek iPhone, iPad ve Quest; gerçek mağaza satın alması. Diller makine çevirisidir, ana dili konuşan biri okumadı.
