# FioreMatch VR · Quest 3 ve 3S kapalı alfa

## Paketin kapsamı

Bu sürümde üç boyutlu salon, Fiore Café ve Sunset Beach, Quest Browser içinde WebXR ile çizilir. Android uygulaması Meta erişim ve yetişkin hesap kategorisini denetler, FioreMatch hesabından alınan Meta kimlik kanıtını sunucuda doğrulatır ve salonu tarayıcıda açar. Tarayıcı ile uygulamanın oturumları ayrıdır. İkisinde de aynı FioreMatch hesabı kullanılmalıdır. Kayıt, giriş, profil düzenleme ve yazılı mesajlaşma Quest’teki web arayüzünden yapılır.

Avatarın saç, ten, kıyafet ve vücut seçimleri profilinde saklanır. Odada eşinin baş ve el hareketlerini görürsün. Kafe ücretsizdir. Plaj davetini PLUS veya VIP üye gönderebilir. Davet edilen ücretsiz üye katılabilir. Her iki tarafın aylık kotası uygulanır.

| Plan | ABD temel fiyatı | Meta ürün kodu |
| --- | --- | --- |
| FREE | Ücretsiz | Satın alma gerekmez |
| PLUS | 1,00 USD / ay | fiore_plus_monthly |
| VIP | 1,00 USD / ay | fiore_vip_monthly |

Yayıncı iki aylık ürünü Meta kataloğunda bu temel fiyatla tanımlar. Ödeme akışı mağazanın yerel fiyatını gösterir. USD teklifinde tutar 100 sentten farklıysa yeni satış düğmesi açılmaz. Aktif ücretli üyeliği olan hesap ikinci planı satın alamaz. Eski yıllık makbuzların sunucu doğrulaması sürer.

## Test dağıtımını hazırlama

1. Kaynak dizini `kaynak/fiorematch` altında. Node bağımlılıklarını `npm ci` ile kurun. Next.js ve PostgreSQL için projenin normal yapılandırmasını uygulayın. Yedeklenen veritabanında `npm run db:migrate` çalıştırın. Bu sürüm 0022–0024 geçişlerini kullanır. Geçiş öncesinde kabul edilen ve zaten ücretlendirilmiş davetlerin kotası korunur. Eski uygulama sunucularının yeni muhasebeyle eşzamanlı yazmasını önlemek için dağıtım sırasında davet kabullerini duraklatın.
2. Test ortamının `FEATURE_FLAGS` ayarında `virtual_dates.rollout` değerini 100 yapın. Mevcut diğer bayrakları koruyun. Meta yapılandırması için `mobile/meta-store/submission.md` içindeki sunucu ve imzalama adımlarını kullanın.
3. Aynı kaynak ağacında kalıcı oda servisini çalıştırın. `VR_ORIGIN` tam HTTPS site kökenidir (sonunda eğik çizgi yoktur). `VR_TEST_MEMBERS` yayıncının 18 yaş ve üzeri olduğunu doğruladığı kapalı test kullanıcılarının virgülle ayrılmış FioreMatch UUID listesidir. Boş liste oda girişine izin vermez. Oda servisi web sunucusuyla aynı veritabanı ve özellik bayraklarını kullanır.

   ```sh
   node --import tsx vr/relay.ts
   ```

4. Aynı HTTPS alan adında `/vr-room/*` için WebSocket yükseltmelerini uzun ömürlü oda servisine yönlendirin. Servis varsayılan olarak 127.0.0.1:8787 üzerinde dinler. Diğer yollar Next.js’e gider. Bu alfa tek oda servisi örneğiyle çalışır. TLS sonlandıran ters vekil aynı makinede olmalıdır. Örnek Caddy yönlendirmesi:

   ```caddyfile
   alpha.example.com {
       reverse_proxy /vr-room/* 127.0.0.1:8787
       reverse_proxy 127.0.0.1:3000
   }
   ```

5. APK’yı doğru test kökeni ve Meta uygulama kimliğiyle derleyip yayıncı imzasıyla Alpha kanalına yükleyin. Paketteki imzasız APK yayıncı imzası bekler ve varsayılan fiorematch.com kökenini kullanır. Debug APK, kimlik tanımlanmadan yerel panel önizlemesi açar. Canlı buluşma için iki cihazda da yapılandırılmış derleme gerekir.

## İki gözlükle kabul testi

- Quest 3 ve 3S üzerinde iki ayrı yetişkin test kullanıcısıyla kayıt, profil tamamlama, Meta erişim kontrolü ve tarayıcıda aynı hesaba giriş yapın. Android uygulamasından **VR salonunu aç**, ardından **VR salonuna gir** seçilir. Cihaz yetkisi iki saat sonra yenilenmelidir.
- Avatarları kaydedin. Keşfet’te birbirinizi beğenin. Eşleşmelerim’den Fiore Café daveti gönderin. Diğer cihazda kabul edin. İlk cihaz tek başınayken iki kullanıcı için de kota aynı kalmalıdır. İkisi odaya hazır olduğunda her hesaptan bir hak düşmelidir. Yeniden girişte aynı davet ikinci kez ücretlendirilmemelidir.
- İki yönde konuşmayı, sesin baş dönüşüyle yer değiştirmesini, kontrolcü ve el takibini, mikrofonu kapatmayı, karşı tarafı susturmayı ve kişisel alanı test edin. Mikrofon başlangıçta kapalıdır. Yerel ses oynatma veya mikrofon izni sorunlarını her iki modelde ayrı kaydedin.
- El sallayın, gülümseyin, çiçek veya kahve sunun, soru seçin ve sırayla taş alın. Bağlantıyı kesin, mikrofonun durduğunu doğrulayın ve daveti tekrar seçerek katılın. Engelleyince iki bağlantı da kapanmalı, aynı davetten tekrar giriş reddedilmelidir.
- Meta test satın alımıyla her iki aylık üründe 1 USD ABD fiyatını, yerel karşılığını, iptali, geri yüklemeyi ve geri ödemenin haklara yansımasını doğrulayın. Ücretsiz hesapla Sunset Beach daveti oluşturmaya çalışın. Cihazlarda sürekliliği, kare hızını, oturarak konforu ve okunabilirliği ölçün.

## Yayın durumu

Kapalı alfa için ses ve poz paketleri aynı kökendeki sunucu üzerinden aktarılır. Uygulama sesi kaydetmez. Şikâyetler mevcut moderasyon sistemine yazılı bildirim gönderir. Yayından önce sesli şikâyet inceleme ve rıza metinlerini belirlemek gerekir. Bağlantı kesintisinde kullanıcının davetten yeniden katılması gerekir.

Sahneler ve avatarlar kodla oluşturulmuş basit modellerdir. Unity/OpenXR yerel istemcisi, ayrıntılı avatar/kıyafet kataloğu, ışınlanma, sonraki sürüm mekânları ve sesli tercüme bu sürümde bulunmaz. Fiziksel iki cihazda görüşme, canlı Meta ödemesi ve mağaza onayı doğrulanmayı bekler.
