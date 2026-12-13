# ieulearn-mcp

İzmir Ekonomi Üniversitesi **IEULearn** (learn.ieu.edu.tr) ve **Panopto** ders kayıtları için bir [MCP](https://modelcontextprotocol.io) sunucusu. Claude gibi bir yapay zeka asistanı dersleri, ödevleri, sınav takvimini, ders içeriğini ve hocanın ders anlatımını (zaman damgalı metin olarak) okuyabilir.

*An MCP server for Izmir University of Economics' IEULearn LMS and its Panopto lecture recordings: courses, assignments, exam schedule, course content and timestamped lecture transcripts.*

- Bağımlılık yok: yalnızca Node 22+ (ses tanıma için ffmpeg).
- Siteye yalnızca `upload_file` ile, onay verilince ödev teslim eder; başka hiçbir şeyi değiştirmez. Dosya indirirken bu bilgisayara yazar.
- Şifre yalnızca bu bilgisayarda kalır (ortam değişkeni ya da `.env`); araç yanıtlarına ve yapay zekaya gitmez.
- Gayri resmi bir araçtır, üniversiteyle bağı yoktur. Kendi hesabınızla, kendi verileriniz için kullanın.

## Araçlar

| Araç | Ne döndürür |
|---|---|
| `list_courses` | Bu dönemin dersleri (kod, ad, IEULearn numarası) |
| `list_assignments` | Ödevler: durum, son teslim, bağlantı |
| `list_notifications` | Bildirimler (zil): yeni ödev, hocanın mesajı, gönderim onayı; `only_new` ile yalnızca yeniler |
| `list_exams` | Sınav takvimi (analytics.ieu.edu.tr) |
| `course_content` | Dersin haftalık planı ve dosya listesi |
| `list_documents` | İndirilebilir tüm belgeler ve adresleri: ders kaynakları (PDF/PPTX kopyaları, syllabus), ödev ekleri ve gönderimlerim, duyuru ekleri |
| `read_learn_page` | Herhangi bir `/student...` sayfasının metni (duyuru, ödev ayrıntısı vb.) |
| `download_file` | Ders dosyasını, ödev ya da duyuru ekini indirir (`~/.ieulearn-mcp/files/<ders>/`); `as_text` ile PDF metnini de döndürür |
| `upload_file` | Yerel dosyayı ödeve teslim eder. Önce gönderilecek dosya/ödevi gösterir; `confirm=true` ile gönderir ve gönderimlerimi döndürür |
| `panopto_videos` | Dersin Panopto kayıtları: tarih, süre, altyazı var mı |
| `panopto_transcript` | Kaydın `[12:34] ...` biçiminde konuşma metni |

Panopto'ya IEULearn'deki Panopto aracının kullandığı LTI 1.3 girişiyle bağlanılır. Kaydın altyazısı yoksa ses yazıya çevrilir: OpenAI uyumlu bir konuşma tanıma uç noktası (varsayılan [EVREN](https://evren-llmapi.ssyz.org.tr), `qwen3-asr-1.7b`) ya da yerel [whisper.cpp](https://github.com/ggml-org/whisper.cpp). Metin önbelleğe yazılır (`~/.ieulearn-mcp`), aynı kayıt ikinci kez anında gelir. Uzun bir dersin ilk çevrimi dakikalar sürebilir.

## Kurulum

```bash
git clone https://github.com/ErdemOzbaykus/ieulearn-mcp.git
cd ieulearn-mcp
cp .env.example .env   # IEU_USER ve IEU_PASS'ı doldurun
npm test
```

Ses tanıma için: `brew install ffmpeg`, sonra `.env`'de `ASR_API_KEY` (EVREN anahtarı) ya da `brew install whisper-cpp` ve bir model (`WHISPER_MODEL=/tam/yol/ggml-large-v3-turbo-q5_0.bin`).

### Claude Code

```bash
claude mcp add ieulearn -s user -- node /tam/yol/ieulearn-mcp/index.js
```

### Claude Desktop

`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "ieulearn": { "command": "node", "args": ["/tam/yol/ieulearn-mcp/index.js"] }
  }
}
```

Ayarlar `.env` yerine ortam değişkeniyle de verilebilir (`IEU_USER`, `IEU_PASS`, `IEULEARN_WATCH`, `ASR_API_KEY`, `WHISPER_MODEL`, `IEULEARN_CACHE`, indirme klasörü için `IEULEARN_DOWNLOADS`); başka bir yerdeki ayar dosyası için `IEULEARN_ENV_FILE`. Tüm seçenekler: [.env.example](.env.example).

### Anlık bildirim

`IEULEARN_WATCH=5` verilirse sunucu bildirimleri 5 dakikada bir (en az 2) yoklar. Yeni bir bildirim gelince:

- macOS'ta sistem bildirimi gösterir,
- Claude Code'a [kanal](https://code.claude.com/docs/en/channels) olarak iletir. Kanallar araştırma önizlemesinde; oturumu şöyle başlatın:

```bash
claude --dangerously-load-development-channels server:ieulearn
```

İletilen bildirimler `~/.ieulearn-mcp/notified.json`'da tutulur, yeniden başlatınca tekrar gelmez. Sitede okundu işaretlenmez.

## Örnek istekler

- "Bu hafta teslimi olan ödevlerim neler?"
- "MCE412'nin son ders kaydında hoca neyi anlattı? Önemli formülleri zaman damgasıyla çıkar."
- "Sınavlarıma göre bir çalışma planı yap."
- "MCE350'nin PCB tasarımı slaytını indir ve özetle."
- "MCE412'nin tüm ödev föylerini indir."
- "~/Desktop/hw1.pdf dosyasını MCE412 HW1 ödevine yükle."

## İlgili

[Lecting](https://github.com/ErdemOzbaykus/lecting): aynı bağlantıyla ders dosyalarından ve Panopto kayıtlarından not, test ve sesli özet üreten yerel çalışma masası.

## Lisans

MIT, bkz. [LICENSE](LICENSE).
