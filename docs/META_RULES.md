# Meta'nın kuralları: ne engel, ne uyarı

Meta'nın [VRC tablosuna](https://developers.meta.com/vr/resources/publish-quest-req/) (15.12.2026 sürümü, 29.12.2026'da
okundu) göre. **Engel** düzelmeden gönderilirse ret sebebi olan şeydir. **Uyarı** ret sebebi değildir ya da yalnızca
başlıkta görülebilir. "Tamam" diyen her satırın yanında onu gösteren test ya da dosya yazar.

## Engel

| Kural | Eksik | Kim yapacak |
| --- | --- | --- |
| Functional.4: veri kaybolmasın | Kod hazır (`check:restart`, Postgres'te 8/8). Şu anki ücretsiz sunucunun diski yok: isim, para ve satın alınanlar her yeniden başlatmada silinir | Hesap sahibi: ücretli sunucu ve Postgres, sonra `KC_DATABASE_URL` |
| Content.3: şikâyet, Meta düğmesinden de açılsın | Oyunun içindeki şikâyet yetmiyor. Panelde **Platform Services → User Reporting** açılmalı; "Report Abuse" ancak uygulama çok oyunculu işaretlenmişse çıkar | Hesap sahibi |
| Performance.1: 72 kare/sn | Yalnızca bilgisayarda üçgen ve çizim sayısı ölçüldü. Quest'te ölçülmedi | Hesap sahibi: başlıkta deneme |
| Publishing.2: destek sayfası | `/support`, `KC_SUPPORT_EMAIL` ayarlanana kadar adres göstermiyor | Hesap sahibi |
| Paketin adresi | Paket `kanguru.fiorematch.com` adına. Adres sunucuya bağlanmadan uygulama tarayıcı çubuğuyla açılır | Hesap sahibi: alan adı ayarı ve `KC_ASSETLINKS` |
| Yaş grubu | Panelde "Teens and Adults (13+)" seçilmeli; gizlilik metni öyle diyor. "Mixed Ages" seçilirse Get Age Category API şart olur, oyunda yok | Hesap sahibi |
| IARC | Dosyalanmadı. "Kullanıcılar etkileşir" ve "uygulama içi satın alma" işaretlenmeli | Hesap sahibi |

## Uyarı

| Kural | Durum |
| --- | --- |
| Kaliforniya yaş sinyali yasası (AB 1043, 1.1.2027) | Meta, 13+ uygulamalar için de geliştiricinin kendi hukukçusuna sormasını istiyor. Oyun yaş sinyali okumuyor |
| Performance.3: 4 saniyede görüntü ya da yükleme göstergesi | Yükleme ekranı var; süre başlıkta ölçülmedi |
| Input.8: sistem hareketi hiçbir şeyi tetiklemesin | WebXR bu hareketi bildirmiyor, yalnızca başlıkta görülür |
| Asset.5: ekran görüntüleri | Gerçek oyundan, ama başlıktan değil. İlk Quest denemesinde yenilenmeli |
| Asset.7: tanıtım videosu en çok 2 dakika | Quest'ten kayıt yok |
| Functional.13: dil | Yalnızca İngilizce |
| Security.1: 10 saniyede sahiplik denetimi | Önerilen, zorunlu değil; oyun ücretsiz |
| Accessibility.4: tek elle oynama | Tırmanma iki kol istiyor |

## Tamam

| Kural | Kanıt |
| --- | --- |
| Content.4: istenmeyeni hemen gizleme | Parmak şıklatınca açılan menüde "Players here", sonra Mute, Block ya da Report: iki basış (`people.test.ts`) |
| Asset.6 ve Functional.6: başka platform yok | Mağaza metninden telefon ve PC çıktı; `copy.test.ts` geri gelmesini engelliyor |
| Privacy.1–4 | `/privacy`; hesap silme hem sayfada hem başlıkta |
| Functional.2, Input.4, Input.7 | `check:xrsim` |
| Security.2: en az izin | Yalnızca mikrofon |
| Functional.9 ve 10 | Ayarlarda yeniden ortalama; yazı ve paneller odada durur, yüze yapışık değil |
