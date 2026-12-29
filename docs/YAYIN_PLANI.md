# KANGAROO CHASE: YAYINA HAZIRLIK

Sahibin planı, kendi sözleriyle (2026-12-28). İşaretler ve "Durum" satırları her işten sonra güncellenir.
Yarıda kalan oturum buradan devam eder. `[x]` bitti ve gönderildi, `[x]` yazıldı ama son kontroller geçmedi.

Kangaroo Chase, kollarla oynanan sosyal bir VR kovalamaca oyunu. Yalnızca
Meta Quest ve SteamVR'da çıkacak. Telefon ve düz ekran için yeni iş yapma,
var olanı da silme. Hedef: yeni oyuncu 60 saniyede eğlensin, 72 kare/sn
bozulmasın, oyun Meta incelemesinden geçsin.

## ÇALIŞMA ŞEKLİ
- Önce CLAUDE.md, TODO.md ve docs/PERFORMANCE_BUDGETS.md oku.
  Yalnızca claude/kangaroo-chase-game-w62laa dalında çalış.
- docs/YAYIN_PLANI.md aç, aşağıdaki aşamaları işaretlenebilir liste yap.
  Her işten sonra güncelle; oturum kesilirse oradan devam et.
- Aşamaları sırayla yap. Her aşamada: ölç, en büyük 3 sorunu yaz, düzelt,
  yeniden ölç, commit at ve gönder.
- Her aşama sonunda check:headset, check:xrsim ve npm run verify geçsin.
  Geçmeyen testi silme veya atlama.
- Teknik kararları kendin ver. Yalnızca para, hesap, gizli anahtar, silme
  ve mağazaya gönderme için bana sor.
- Yapamadığını yapılmış gibi yazma. Bilgisayardaki ölçümü Quest sonucu sayma.

## DEĞİŞMEZ KURALLAR
- Yol tabelası stili korunur. Parayla güç satılmaz, kasalar satılmaz.
- Kamera sarsıntısı, hareket bulanıklığı, bloom ve SSR yok.
- Yalnızca CC0, CC-BY veya izinli kaynak; lisansı kaydet.
- Paket kimliği ve imza anahtarı asla değişmez.

## AŞAMA 1: VR MENÜSÜ
- [x] Play'de seçili mod ve harita yazsın, son seçim hatırlansın.
- [x] "Mod ve harita": 17 mod resimli kart; ad, kişi sayısı, tek cümle.
  Sayfa başına 6 kart, resimler tek KTX2 dosyasında.
- [x] Yalnızca düğmeyi gösteren elin tetiği bassın. 300 ms içinde ikinci basış
  sayılmasın. Basınca o el titresin ve ses çıksın.
- [x] Orta panel 1,3 m uzakta. Yan paneller 0,7 m geniş, 35° dönük: solda
  arkadaşlar, sağda gardırop ve mağaza. Elle dokunma eldeki küçük menüde.
- [x] Yükseklik açılışta göz hizasından ayarlansın, sonra sabit kalsın.
- [x] İlk açılışta atlanabilen 30 saniyelik alıştırma: yürü, tırman, yakala.

## AŞAMA 2: HAREKET
- [x] Kol hareketi gecikmesiz karşılık bulsun.
- [x] Dal, sarmaşık, kaya, çıkıntı ve kök farklı hissettirsin ve titreşsin.
- [x] Yakalama anı güçlü olsun: ses, titreşim, kısa yazı.
- [x] Hızlı harekette kenar kararması yumuşak açılıp kapansın.

## AŞAMA 3: PERFORMANS
- [x] Her haritanın en ağır noktasında 12 oyuncuyla üçgen, draw call ve bellek ölç.
- [x] En pahalı 5 şeyi görüntüyü bozmadan azalt. İlk açılışı hızlandır.

## AŞAMA 4: KALICI KAYIT VE SATIN ALMA
- [x] Sunucu yeniden başlayınca isim, para ve satın alınanlar silinmesin.
  Postgres ile kur, yeniden başlatarak kanıtla.
- [x] Yarıda kalan veya iki kez gelen satın alma opal kaybettirmesin, iki kez
  opal vermesin. Testle kanıtla.

## AŞAMA 5: GÜVENLİK VE META KURALLARI
- [x] Susturma, engelleme ve şikayet en fazla 2 adımda yapılsın.
- [x] Yüze çok yaklaşan oyuncu saydamlaşsın. VR'da davet bildirimi çıksın.
- [x] Mağaza yazılarından telefon ve PC ifadelerini çıkar.
- [x] Güncel Meta kurallarına göre eksikleri "engel / uyarı" diye listele.

>>> BURADA DUR. Rapor ver, Quest'te denememi bekle.

## AŞAMA 6: GÖRSEL
- [x] Sis ilk 15 metrede olmasın. Güneş parlaması karakterlerin önüne geçmesin.
- [x] Kanguru: canlı göz, kalın kuyruk, koyu temas gölgesi.
- [x] Ağaç dibinde kök ve yaprak, yakında gerçek çim, düzensiz duvar kenarı.
- [x] Jungle bitince aynısını buzul ve kızıl kanyona uygula. Işık önceden hesaplı.

## AŞAMA 7: MODLAR, BOTLAR, SES
- [x] 17 modu 6 botla oynat; süre, yakalama ve takılma oranını tabloya dök.
- [x] Buzulda az olan yakalamayı düzelt. En zayıf 3 modu iyileştir.
- [x] Botlar kolay, orta, zor olsun; tereddüt etsin, saklansın, hata yapsın.
- [x] Zemine göre ayrı sesler. Kovalayan yaklaşınca müzik gerilsin.

## AŞAMA 8: STEAMVR
- [ ] Şu an oyun VR için Chrome/Edge'e geçiyor. Doğrudan SteamVR'da açılması için
  3 yolu maliyet ve riskle karşılaştır. Kod yazma, öneri sun ve onayımı bekle.

## HER AŞAMA SONU RAPORU (en fazla 15 satır)
Ne değişti, önce/sonra sayılar, başlık görüşünden görüntüler, geçen ve kalan
testler, Quest'te elle denemem gereken 5 şey, benden gerekenler.

## DURUM
- Aşama 1, 2, 4 ve 5'in kodu `06e5c09` ile gitti (işlem mesajı yalnızca 1'i anlatıyor).
- Aşama 3: `measure:crowd`, 12 oyuncu. Orman 681 → 600 bin üçgen, 286 → 242 çizim; ayrıntı `docs/PERFORMANCE_BUDGETS.md`.
- Meta eksikleri: `docs/META_RULES.md`.
- Aşama 6 bitti: ormanın duvar kenarı, sonra aynı işler buzul ve kızıl kanyonda.
- Aşama 7 bitti: mod tablosu `docs/MODES_MEASURED.md`. Gorilla Tag yorumları: `docs/META_STORE_RESEARCH.md`.
