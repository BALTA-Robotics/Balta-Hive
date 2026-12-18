# Balta Hive

**Balta Robotics (FRC 10213)** için WhatsApp takip asistanı.

Seçili WhatsApp gruplarını okuyan, Pi üzerinde **ücretsiz çalışan yerel yapay zekâ** ile mesajları analiz edip şunları kayıt altına alan, Raspberry Pi üzerinde çalışan uygulama:

- **Acil durumlar**: yeni açılanlar ve çözülenler (kritik / yüksek / orta)
- **Durumlar**: işlerin, yerlerin, ekipmanların güncel durumu
- **Stok**: ne kadar var, ne geldi, ne bitti
- **Alınacaklar / Alınanlar**: kim ne istedi, ne alındı

Her şey aynı ağdaki telefon ya da bilgisayardan açılan bir web panelinde görünür.

## Kimsenin kişisel WhatsApp'ı gerekmez

WhatsApp'ın resmî iş API'si normal grupları okuyamaz, bu yüzden Balta grupta bir "üye" olarak durmalıdır. Bunun için **Balta'ya ayrı bir numara** alın:

1. Ucuz bir hat (ön ödemeli SIM) alın.
2. Herhangi bir telefona **WhatsApp Business** kurup bu numarayla kaydolun. Profil adını "Balta" yapın.
3. Bu numarayı takip etmek istediğiniz gruplara ekleyin.
4. Balta, Pi üzerinde bu hesaba **bağlı cihaz** olarak bağlanır (WhatsApp Web gibi). Kurulumdan sonra telefonun açık kalması gerekmez; ancak ayda bir kez telefondan WhatsApp'ı açmak, oturumun düşmemesi için iyi olur.

> Not: Balta resmî olmayan bir WhatsApp Web istemcisi (Baileys) kullanır. Sadece okuduğu ve mesaj göndermediği için risk düşüktür, ama WhatsApp kurallarına tam uyumlu değildir. Bu yüzden ayrı bir numara kullanmak en doğrusu.

## Bir kişinin WhatsApp'ıyla kullanım ve gizlilik

Balta, bir kişinin mevcut WhatsApp hesabına **bağlı cihaz** olarak da bağlanabilir. Bu durumda:

- **Hangi gruplara girileceğine sadece hesap sahibi karar verir.** QR okutulduktan hemen sonra panelde "Hesap sahibi kurulumu" çıkar. Hesap sahibi kendi PIN'ini belirler ve izin verdiği grupları işaretler. Yönetici izin verilmemiş bir grubu göremez ve açamaz. İzinleri değiştirmek her zaman bu PIN'i ister (5 yanlış denemede 5 dakika kilit).
- **Özel sohbetler kesinlikle okunmaz.** Grup olmayan her şey (özel sohbetler, durumlar, kanallar, yayın listeleri) WhatsApp kütüphanesi seviyesinde reddedilir: şifresi bile çözülmez, uygulamaya ulaşmaz, diske yazılmaz. Buna ek olarak uygulama kodunda ikinci bir kontrol daha vardır.
- **Geçmiş sohbetler indirilmez.** Sadece kişi adları ve oturumun çalışması için gereken teknik bilgiler alınır.
- İzin verilmemiş gruplardan gelen mesajlar kaydedilmeden atılır. Bir grubun izni geri alınınca o grubun kayıtlı ham mesajları da silinir.
- Balta hiçbir zaman mesaj göndermez.
- Hesap sahibi istediği an telefonundan **WhatsApp → Bağlı cihazlar → Balta → Çıkış yap** diyerek Balta'yı kaldırabilir. Bu durumda tüm izinler, PIN ve ham mesajlar otomatik silinir.

## Gerekenler

- Raspberry Pi 5 (8 GB önerilir, 4 GB da çalışır) veya en az 4 GB RAM'li Pi 4. Pi 4'te analiz daha yavaştır.
- Raspberry Pi OS 64-bit, internet bağlantısı
- Ücretli hiçbir hesap veya API anahtarı gerekmez.

## Kurulum (Pi üzerinde)

```bash
# Klasörü Pi'ye kopyalayın (ör. scp -r balta pi@<pi-ip>:~/), sonra:
cd ~/balta
chmod +x install.sh
./install.sh
nano .env                     # PANEL_PASSWORD girin
sudo systemctl start balta
```

Tarayıcıdan `http://<pi-ip>:8080` adresini açın (kullanıcı adı `balta`, şifre `.env` içindeki `PANEL_PASSWORD`). Panel kendi giriş sayfasını açar; giriş o tarayıcıda 30 gün hatırlanır, sağ üstteki **Çıkış** ile kapatılır. Şifre değişirse veya kullanıcı silinirse açık oturumlar da kapanır.

1. Panelde çıkan **QR kodunu** Balta'nın telefonundan okutun: *WhatsApp → Ayarlar → Bağlı cihazlar → Cihaz bağla*.
   (QR okutamıyorsanız `.env` içine `WA_PAIR_PHONE=905xxxxxxxxx` yazıp yeniden başlatın; panelde 8 haneli kod çıkar.)
2. **Gruplar** sekmesinden takip edilecek grupları işaretleyin. Sadece işaretli grupların mesajları okunur.
3. Bitti. Mesajlar varsayılan olarak 2 dakikada bir toplu analiz edilir; "acil, yangın, kaza, yaralı, kaçak…" gibi kelimeler geçerse 10 saniye içinde işlenir.

## Kurulum (Windows bilgisayarda)

1. `balta` klasörünü kalıcı bir yere koyun (ör. `C:\Balta`).
2. `windows\KUR.bat` dosyasına çift tıklayın ve yönetici iznini onaylayın. Betik şunları yapar:
   - Node.js ve Ollama yoksa kurar, yapay zekâ modelini indirir.
   - **Bilgisayar her açıldığında Balta'yı arka planda başlatır.** Oturum açılmasını beklemez; şifre de saklanmaz.
   - Balta çökerse 1 dakika içinde yeniden başlatır.
   - Aynı ağdaki telefonlardan panele erişim için güvenlik duvarında izin açar (sadece özel ağlarda).
   - Size sorarak, bilgisayarın prizdeyken uyku moduna geçmesini kapatır.
3. `.env` dosyasında `PANEL_PASSWORD` belirleyin, ardından `windows\yeniden-baslat.bat` dosyasını çalıştırın.
4. Paneli açıp (`http://localhost:8080`) QR'ı okutun. Bu ilk seferde bir kez yapılır.

Kayıtlar `data\balta.log` dosyasına yazılır. Balta çökerse 10 saniye içinde kendiliğinden yeniden başlar.

- `windows\yeniden-baslat.bat`: yeniden başlatır (ör. `.env` değişince)
- `windows\durdur.bat`: durdurur (bilgisayar yeniden açılınca tekrar başlar)
- `windows\kaldir.bat`: otomatik başlatmayı tamamen kaldırır (kayıtlar silinmez)
- `windows\KUR.bat`: kurar; tekrar çalıştırmak da güvenlidir

## Raspberry Pi dokunmatik ekran (sadece ekran)

Balta bilgisayarda çalışır; Raspberry Pi ve 5 inç dokunmatik ekranı sadece **Balta'nın ekranı** olur.
Pi'ye yapay zekâ veya WhatsApp kurulmaz, Pi'de mesaj tutulmaz.

1. Windows kurulumunun sonunda **"Raspberry Pi ekranı adresi"** yazar (`http://<bilgisayar-ip>:8080/?ekran=1&anahtar=...`).
   Anahtar `.env` içindeki `EKRAN_ANAHTARI` satırıdır; ekran bu sayede şifre sormadan açılır.
2. `pi-ekran/ekran-kur.sh` dosyasını Pi'ye kopyalayın ve çalıştırın:
   ```bash
   bash ekran-kur.sh "http://<bilgisayarin-ip>:8080/?ekran=1&anahtar=..."
   ```
3. Pi yeniden başlayınca ekran tam ekran açılır. Bilgisayar kapalıysa bekler, açılınca kendiliğinden bağlanır.

Ekranda: üstte saat ve "Dinliyor" durumu; Panel (acil / durum / stok), Alınacak, Yapılacaklar ve Gruplar sekmeleri. Mesajlar ve Günlük sadece bilgisayardaki panelde.
Açık acil durum varsa üst şerit kırmızı yanıp söner. "Çözüldü" ve "Alındı" düğmeleri parmakla basılacak büyüklüktedir;
yanlış dokunuşla bir şey silinmesin diye silme düğmeleri ekranda gizlidir (silme bilgisayardaki panelden yapılır).
90 saniye dokunulmazsa ekran ana panele döner.

**Önemli:** Bilgisayarın ağ adresi değişirse ekran bağlanamaz. Modem ayarlarından bilgisayara sabit IP verin
(veya adresi Pi'de `~/.config/balta-ekran/adres` dosyasından güncelleyin).

## Yazarken etiket gerekmez

Gruba "acil" veya "durum" yazmanıza gerek yok; Balta anlamdan çıkarır:

| Gruba yazılan | Balta ne yapar |
|---|---|
| "atölyeyi su bastı girmeyin" | 🚨 Acil durum açar |
| "mutfakta gaz kokusu var", "Mehmet iskeleden düştü" | 🚨 Kritik acil durum açar |
| "atölyedeki su çekildi, sorun çözüldü" | ✅ Açık acil durumu kapatır |
| "robot bitti", "kalıp söküldü", "kompresör çalışmıyor" | 📋 Durum kaydı (Tamamlandı / Söküldü / Arızalı) |
| "eldiven bitti", "5 torba çimento kaldı" | 📦 Stok kaydı |
| "1 tane vida aldık" | ✔ Alındı + stoğa eklenir |
| "2 rulo bant lazım" | 🛒 Alınacaklara eklenir |
| "bunu stoğa ekle", "eldiveni listeye yaz" | Komut olarak uygulanır |
| "yarın kalıplar sökülsün unutmayın", "Ali jeneratöre baksın" | ✅ Yapılacaklar listesine eklenir |
| "kalıplar söküldü", "jeneratöre baktım" | ☑ İlgili iş "yapıldı" olarak işaretlenir |
| "yapılacaklara ekle: depo temizlensin" | ✅ Yapılacaklara eklenir |

**Yazım hatalarına tolerans:** "stoga eklensn", "3 tanew tornavda alindi", "yangin var", "kompresor calismiyo" gibi
Türkçe karakter eksik veya harf hatalı yazılanlar düzeltilerek anlaşılır. Ürün adları da mevcut kayıtlarla benzerliğe göre
eşleştirilir ("tornavda" → Tornavida, "cimento" → Çimento).

**Yapılacaklar sekmesi** hem bilgisayardaki panelde hem Pi ekranında var. Bilgisayardan yeni iş yazılabilir;
Pi ekranında büyük kutucuğa dokununca iş "yapıldı" olur.

## Rütbeler: Admin ve Workshop Admin

Admin ve Workshop Admin **aynı yetkidedir**. Panelde **🛡 Yetkililer** sekmesinden yönetilir.

**Panelde:** Her kişi kendi kullanıcı adı ve şifresiyle girer.
| Rütbe | Ne yapabilir |
|---|---|
| Admin / Workshop Admin | Her şeyi görür; kayıtları düzenler ve siler; kullanıcı ve WhatsApp yetkilisi ekler |
| İzleyici | Sadece görür |
| Pi ekranı | Sadece "Çözüldü", "Alındı" ve "Yapıldı" işaretler |

`.env` dosyasındaki ana şifreyle giren her zaman Admin'dir. Grup izinleri ise yine sadece hesap sahibinin PIN'iyle değişir.

**WhatsApp'ta:** Yönetim komutlarını sadece WhatsApp yetkilileri (ve hesap sahibi) verebilir:

| Gruba yazılan | Sonuç |
|---|---|
| "vidayı stoktan sil" | Vida stoktan silinir |
| "eldiven stoğu 8 olsun" | Eldiven miktarı 8 yapılır |
| "matkap ucunu listeden çıkar" | Alınacaklardan silinir |
| "kalıpları yapılacaklardan sil" | Yapılacaklardan silinir |
| "robot durumunu sil" | Durum silinir |
| "su baskını acilini kapat" | Acil durum kapatılır |
| "stoğa ekle", "listeye yaz", "yapılacaklara ekle" | Açık komutlar da yetki ister |

Diğer üyelerin normal mesajları ("5 torba çimento aldım", "eldiven lazım", "su baskını çözüldü") eskisi gibi işlenir. Yetkisiz biri komut yazarsa komut yok sayılır ve Günlük'e not düşülür.

Yetkili eklemek için: **Yetkililer → Grupta yazan kişiler** listesinden kişiyi seçin ya da numarasıyla ekleyin. Liste, izinli gruplara mesaj yazmış kişilerden oluşur.

## Bilgisayar kapalıyken olanlar

Balta kapalıyken (bilgisayar kapalı, uykuda ya da internet yokken) gruplara gelen mesajlar WhatsApp sunucusunda bekletilir. Balta yeniden bağlanınca bu mesajlar topluca teslim edilir, kaydedilir ve hemen analiz edilir. Günlük sekmesinde "Yeniden bağlandı (yaklaşık 9 saat kapalıydı): kaçırılan 37 mesaj yakalandı" gibi bir kayıt görünür.

- Hesap sahibinin izin verdiği andan **önce** atılmış mesajlar yine kaydedilmez.
- Bilgisayar **haftalarca** kapalı kalırsa WhatsApp bağlı cihazı kendiliğinden çıkarabilir. Bu durumda bekleyen mesajlar kaybolur ve QR'ın yeniden okutulması gerekir. Kapalı kalma süresi birkaç günle sınırlı kalırsa sorun olmaz.
- Telefonun kendisi 14 günden uzun süre WhatsApp'a bağlanmazsa, WhatsApp tüm bağlı cihazları çıkarır.

## Komutlar

```bash
journalctl -u balta -f          # canlı loglar
sudo systemctl restart balta    # yeniden başlat
sudo systemctl stop balta       # durdur
```

WhatsApp oturumunu sıfırlamak için: `sudo systemctl stop balta && rm -rf data/wa-auth && sudo systemctl start balta`

## Yapay zekâ: ücretsiz ve bilgisayarın içinde

Balta Hive bilgisayarda çalışan yerel bir model kullanır (Ollama). Kurulum betiği modeli kendisi indirir.

- **Ücretsiz ve gizli:** API anahtarı, abonelik yok; mesajlar bilgisayardan çıkmaz.
- **Anlama modu (varsayılan, `qwen2.5:7b`):** Model her mesajı, grubun mevcut kayıtlarını (açık aciller, yapılacaklar, alınacaklar, stok, durumlar), önceki birkaç mesajı ve takvimi birlikte okur; nereye yazılacağına kendisi karar verir. "Acil", "stok", "durum" gibi kelimeler gerekmez: "atölyenin arkasından duman geliyor" acil açar, "tamam duman geçti" kapatır, "CNC garip ses yapıyor kimse kullanmasın" CNC'yi arızalı yapar, "pazartesiye kadar şasiyi bitirmemiz lazım" son tarihli bir görev açar, "onu da stoğa yazın" önceki mesajdaki ürünü stoğa ekler. 6 GB ekran kartı (RTX 3050/3060) ve 16 GB RAM için tasarlandı; bir mesaj birkaç saniyede işlenir.
- **Kural modu (`qwen2.5:3b`):** Raspberry Pi gibi zayıf cihazlar için. Küçük model + Türkçe kalıp kuralları.
- **Öğrenir:** Paneldeki **👍 Doğru / ✎ Düzelt** ile öğretilen örnekler benzer mesajlarda örnek alınır. Yeterli örnek birikince model gerçekten eğitilebilir: [egitim/README.md](egitim/README.md).

## Günün özeti, minimum stok ve "Balta'ya sor"
- **☀️ Günün özeti:** Panel sekmesinin üstünde bugünün yeni acilleri, çözülenler, bugünkü ve geciken işler, alınanlar ve azalan stok. Pi ekranında tek satırlık şerit olarak görünür.
- **⚖ Minimum stok:** Stok satırındaki ⚖ düğmesiyle "en az kaç tane olsun" yazın. Ürün o sayıya ya da altına düşünce kendiliğinden **Alınacaklar**a eklenir.
- **💬 Balta'ya sor:** "kaç NEO motor kaldı?", "bu hafta ne var?", "geciken iş var mı?" gibi sorular. Balta kayıtlara bakarak cevap verir, hiçbir şeyi değiştirmez ve gruba bir şey yazmaz. Kayıtta olmayan şeyi uydurmaması istenir ama küçük model ara sıra yanılabilir; önemli kararlarda listeye bakın.

## Yapılacaklar ve son tarihler

- Gruba yazılan "cumaya kadar", "yarın sabah", "haftaya salı", "15 aralık", "saat 5'e kadar", "3 gün içinde", "ay sonuna kadar" gibi ifadeler son tarih olur. Tarih hesabı kodda yapılır, model gün saymakta yanılsa bile tarih doğru çıkar.
- "Sunumu cumaya kaydırdık" gibi mesajlar mevcut işin tarihini değiştirir; "şasi kaynakları bitti" işi kapatır.
- Panelde yaklaşan işler sarı, geciken işler kırmızı görünür; işler son tarihe göre sıralanır. ⏰ düğmesiyle tarih değiştirilebilir (örn. `14.12 17:00`, `yarın`, `cuma`).

## Ayarlar (.env)

| Değişken | Açıklama | Varsayılan |
|---|---|---|
| `AI_PROVIDER` | `ollama` (ücretsiz, yerel) veya `claude` (ücretli) | `ollama` |
| `OLLAMA_MODEL` | Yerel model | `qwen2.5:7b` (Pi: `qwen2.5:3b`) |
| `ANLAMA` | `akilli` (anlama) / `kural` | modele göre otomatik |
| `OGRENME_ORNEK` | Her mesajda bakılacak öğretilmiş örnek sayısı | `4` |
| `BATCH_SECONDS` | Analiz aralığı (sn) | `120` |
| `PORT` | Panel portu | `8080` |
| `PANEL_PASSWORD` | Panel şifresi | (boşsa şifresiz) |
| `WA_PAIR_PHONE` | QR yerine eşleştirme kodu için numara | — |
| `ANTHROPIC_API_KEY`, `BALTA_MODEL` | Sadece `AI_PROVIDER=claude` ise | — |

## Veriler

Tüm kayıtlar `data/balta.db` (SQLite) dosyasındadır. Yedek almak için bu klasörü kopyalamanız yeterli.

## Dosyalar

```
src/index.js     ana döngü, toplu analiz
src/whatsapp.js  WhatsApp bağlantısı, grup mesajlarını toplama
src/ai.js        yapay zekâ analizi (yerel model + Türkçe kurallar)
src/db.js        SQLite veritabanı
src/web.js       web paneli API'si
public/          panel arayüzü
```

## Kendi kendini güncelleme

Sunucu, deponun takip ettiği dalda yeni bir commit olduğunda kendini günceller (kapı terminalinin güncelleyicisiyle aynı yöntem):
yeni sürümü çeker, gerekirse paketleri kurar, kodun çalışır olduğunu denetler, Balta'yı yeniden başlatır ve **yeni sürüm ayakta kalmazsa ya da panel yanıt vermezse eski sürüme geri döner**.
Veri klasörü (`data/`, WhatsApp oturumu dahil) ve `.env` hiçbir zaman değişmez. Sadece ileri sarar (ayrışmış bir kopyaya dokunmaz), yerel düzenlemelerin üstüne yazmaz ve hatalı bir commit'i dakikada bir yeniden denemez.

```bash
sudo bash deploy/setup-update.sh        # bir kez: servis + zamanlayıcıyı kurar (5 dakikada bir bakar)
sudo systemctl start balta-update       # hemen bak
journalctl -u balta-update -f           # izle
cat /var/lib/balta-update/last          # son sonuç
sudo sh deploy/update.sh --force        # yeni bir şey olmasa da yeniden kur (başarısız bir commit'i de tekrar dener)
```

Hangi depoyu / dalı izleyeceği, kopyanın `origin` ve bulunduğu dal olur (kendi fork'unuzu izletmek için `git remote set-url origin ...`). Ayarlar: `/etc/default/balta-update`
(`BALTA_BRANCH`, `BALTA_STAY_UP`, `BALTA_HEALTH_URL`). Bilgisayarda `/usr/local/bin/balta-beep` (ya da eski adı `hive-beep`) varsa güncelleme sonucunda kısa bir bip çalar.
Testler: `npm test` (güncelleyici, sahte bir git deposu ve sahte `systemctl` ile denenir).

## Süper uygulamaya gönderim

`.env` içinde `SUPERAPP_URL` ve `SUPERAPP_HIVE_KEY` doluysa Balta okuduğu **stok, alınacak ve alınan** kayıtlarını süper uygulamanın stok kontrolüne *öneri* olarak yollar (stok, bir yetkili onaylayana kadar değişmez)
ve her akşam (`SUPERAPP_DAILY_HOUR`, İstanbul saati, varsayılan 21) o günün özetini gönderir (yeni / çözülen acil başlıkları, alınanlar, azalan stok, mesaj sayısı).
**Kritik ve yüksek acil durumlar** beklemeden gider (süper uygulama bunları yetkililere bildirim olarak yollar; kapanışları da aynı kayıt üzerinden gider), orta olanlar sadece akşam özetinde yer alır.
Mesaj metni hiçbir zaman gönderilmez. Süper uygulamaya ulaşılamazsa kayıtlar sırada bekler ve sonra tekrar denenir. Yön yalnızca Hive → süper uygulamadır.

## Sesler (ekransız sunucu)

Sunucunun ekranı yok; PC hoparlörü (konsol zili) üzerinden konuşur. Kural: **yükselen ses = iyi, alçalan ses = kötü, hızlı iki sesli siren = acil.**
Ses programı artık ayrı bir depodur: **[BALTA-Robotics/balta-beep](https://github.com/BALTA-Robotics/balta-beep)** (eski adı `hive-beep`; eski ad bir bağlantı olarak çalışmaya devam eder, kendi kendini günceller). Kurulum (bir kez):
`sudo git clone https://github.com/BALTA-Robotics/balta-beep /opt/balta-beep && sudo bash /opt/balta-beep/install.sh --user balta --watch "ollama balta" --status-file $PWD/data/status.env --checks "service:ollama+url:http://127.0.0.1:11434/api/version service:balta status:whatsapp=linked optional:superapp=ok"`.
Eski `hive-beep` kuruluysa `--migrate-hive` eklenir. Hepsini dinlemek: `sudo balta-beep demo`. Açıklama: `balta-beep help`.

| Olay | Ses |
|---|---|
| Açılış / kapanış | yükselen / alçalan 4 nota |
| **Açılıştan ~45 sn sonra rapor** | her parça için bir ses, sırayla: 1 ağ, 2 ollama, 3 balta, 4 WhatsApp, 5 süper uygulama. Kısa yüksek bip = tamam, uzun alçak nota = sorun (WhatsApp için: QR gerekiyor). Sonda yükselen = hepsi iyi, alçalan = bir sorun var |
| Wi-Fi bağlandı / koptu | iki nota yukarı / aşağı |
| balta ya da ollama başladı / kötü durdu | kısa yükselen çift / yavaş alçalan minör |
| WhatsApp QR bekliyor | üç hızlı tiz bip (QR okunana kadar 15 dakikada bir tekrar) |
| WhatsApp bağlandı / koptu (yeniden deniyor) / hesap kapattı | parlak 5 nota / alçak çift / uzun alçak notalar (QR gerek) |
| Acil (yüksek / kritik) | hızlı iki sesli siren, 4 / 10 tur. Çözülünce sakin alçak-yüksek |
| Süper uygulamaya ulaşılamıyor / yeniden ulaşıldı | tiz-alçak-tiz-alçak / yükselen üç |
| Güncelleme başladı / bitti / geri alındı | iki tik / yükselen beş / yavaş alçalan dört |
| Disk %90, bellek <400 MB ya da sıcaklık ≥90 °C | altı notalık uyarı (sorun geçene kadar bir kez) |

Sessiz saatler: `balta-beep mute` (sadece acil, servis çökmesi, uyarı ve başarısız güncelleme çalar), `balta-beep unmute`. `install.sh --ssh-login` her SSH girişinde bir tik ekler (varsayılan kapalı).

## Rapor yazdırma

Panelde (ana sayfa) **Raporu aç (PDF)** ve **Raporu yazdır** düğmeleri çıkar (yazdırma sadece Admin / Workshop Admin). Rapor tek sayfa A4: açık acil durumlar, alınacaklar, az/biten stok, açık işler (geciken kırmızı), bugün yapılanlar. Ham mesaj metni girmez.
Kurulum: `.env` içine `PRINTER_URL=ipp://192.168.1.191/ipp/print` (HP Color LaserJet MFP M183fw; Ghostscript ile PCL XL öne çevrilip gönderilir (yazıcının PDF yorumlayıcısı işi iptal ediyordu); PRINT_FORMAT=pdf ile PDF gider). Türkçe harfler için `fonts-dejavu-core` yüklü olmalı.
İsteğe bağlı: `PRINT_DAILY_HOUR=18` her gün o saatten sonra bir rapor otomatik basar (boşsa kapalı).
Komut satırı: `npm run report -- --check` (yazıcı kuru deneme, kağıt basmaz), `--pdf dosya.pdf`, `--print [--copies 2]`.

## Süper uygulamadan stok çekme

Hive, süper uygulamanın envanterini (`GET /inventory/hive/items`, aynı API anahtarı, salt okunur) her 10 dakikada (`SUPERAPP_ITEMS_MINUTES`) çekip yerelde saklar. "Balta'ya sor" stok sorularında **önce bu envanteri** kullanır ("ENVANTER (süper uygulama)", ne kadar önce alındığıyla), WhatsApp'tan çıkan stok ek bilgidir. Basılı rapora "az / biten" kalemler eklenir, `/api/state` içinde `superappStock` olarak da gelir. Süper uygulamaya ulaşılamazsa son kopya kalır.

## Tek kaynak: süper uygulama (stok ve alınacaklar)

Hive sadece WhatsApp'ı işleyen bir sunucudur: **stok, alınacaklar ve alınanlar için kendi kaydını tutmaz ve hiçbir şeyi onaylamaz.** Her 10 dakikada süper uygulamadan salt okunur çeker (`/inventory/hive/items`, `/inventory/hive/purchase-list`), panel / "Balta'ya sor" / rapor oradan okur. WhatsApp'tan çıkan stok, "alınacak" ve "alındı" bilgileri sadece öneri olarak süper uygulamaya gider ve orada onaylanır. Panelde stok/liste düzenleme düğmeleri yoktur (ilgili API'ler 410 döner), WhatsApp yönetici komutlarıyla stok/liste düzeltme de "süper uygulamadan yapılır" der. Aynı şey için art arda öneri gitmez (süper uygulamada açık satır varsa ya da 12 saat içinde kuyruğa girdiyse). Eski yerel `stock` ve `purchases` tabloları dosyada durur ama kullanılmaz. Gerekli: süper uygulamada `GET /inventory/hive/purchase-list` (Krotom/superapp#30); o yayınlanana kadar liste boş görünür, stok çalışır.

## Panel girişi: süper uygulama ile (SSO)

Giriş sayfasında **"Süper uygulama ile giriş"** düğmesi çıkar (aşağıdaki ayarlar yapılınca); şifreyle giriş yedek olarak aynen çalışır. Standart OpenID Connect (kod + PKCE); token'lar tarayıcıya gitmez, kodu Hive sunucusu token'a çevirir.

1. Süper uygulama yönetiminde (Django admin → OpenID clients) yeni istemci: ad "Balta Hive", **redirect address** `http://192.168.1.210:8080/sso/callback` (Hive'ın adresi, birebir aynı). Oluşturunca gösterilen **gizli anahtar sadece bir kez görünür**.
2. Hive `.env`: `SSO_ISSUER=https://admin.baltarobotics.org`, `SSO_CLIENT_ID=...`, `SSO_CLIENT_SECRET=...`, `SSO_REDIRECT_URI=http://192.168.1.210:8080/sso/callback`; sonra `systemctl restart balta`.
3. Yetki (süper uygulamadaki role göre): `ADMIN` ve süper kullanıcı → Admin, `WORKSHOP_ADMIN` / `MENTOR` → Workshop Admin (ikisi de kontrol yetkili). Diğer roller **varsayılan olarak giremez** (panel WhatsApp verisi gösterir). Değiştirmek için `SSO_CONTROL_ROLES` (varsayılan `ADMIN,WORKSHOP_ADMIN,MENTOR`) ve `SSO_VIEWER_ROLES` (salt okunur İzleyici; varsayılan boş), virgülle.
4. SSO oturumu 8 saat sürer (yetkisi alınan biri en geç o zaman düşer). Giriş `Günlük` kaydına yazılır.

## Model karşılaştırması (hangi yerel model daha iyi?)

`scripts/model-bench.js`, adayları Hive'ın **gerçek** analiz hattında (aynı istemler, kurallar, denetimler) 19 Türkçe test mesajıyla dener ve doğruluk + hız tablosu çıkarır. Mini PC'de çalıştırın (hız o makineye göre ölçülür):

```sh
sudo systemctl stop balta            # bellek boşalsın (iş bitince: sudo systemctl start balta)
cd ~/Balta-Hive
node scripts/model-bench.js --list                       # test mesajları
node scripts/model-bench.js --pull qwen2.5:3b qwen3:4b gemma3:4b-it-qat qwen2.5:7b   # indirir (bir kerelik, birkaç GB) ve dener
node scripts/model-bench.js --modes kural --reps 2 qwen3:4b                          # tek model, tek mod, 2 tekrar
```

- Her model **kural** (şu anki: küçük model + Türkçe kurallar) ve **akilli** (model kendisi karar verir) modunda denenir. Not: 3B'den büyük modeller otomatik "akilli" moda geçer; tabloda hangisinin daha iyi olduğunu görürsünüz. Kazanan model için `.env`'e `OLLAMA_MODEL=...` ve gerekirse `ANLAMA=kural|akilli` yazın.
- Qwen3 gibi "düşünen" modellerde düşünme otomatik kapatılır (`OLLAMA_THINK=0`); aynı ayar `.env`'de de kullanılabilir.
- Sonuç `bench-results/*.json` dosyasına yazılır (hangi mesajda ne yanlış gitti). Test mesajlarını `scripts/bench-lib.js` içindeki `CASES` listesine ekleyerek çoğaltabilirsiniz.
- Dikkat: bir modeli ilk kez çalıştırmak (indirme + yükleme) uzun sürer; 8 GB RAM'de 7B model sınırdadır, yavaşlarsa 4B modeller tercih edilir.
