# DERİNLİK II — 78° Güney

İlk oyunun devamı. Hikâye ve bölüm planı: `DESIGN.md`.

**Durum:** Beş bölüm ve altı son oynanabilir. 21 dil (ilk oyunla aynı). Çevirileri anadili konuşan biri okumadı. Gerçek VR gözlüğünde ve gerçek bir telefonda denenmedi.

## Nasıl çalışır
Ayrı bir motor yok. `make.py` ilk oyunun `DerinlikWeb/game.html` çekirdeğini alır ve şunları değiştirir:
- bölüm listesi (`src/chapters.js` İSTASYON, `src/kamp.js` ESKİ KAMP, `src/kuyu.js`, `src/gol.js`, `src/kaynak.js`),
- ortak yeni sistemler (`src/systems.js`: soğuk, ortak pil, ısıtıcı, nefes, önceki oyunun mirası),
- gerçekçilik katmanı (`src/realism.js`, yalnızca bu oyunda; aşağıda),
- yeni metinlerin çevirileri (`i18n/*.json`, Türkçe dışında 20 dil; dil listesi ilk oyununki),
- başlık ekranı,
- kayıt anahtarı (`derinlik2.save.v1`).

Efekt modülleri (`DerinlikWeb/src/fx-*.js`), modeller ve dokular ortak. Bu yüzden bir düzeltme iki oyuna birden gider. İlk oyun bir sona ulaştıysa (`derinlik.legacy.v1`), telsizde konuşan kişi ve bitiş ekranı o sona göre değişir. İlk oyunun kaydı yoksa üç soru geçmişi belirler ya da atlanır (`derinlik2.past.v1`). İkinci oyun ilk oyunun kayıtlarına yazmaz; kendi sonunu üçüncü oyun için `derinlik2.legacy.v1` anahtarına yazar.

## Bölüm 1 · İSTASYON (Kerguelen-78, kurgusal istasyon)
- Varış kulübesi: nöbet defteri.
- Kar fırtınasında halat boyunca yürüyüş. Dışarıda 40 saniyeden uzun kalırsan bayılıp kulübeye dönersin.
- Fırtınada yalnızca kamerada görünen bir figür.
- Jeneratör salonu: duvara dönük donmuş sondaj şefi Hartmann ve tek yakıt bidonu.
- **Karar:** yakıtı jeneratöre ver (ışık ve telsiz açılır, önceki sona göre biri konuşur) ya da asansör motoruna ver (karanlık, hızlı iniş).
- Asansörle iniş → Bölüm 2.

## Bölüm 2 · ESKİ KAMP (1977, kırk metre derinde)
- Asansör yolda durur. Çıkış, üç rakamlı bir kapının arkasındadır; her rakam ayrı bir odanın bulmacasıdır:
  - Yemekhanedeki saat göze 03:17'yi, kameraya başka bir saati gösterir.
  - Telsizdeki sesler yanlış sayıyı söyler; yalnızca kendi sesin doğruyu söyler.
  - Karanlık odadaki beş fotoğraf, mumun boyuna göre sıralanır.
- Yatakhanedeki dolapta sekizinci mont: eldivenler soğuğu yavaşlatır.
- İki rakam bulununca Hartmann koridorda yürümeye başlar. Odaların karanlık köşesinde fener kapalıyken seni görmez.
- Kapı doğru üç rakamda kendiliğinden açılır; yanlış sayı için ceza yoktur.

## Oyun boyunca süren gizem: sekizinci kişi
Listede yedi ad, masada sekiz tabak var. Üç ipucu (mont, buzdaki boş kalıp, kıyıdaki fotoğraf) ayrı bölümlerdedir. Kaynak'ta üç ad taşından yanlış ikisi filme alınır; kalan ad senin cevabındır ve bitiş metnini değiştirir. Bitiş ekranı üçüncü oyunun kaydıyla (KAYIT 02) kapanır.

## Bölüm 3 · KUYU
- Telefon adını sorar. **Karar:** adını söyle ya da sus.
- Buz tüneli: Yansıma'yı göz görmez; yalnızca buz camlar ve kamera gösterir. Karanlık nişte feneri söndürünce seni görmez.
- Pil kafesinin iki yayı var. Yansıman 1,8 saniye geç kalır; bir yaya sen, ötekine o basar.
- Buzdaki sondaj ekibi ve tek dolumluk ısıtıcı. **Karar:** şefi çöz ya da kaydını kurtar (kayıt, göldeki sırayı verir).

## Bölüm 4 · GÖL
- Beşinci yapı, dört mührün taşından. Göl dört sesi (ışıkla da) söyler, sütunlara aynı sırayla vurulur.
- Avcının ve iç odadaki kişinin kim olduğu ilk oyunun sonuna bağlıdır. Şefi çözdüysen o da avlanır.
- **Karar:** o kişiyi vinçle yukarı gönder ya da yanında tut.

## Bölüm 5 · KAYNAK
- Kamera ters çalışır: filme aldığın şey silinir ve her silişte arşivinden bir kanıt gider.
- Hiç doğmamış olanlar kamera inikken yaklaşır, kalkıkken durur.
- **Son karar** ve sonlar:

| Son karar | Önceki karar | Son |
|---|---|---|
| Ağı mühürle | Yol arkadaşın yanında (ve onu filme almadın) | NÖBETÇİ |
| Ağı mühürle | Yalnızsın | BEŞİNCİ MÜHÜR (ilk oyun SON BEKÇİ ile bittiyse metni değişir) |
| Sesi yukarı taşı | Şefin kaydını kurtardın | KAYIT 01 |
| Sesi yukarı taşı | Şefi çözdün | ÇÖZÜLME |
| Kaynağa gir | Adını söylemedin | ADSIZ |
| Kaynağa gir | Adını söyledin | DOĞUM |

## Gerçekçilik katmanı (`src/realism.js`)
- **Işık:** el feneri bakışı bir an geç izler ve elle salınır; pil azalınca kararır ve sararır. Göz karanlığa yavaş, ışığa çabuk alışır. Buz sarsılınca lambaların gerilimi düşer.
- **Ses:** her mekânın kendi yankısı var (kulübe, kamp, tünel, salon, mağara, taş). Aradaki duvar sesi boğar. Üşüyünce kulak uyuşur ve nefes titrer; tehlike yaklaşınca kalp atışı duyulur. Hepsi sentezlenir, kayıt kullanılmaz.
- **Efekt:** rüzgârla savrulan kar (fırtınadaki figürün üstüne yağmaz), yürüdükçe basılan ayak izleri, rüzgârın yığdığı kar dokusu, dallanan buz çiçeği, göl üstünde sis ve dalga, buz çatırtıları.
- *Düşük* kalitede kar azalır, sis kapanır. Gerçek bir telefonda hız ölçülmedi.

## Derlemek ve test etmek
```bash
python3 DerinlikII/make.py --offline      # -> DerinlikII/dist/index.html (internetsiz, tek dosya)
python3 DerinlikII/strings.py             # 20 dilden birinde eksik metin var mı
node DerinlikII/test_play.mjs             # 7 senaryo, 6 son: baştan sona yürüyerek oynar
GAME_LANG=de node DerinlikII/test_play.mjs  # aynı senaryolar seçilen dilde; Türkçe kalan metni arar
node DerinlikII/test_play.mjs nobetci shots/   # tek senaryo + ekran görüntüleri
node DerinlikII/test_lang.mjs             # 20 dilin metinleri sayfaya geliyor ve ekrana sığıyor mu (masaüstü + telefon)
node DerinlikII/test_systems.mjs          # soğuk, pil, düşmanlar, bozuk kayıt, ışık ve sayfadan çıkan ses
```
Testler Playwright'ı yerel ya da genel (`npm -g`) kurulumdan bulur.

## Masaüstü (Windows / Linux)
İlk oyunun Electron kabuğunu (`../DerinlikDesktop`, orada `npm install` gerekir) bu oyunun çevrimdışı sayfasıyla paketler; adı, kimliği ve kayıt yeri ayrıdır.

```sh
node DerinlikII/desktop/pack.mjs --win --linux      # desktop/release/win-unpacked, linux-unpacked
xvfb-run -a node DerinlikII/desktop/test_app.mjs    # paketlenmiş Linux uygulamasını açar, oyunu başlatır
python3 DerinlikII/desktop/split.py <klasör>        # Windows paketini 30 MB altı zip'lere böler
```

- Dört bölümlü eski sürümün kaydı bir bölüm geriden devam eder (KUYU kaydı ESKİ KAMP'ta açılır).
- Kayıt yeri ayrı olduğu için masaüstü sürümü ilk oyunun sonunu göremez; onun yerine üç soruyu sorar.
- Windows sürümü gerçek bir Windows'ta denenmedi; imzasızdır, SmartScreen uyarısı çıkabilir.
