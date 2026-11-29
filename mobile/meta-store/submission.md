# FioreMatch · Meta Horizon Store başvuru dosyası

## Paketi kullanma

Önizleme APK’sı örnek profillerle paneli açar. Yerel önizleme gerçek bir ödeme almaz. İmzasız release APK’sı teknik inceleme içindir. Mağaza için yayıncı anahtarıyla imzalı release gerekir. Paket adı com.fiorematch.quest, sürüm 1.0.0, versionCode 1. Mevcut bir Meta kaydına güncelleme yapılacaksa önce paket adını, imza sertifikasını ve önceki sürüm kodunu karşılaştırın.

## Üretim yapılandırması

1. Meta Horizon geliştirici panelindeki uygulama kaydında 2D panel türünü ve yetişkin hedef kitleyi doğrulayın. Yaş kategorisi, kullanıcı kimliği ve satın alım erişimlerini kullanılan Meta servislerine göre yapılandırın.
2. FioreMatch sunucusuna META_APP_ID, META_APP_SECRET ve META_WEBHOOK_VERIFY_TOKEN tanımlayın. Projedeki veritabanı geçişlerini üretim dağıtımınızın normal prosedürüyle uygulayın. Webhook adresi /api/billing/meta/webhook. /api/billing/meta/config adresi doğru sayısal appId ile HTTP 200 döndürmeli. Gizli değerler yalnızca sunucuda kalır.
3. fiore_plus_monthly ve fiore_vip_monthly ürünlerini tek dönemli, aylık ve otomatik yenilenen abonelikler olarak tanımlayın. Her iki ürünün ABD temel fiyatını 1,00 USD/ay olarak ayarlayın ve her bölgenin ödeme önizlemesini kontrol edin. Yıllık ürünler yeni satışa sunulmaz.
4. JDK 17, Android SDK Platform 35 ve Build Tools 35.0.0 kurulu ortamda QUEST_KEYSTORE (mutlak yol), QUEST_STORE_PASSWORD, QUEST_KEY_ALIAS ve QUEST_KEY_PASSWORD değerlerini yayıncının güvenli derleme ortamından sağlayın. Gerekirse QUEST_SITE_ORIGIN ile HTTPS üretim adresini seçin. Kaynak ağacının kökünde çalıştırın:

```sh
bash mobile/android/gradlew -p mobile/quest assembleRelease
APK=mobile/quest/build/outputs/apk/release/FioreMatchQuest-release.apk
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose --print-certs "$APK"
```

v2 imzasını ve yayıncı sertifikasını doğrulayın. META_APP_ID derlemede boşsa yayın sürümü değeri sunucunun yapılandırma adresinden alır.

## Alpha kanalında cihaz kabulü

- Yetişkin test hesabıyla mağazadan edinme, ilk açılış, giriş, keşfet, karşılıklı eşleşme ve mesaj çevirisini deneyin. Yetişkin kategorisi doğrulanamadığında keşif ve ödemelerin kapalı kaldığını kontrol edin.
- İki aylık üründe yerel fiyatı, ödeme iptalini, başarılı test satın alımını, geri yüklemeyi ve üyelik süresi dolduğunda erişimi sınayın. İkinci hesaba ilk hesabın üyeliği aktarılmamalı.
- Destek, gizlilik ve koşul bağlantılarını oturumsuz açın. Engelleme, bildirme ve hesap silmeyi test edin. İnceleyicinin kullanabileceği test hesabı ve kısa giriş talimatı sağlayın.
- Gerçek uygulamadan keşif, sohbet ve üyelik görünümlerini kişisel veriler olmadan çekin. Mağazanın istediği sayıyı ve biçimi Dashboard’da kontrol edin. assets klasöründeki altı marka görseli kapak, logo, banner ve ikon içindir.
- İçerik ve veri anketinde yabancılarla eşleşme, mesajlar, fotoğraflar, konum kullanımı ve abonelikleri fiilî üretim davranışına göre beyan edin. Desteklenen cihazları test edilen modellerle eşleştirin.

Meta belgeleri: https://developers.meta.com/vr/resources/publish-submit/ · https://developers.meta.com/vr/resources/publish-mobile-manifest/ · https://developers.meta.com/vr/resources/vrc-quest-asset-5/
