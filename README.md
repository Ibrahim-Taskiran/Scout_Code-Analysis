# 🛡️ Scout Code Analysis

![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Ollama](https://img.shields.io/badge/Ollama-Local_AI-000000?logo=ollama&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

Scout, bir proje klasörünü bilgisayarınızda çalışan bir yapay zekâ modeliyle ([Ollama](https://ollama.com)) inceleyen masaüstü uygulamasıdır. Güvenlik, performans, kod kalitesi, test ve mimari sorunlarını bulur, düzeltme önerir ve isterseniz düzeltmeyi dosyaya uygular. Kodunuz bilgisayarınızdan çıkmaz. Arayüz Türkçe ve İngilizcedir.

![Analiz modları](Docs/ekran-goruntuleri/modlar.png)

## Modlar

| Mod | Ne yapar | Model gerekir mi |
|---|---|---|
| 🚀 **Hızlı Tarama** | Sabit kurallarla saniyeler içinde tarar. | Hayır |
| 📢 **Yayın Öncesi Kontrol** | Projeyi herkese açmadan önce parolaları, anahtar dosyalarını, lisansı, hata ayıklama kalıntılarını, kişisel yolları, tehlikeli çağrıları ve eski commit'lerdeki gizli bilgileri denetler. | Hayır |
| 🔀 **Değişiklikleri İncele** | Yalnız seçtiğiniz dala göre değişen satırları inceler. Commit edilmemiş ve yeni dosyalar da dahildir. | Evet |
| ⚡ **Hızlı Mod** | Dosya başına en önemli sorunları listeler. | Evet |
| 🔍 **Derin Mod** | Daha ayrıntılı inceler. | Evet |

Derin Mod ve Değişiklikleri İncele modunda bulunan sorunları tek tek ya da toplu düzeltebilirsiniz. Scout her dosyayı değiştirmeden önce yedekler. Yapay zekâ yanılabilir, bu yüzden düzeltmeleri commit etmeden önce okuyun.

## Diğer özellikler

- **Aynı kodu iki kez incelemez.** Modelin yanıtlarını saklar. Sonraki analizde yalnız değişen kod modele gider.
- **`.gitignore` dosyasına uyar.** Belgeleri, JSON verilerini ve `.env` dosyalarını modele göndermez.
- **En riskli dosyadan başlar.** Analizi yarıda durdurursanız o ana kadar incelenen dosyaların raporu kalır.
- **Rapor verir.** PDF, Markdown veya başka bir yapay zekâya verilecek hazır bir prompt olarak kaydedebilirsiniz.
- **Sohbet.** Rapordaki sorunları yerel modele sorabilirsiniz.

![Rapor](Docs/ekran-goruntuleri/rapor.png)

## Modeller

Modeli Ayarlar sayfasından seçersiniz. Bilgisayarda yoksa Scout indirir. Ollama'da kurulu başka modelleri de kullanabilirsiniz.

| Model | Boyut | Bellek | Lisans |
|---|---|---|---|
| `qwen3.5:4b` (varsayılan) | 3,3 GB | 8 GB | Apache-2.0 |
| `qwen3.5:9b` | 6,6 GB | 16 GB | Apache-2.0 |
| `ornith-1.5:9b` | 6,6 GB | 16 GB | MIT |

6 GB ekran kartı belleğinde 4b modeli tamamen karta sığar. 9b modellerinin bir bölümü işlemcide çalışır, bu yüzden daha yavaştır. Liste [`src/main/models.json`](src/main/models.json) dosyasındadır.

## Çalıştırma

[Node.js](https://nodejs.org) 24 gerekir. Yapay zekâ modları için Ollama da gerekir; kurulu değilse Scout Windows ve macOS'ta kurmayı önerir.

```bash
git clone https://github.com/Ibrahim-Taskiran/Scout_Code-Analysis.git
cd Scout_Code-Analysis
npm install
npm start
```

| Komut | Ne yapar |
|---|---|
| `npm run dev` | Geliştirme modunda açar, değişiklikler hemen görünür |
| `npm test` | Testleri çalıştırır (Ollama gerekmez) |
| `npm run dist` | `release/` klasöründe kurulum dosyası oluşturur |

## Yapı

- `src/main`: Electron ana süreci. Dosya tarama, sabit kurallar, Ollama bağlantısı, düzeltme, rapor ve SQLite veritabanı burada.
- `src/renderer`: React arayüzü. Metinler `locales/tr.json` ve `locales/en.json` dosyalarında.
- `tests`: Vitest testleri. Ollama yerine sahte bir sunucu kullanırlar.

## Lisans

[MIT](LICENSE)
