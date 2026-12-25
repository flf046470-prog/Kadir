# DERİNLİK III — BEŞ SİNYAL (tasarım belgesi, taslak 1)

Üçlemenin son ve en büyük oyunu. Durum: yalnızca tasarım; oynanabilir hiçbir şey yok.

## Kanca (ikinci oyunun sonu)
KAYIT 02, 03:17: “Aynı gece beş yerden yeni bir sinyal geldi.” Beşi de aynı soruyu taşıyor: “Bizi kim uyandırdı?” Cevap Ekin. İlk oyunda açtığı ya da kapattığı mühürler, ikinci oyunda indiği kaynak, dünyanın öbür yanındaki beş yeri uyandırdı.

## Fikir
İlk oyun bir **sesi**, ikinci oyun bir **adı** arıyordu. Üçüncü oyun bir **soruya** cevap veriyor. Beş yer, tek bir cümlenin beş parçasını tutuyor. Oyuncu yerleri istediği sırayla gezer; sıra, cümlenin anlamını ve sonu değiştirir.

Beş tesis de kurgusaldır. Yerel halk ve inançlar korku malzemesi yapılmaz; korkunun kaynağı her yerde tesis ve Ses'tir. Yayımdan önce her bölümü o ülkeden birinin okuması gerekir.

## Yapı
Giriş + beş ülke + final = **7 bölüm**. İkinci oyunun yaklaşık iki katı.

| Bölüm | Yer | Mekân | Bu bölüme özgü kural | Ana bulmaca |
|---|---|---|---|---|
| Giriş · AKTARMA | Gece treni | Tek vagon, beş kompartıman | Her durakta vagon değişir | Harita masası: sıradaki yeri seç |
| BAYKAL | Rusya | Donmuş göl, buz altında akustik istasyon | **Buz dinler:** koşarsan çatlar, yavaş yürürsen taşır | Buz altındaki mikrofonları ses gecikmesiyle konumlandır |
| TAKLAMAKAN | Çin | Kuma gömülü radyo gözlemevi | **Kum örter:** fırtına her geçişte odaları gömer ve açar | Çanağın gölgesiyle bir yön bul; kapılar fırtınanın saatine bağlı |
| JIRISAN | Kore | Sisli dağda boşaltılmış sanatoryum | **Sis tekrar eder:** aynı koridor, her turda bir fark | Farkı filme al; yanlış işaret turu başa sarar |
| KII | Japonya | Sedir ormanı, yağmur, terk edilmiş telefon santrali | **Telefonlar çalar:** açtığın kişi seni duyar, düşman da | Kabloları doğru sırayla bağla; hat, önceki oyunlardaki birine çıkar |
| LADAKH | Hindistan | 5.000 metrede kozmik ışın gözlemevi | **Hava az:** nefesini tutmak saklar ama görüşü karartır | Üç dedektörün izini kesiştirip görünmeyeni bul |
| Final · BEŞ SES | Beş yerin birleştiği oda | Ziyaret sırasına göre dizilen koridor | Bütün kurallar birer kez geri gelir | Cümleyi kur, soruya cevap ver |

## Üç oyunu bağlayan şeyler
- **Aktarım:** ilk oyunun sonu (`derinlik.legacy.v1`), ikinci oyunun sonu ve “sekizinci kişi” cevabı. İkinci oyun bunları bitişte `derinlik2.legacy.v1` anahtarına yazar.
- **Kii'deki telefon:** hattın ucundaki kişi önceki seçimlere göre Deniz, Camille, Élise, şef ya da Ekin'in kendisi.
- **Sonlar:** beş son. Soruya verilen cevap (ben / biz / onlar / kimse / sen), cümlenin sırasıyla birlikte belirler. “Kimse” cevabı yalnızca ikinci oyunda doğru adı bulana açıktır.

## Oyuncuyu oyunda tutan şeyler
- Yer sırası serbest: ikinci oynayış başka bir oyundur.
- Her yerde bir gizli oda ve bir kaset; beş kaset tek bir kayıt eder.
- Bitirince açılan **Arşivci kipi**: harita yok, kayıt noktası bölüm başında.

## Teknik plan
- İkinci oyunun yöntemi: ayrı motor yok; `DerinlikWeb/game.html` + `DerinlikII/src/{systems,realism}.js` + yeni bölümler. Işık, ses, iz ve hava sistemleri hazır.
- Yeni gereken: kum fırtınası, yağmur, sis geri dönüşü, oksijen, bölüm seçme masası, 5 yeni zemin/duvar dokusu.
- 21 dil, aynı testler: baştan sona oynayan test, düşmanlar açıkken sistem testi, dil testi.

## Yapım sırası
1. Giriş + BAYKAL (oynanabilir ilk kesit), 2. JIRISAN ve KII, 3. TAKLAMAKAN ve LADAKH, 4. Final, sonlar, çeviri, paketler.

## Sonra: tek uygulama ve App Store
Üçüncü oyun bitince üç oyun **DERİNLİK: Üçleme** adıyla tek uygulamada birleşir:
- Tek açılış ekranı, tek dil ve kalite ayarı, ortak kayıt. Oyun sonu bir sonrakine kendiliğinden bağlanır, soru sorulmaz.
- Modeller, dokular ve yazı tipleri bir kez paketlenir; şu an her sayfa hepsini ayrı taşıyor.
- iPhone/iPad için yerel kabuk (WKWebView, örneğin Capacitor), dokunmatik kontrol, çentik ve arka plana alma desteği, uygulama içi satın alma, gizlilik bildirimi, yaş derecelendirmesi, mağaza görselleri.
- Burada yapılamayan: imzalama ve gönderme. Bunun için Apple Developer üyeliği (ücretli) ile Xcode çalışan bir Mac ya da bulut Mac gerekir. Apple'ın incelemesini geçeceği garanti değildir.
