# DERİNLİK — Steam "Coming Soon" hazırlığı

Bu klasör Steam mağaza sayfası için gereken her şeyi tek yerde toplar:

| Dosya / klasör | İçerik |
| --- | --- |
| `store-text.md` · `store-text-intl.md` | EN + TR (ve DE, FR, ES, PT-BR, RU, ZH, JA, KO) kısa açıklama, "Oyun hakkında" metni (Steam BBCode), etiketler, tür, dil, sistem gereksinimleri |
| `art/` | Mağaza ve kütüphane görselleri (Steam'in istediği ölçülerde) |
| `screenshots/` | 1920×1080 oyun içi ekran görüntüleri |
| `tools/` | Görselleri ve ekran görüntülerini yeniden üreten betikler |

Oyunun masaüstü (Steam) sürümü `../DerinlikDesktop/` içinde (Electron). Kurulum ve paketleme adımları oradaki README'de.

## Senin yapman gerekenler (sırayla)

Bunların hiçbirini ben yapamam ya da yapmamalıyım: hesap açmak, ödeme yapmak, kimlik/vergi bilgisi girmek ve sayfayı
yayınlamak senin kararın ve senin hesabınla olur. Tarihler ve kurallar Steamworks belgelerinden (17.10.2026'da kontrol edildi).

1. **Steamworks hesabı aç** — partner.steamgames.com → "Join Steamworks". Şirket ya da şahıs kimliği, banka bilgisi ve
   vergi formu istenir (Türkiye'den bireysel geliştirici için genelde W-8BEN; formu Steam kendi sihirbazında doldurtur).
2. **Steam Direct ücretini öde** — uygulama başına **100 USD**. İade edilmez; oyun Steam'de en az **1.000 USD** brüt
   gelir yaptıktan sonra ödemelerine geri eklenir.
3. **21 gün bekleme süresi** — ücreti ödediğin günden itibaren ilk oyununu en erken 21 gün sonra *çıkarabilirsin*.
   Coming Soon sayfası bu süre içinde açılabilir; bekleme yalnızca çıkış (release) için.
4. **"Create New App" → mağaza sayfasını doldur** — `store-text.md` içindeki metinleri, etiketleri ve gereksinimleri
   yapıştır; `art/` ve `screenshots/` içindeki görselleri yükle; içerik anketini (Content Survey) doldur.
5. **"Mark As Ready For Review"** — Valve sayfayı inceler. Sayfanın yayına girmesini istediğin tarihten **en az 7 iş
   günü önce** gönder.
6. **Onay gelince yeşil "Post as Coming Soon" düğmesine bas** — sayfa herkese açılır, istek listesi (wishlist) ve
   topluluk merkezi çalışmaya başlar.
7. **Çıkış için** — Coming Soon sayfası çıkıştan önce **en az 2 hafta** görünür kalmış olmalı; oyunun build'i de
   Steam'e yüklenip ayrıca incelemeden geçmeli.

## Coming Soon için hazır olanlar

- [x] Mağaza metinleri (EN + TR), etiketler, tür, sistem gereksinimleri taslağı → `store-text.md`
- [x] Oyunun çevrimdışı tek dosya sürümü (CDN yok, fontlar gömülü) → `DerinlikWeb/build.py --offline`
- [x] Masaüstü kabuğu (Electron) ve Windows paketi (`release/win-unpacked/Derinlik.exe`) → `DerinlikDesktop/`
- [x] Mağaza ve kütüphane görselleri, Steam'in istediği ölçülerde → `art/` (başlık, küçük, ana, dikey kapsül, sayfa
      arka planı, kütüphane kapsülü/başlığı/hero, saydam logo, topluluk simgesi)
- [x] 10 ekran görüntüsü, 1920×1080, oyunun güncel hâlinden (elde kamera, dallanan hikâye, İngilizce arayüz) → `screenshots/s01…s10`;
      yeniden üretmek için `node tools/capture.mjs DerinlikWeb/dist/offline/index.html DerinlikSteam` (PNG yazar; JPG'ye çevirip koy).
      `s02_sakarya_sigil_camcorder.jpg` ve `s05_nevsehir_other_camcorder.jpg` eski sürümden kaldı (o sahneler değişti): silinmesi senin onayınla.
      Kola'nın ikisi, o bölümün gerçekçilik geçişinden sonra yeniden çekilecek.
- [x] Steam Next Fest demosu: yalnızca Sakarya bölümü, sonunda istek listesi çağrısı ve oyuncunun kaseti → `DerinlikWeb/build.py --offline --demo --out dist/demo/index.html`. Steamworks'te ayrı bir "Demo" uygulaması olarak yüklenir (ana oyunun sayfasına bağlanır, ayrı ücret yok).
- [x] Fragman v3 (güncel): 61,4 s, gerçek el kamerası çekimi gibi açılır (Blender Cycles, 7 s; kamera duvardaki "D.A. · 11.10" kazımasına zoom yapar), bant yırtılır ve aynı kamera hareketiyle oyuna dönüşür; sonra eski kurgu. Aşağıdaki "Gerçek çekimle açılış" adımları. Video repoda değil (~140 MB).
- [x] Fragman v1: 57,6 s, 1920×1080, 30 fps, H.264 ~18 Mbps, AAC 48 kHz stereo → `tools/trailer.mjs` + `tools/soundtrack.py` +
      aşağıdaki ffmpeg satırı. Sakarya → Nevşehir → Kola → Paris, hızlı kesmeler, sonra müzik susar ve "arkanda" anı, logo.
      Video ~130 MB olduğu için repoya konmadı (GitHub'ın dosya sınırı 100 MB); aynı komutlarla birebir yeniden üretilir.

## Oyunu Steam'e yüklemek (SteamPipe)

Hazır olan: güncel oyunla derlenmiş Windows paketleri ve onları yükleyen betikler.

- [x] Tam oyun → `DerinlikDesktop/release/win-unpacked/` (`npm run dist:win`), demo → `DerinlikDesktop/release-demo/win-unpacked/`
      (`npm run dist:win:demo`). Başlatma seçeneği ikisinde de `Derinlik.exe`.
- [x] Yükleme betikleri → `steamworks/make_steampipe.py` (Steamworks'teki uygulama ve depo numaralarıyla `app_build_<AppID>.vdf` yazar).

Senin yapacağın (hesap ve Steam Guard gerektirir):

1. Steamworks → uygulama → **SteamPipe > Depots**: Windows deposunun numarasını not et (genelde AppID + 1); demo için de aynı.
2. **Installation > General**: başlatma seçeneği `Derinlik.exe`, işletim sistemi Windows.
3. Betikleri yaz ve yükle (Steamworks SDK'daki `steamcmd` ile):

   ```sh
   python3 DerinlikSteam/steamworks/make_steampipe.py --app <AppID> --depot <DepotID> --demo-app <DemoAppID> --demo-depot <DemoDepotID>
   cd DerinlikSteam/steamworks
   steamcmd +login <steam_kullanıcı_adın> +run_app_build "$PWD/scripts/app_build_<AppID>.vdf" +quit
   ```
4. **SteamPipe > Builds**: yüklenen build'i önce bir beta dalında dene, sonra `default` dalında yayına al ve build'i
   incelemeye gönder. Varsayılan dalı betik hiçbir zaman kendiliğinden açmaz.

Bağlı olmayanlar: Steam başarımları, bulut kayıt ve Steam overlay (Electron'da `steamworks.js` gibi yerel bir modül ve
Steam istemcisi açık bir Windows PC'de test gerekir).

## Karar vermen gerekenler

- **Dil:** Oyunun arayüzü, altyazıları ve oyuncunun kullandığı tabelalar 21 dilde: Türkçe, İngilizce, Almanca, Fransızca,
  İspanyolca, Brezilya Portekizcesi, Rusça, Basitleştirilmiş Çince, Geleneksel Çince, Japonca, Korece, İtalyanca, Lehçe,
  Ukraynaca, Felemenkçe, İsveççe, Çekçe, Macarca, Endonezce, Vietnamca, Tayca. Oyun ilk açılışta sistem dilini seçer;
  başlangıç ve duraklatma ekranından değiştirilebilir. Çeviriler makine kalitesinde taslak: Steam'de bir dili "desteklenen"
  diye işaretlemeden önce o dili anadili olan biri okumalı. Sesli diyalog yok, bu yüzden yalnızca "Arayüz" ve "Altyazılar"
  sütunları işaretlenir. Mağaza metinleri: `store-text.md` (EN/TR) ve `store-text-intl.md` (diğer 8 dil).
- **Oyun süresi:** Dallanan hikâyeden sonra yeniden ölçülmedi (eski içerik ~25 dakikaydı). Mağaza metinlerine süre yazmadım; çıkışta ne kadar olacağına sen
  karar verince eklenebilir.
- **Fiyat ve çıkış tarihi:** Coming Soon için gerekmez. Tarih alanında "Coming soon" ya da yalnızca yıl/çeyrek göstermek
  mümkün.
- **Sistem gereksinimleri:** `store-text.md` içindekiler tahmin; gerçek bir Windows PC'de (ideal olarak zayıf bir
  dizüstünde de) Yüksek/Orta/Düşük kalitede denenip düzeltilmeli. Bu ortamda yalnızca yazılım GPU'su (SwiftShader) var;
  gerçek kare hızını ölçemiyorum.
- **Steam Deck / Linux:** Linux paketi üretilebiliyor ama gerçek bir Linux ya da Deck'te denenmedi; denenene kadar
  yalnızca Windows'u işaretle.

## Görselleri ve fragmanı yeniden üretmek

Hepsi oyunun kendisinden üretilir; elle boyanmış ya da dışarıdan alınmış görsel/ses yoktur. Depo kökünden:

```sh
python3 DerinlikWeb/build.py --offline --out dist/offline/index.html     # DerinlikWeb/dist/offline/index.html
python3 DerinlikWeb/build.py --offline --demo --out dist/demo/index.html # Steam demosu: Sakarya, sonra demo sonu ekranı
cd DerinlikSteam/tools && npm install && cd ../..
node DerinlikSteam/tools/capture.mjs DerinlikWeb/dist/offline/index.html DerinlikSteam   # ekran görüntüleri + 4K plakalar
node DerinlikSteam/tools/compose.mjs                                                       # kapsüller, logo, simgeler
```

Fragman (1920×1080, 30 fps; her kare oyun zamanını tam 1/30 s ilerletir, bu yüzden makineden bağımsız aynı çıkar):

```sh
node DerinlikSteam/tools/trailer.mjs DerinlikWeb/dist/offline/index.html frames      # frames/00001.jpg… + timeline.json
python3 DerinlikSteam/tools/soundtrack.py frames/timeline.json frames/soundtrack.wav  # özgün müzik, 48 kHz stereo
ffmpeg -framerate 30 -i frames/%05d.jpg -i frames/soundtrack.wav -c:v libx264 -preset slow -profile:v high \
  -pix_fmt yuv420p -b:v 20M -maxrate 24M -bufsize 40M -c:a aac -b:a 192k -ar 48000 -ac 2 -shortest \
  -movflags +faststart DerinlikSteam/trailer/derinlik_teaser_1080p.mp4
```

**Gerçek çekimle açılış (fragman v2).** Fragman, Sakarya bodrumunun el kamerasıyla çekilmiş gerçek bir görüntüsü gibi
açılır; bant yırtılır ve görüntü aynı kamera hareketiyle yukarıdan aşağı oyunun kendisine dönüşür. "Gerçek" kısım
fotoğraf ya da stok video değildir: oyunun bodrumu Blender'a aktarılır ve Cycles ile fotogerçekçi çizilir (dışarıdan
varlık yok, lisans sorunu yok). Sıra:

```sh
P=prologue
node DerinlikSteam/tools/export_scene.mjs DerinlikWeb/dist/offline/index.html $P 0        # bodrum: GLB + lambalar
python3 DerinlikSteam/tools/prologue_path.py $P/path.json                                  # ortak el kamerası yolu
blender -b --factory-startup -P DerinlikSteam/tools/prologue_blender.py -- --glb $P/chapter0.glb \
  --lights $P/chapter0_lights.json --path $P/path.json --out $P/real --frames 0-245         # 246 kare, ~25 sn/kare
node DerinlikSteam/tools/trailer.mjs DerinlikWeb/dist/offline/index.html frames --prologue $P/path.json
python3 DerinlikSteam/tools/prologue_post.py --real $P/real --frames frames --path $P/path.json  # kamera görünümü + dönüşüm
python3 DerinlikSteam/tools/soundtrack.py frames/timeline.json frames/soundtrack.wav
```

Sonra yukarıdaki ffmpeg satırı. `prologue_post.py` için `pip install opencv-python-headless` gerekir. Bu Blender
derlemesinde OpenImageDenoise yok; kalan render gürültüsü kamera gürültüsünün içinde kalır.

Bu ayarlar Steam'in fragman önerileriyle aynı: 1920×1080, 30 fps, H.264 yaklaşık 20 Mbps, AAC stereo 192 kbps, 48 kHz.
Müzik `soundtrack.py` içinde osilatör ve gürültüden sentezlenir (oyunun kendi ses motifleri: kapı uğultusu, İkinci Ses
fısıltısı, kamera bip'i); örnek (sample) kullanılmadığı için lisans sorunu yoktur. `--stride 15` ile her 15 karede bir
kare alınarak kurgu hızlıca önizlenebilir; `--only 10,17` yalnızca o çekimleri işler (tek çekimi düzeltip karelerini yerine koymak için). Yazılım GPU'sunda tam fragman yaklaşık bir saat sürer.
