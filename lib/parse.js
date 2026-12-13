// Okul sitelerinden gelen metni ayrıştırır (ağ yok, test edilebilir).
const decode = s => s.replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// <input name="X" value="..."> değerini döndürür (csrf belirteci vb.)
function field(html, name) {
  const tag = new RegExp(`<input[^>]*name="${name}"[^>]*>`).exec(html)?.[0];
  const v = /value="([^"]*)"/.exec(tag || '');
  if (!v) throw new Error('giriş formunda alan yok: ' + name);
  return decode(v[1]);
}

// IEULearn öğrenci ana sayfası (/student): dönem dersleri (<article class="dash-course" ...>).
function parseCourses(html) {
  const out = [];
  for (const m of html.matchAll(/<article\b[^>]*\bclass="dash-course"[^>]*>/g)) {
    const tag = m[0];
    if (/data-course-status="(?!ongoing")/.test(tag)) continue;
    const id = +(/data-course-id="(\d+)"/.exec(tag) || [])[1];
    const t = /\d{4}-\d\s+([A-Z]+)\s*(\d+)\s+(.+?)(?:\s+(?:\d+\s*-\s*)?\d+)?$/.exec(decode((/data-course-title="([^"]*)"/.exec(tag) || [])[1] || '').trim());
    if (id && t) out.push({ course: t[1] + t[2], name: t[3].trim(), courseId: id });
  }
  return out;
}

// IEULearn "Ders İçeriği": dosyalar data-rv-payload JSON'unda.
const RANK = { pdf: 0, pptx: 1, ppt: 2, docx: 3, doc: 4 };
// Sayfadaki tüm dosya kayıtları (aynı başlıklı PDF/PPTX ikizleri ve syllabus dahil).
const payloads = html => [...html.matchAll(/data-rv-payload="([^"]*)"/g)].map(m => { try { return JSON.parse(decode(m[1])); } catch { return null; } })
  .filter((p, i, a) => p?.id && p.file_name && a.findIndex(q => q?.id === p.id) === i);
function parsePlan(html) {
  const seen = new Map();
  for (const p of payloads(html)) {
    if (/syllabus/i.test(p.title)) continue; // syllabus çalışma kaynağı değil
    const key = p.title.trim().toLowerCase(), cur = seen.get(key);
    if (!cur || (RANK[p.file_ext] ?? 9) < (RANK[cur.file_ext] ?? 9)) seen.set(key, p); // aynı başlıkta PDF'i tercih et
  }
  return [...seen.values()];
}

// Hocanın konu açıklamasına bağlantı olarak koyduğu dosyalar (/uploads/editor-files/...), ör. MCE412'nin haftalık PPTX'leri.
// Yalnızca IEULearn'deki adresler: oturum çerezi başka siteye gitmesin.
function parseLinks(html, origin) {
  const seen = new Map();
  for (const m of html.matchAll(/<a\b[^>]*\bhref="([^"]*\/uploads\/editor-files\/[^"]*\.(pdf|pptx?|docx?))"[^>]*>([^<]*)<\/a>/gi)) {
    let url;
    try { url = new URL(decode(m[1]), origin); } catch { continue; }
    if (url.origin !== origin || seen.has(url.href)) continue;
    const ext = m[2].toLowerCase(), name = decode(m[3]).replace(/[\\/]/g, '-').trim() || url.pathname.split('/').pop();
    const file = name.toLowerCase().endsWith('.' + ext) ? name : `${name}.${ext}`;
    seen.set(url.href, { url: url.href, file_name: file, title: file.slice(0, -ext.length - 1) });
  }
  return [...seen.values()];
}

const MONTHS = { Oca: 1, Şub: 2, Mar: 3, Nis: 4, May: 5, Haz: 6, Tem: 7, Ağu: 8, Eyl: 9, Eki: 10, Kas: 11, Ara: 12 };

// /student/assignments/overview-fragment kartları: durum (pending|submitted|graded), başlık, ders, "Son teslim 06 Kas 2026, 23:59".
function parseAssignments(html, origin) {
  return html.split('<article').slice(1).filter(b => /data-sa-id=/.test(b)).map(b => {
    const d = /Son teslim\s+(\d{1,2})\s+(\p{L}+)\s+(\d{4}),\s*(\d{1,2}):(\d{2})/u.exec(b);
    const mon = d && MONTHS[d[2].slice(0, 3)];
    const c = /\d{4}-\d\s+([A-Z]+)\s*(\d+)/.exec(b);
    const href = /class="st-assign-link"[^>]*\bhref="([^"]+)"/.exec(b)?.[1];
    let url = null; // kartın ödev sayfası; yalnızca IEULearn içinde kalan http(s) bağlantı
    try { const x = new URL(decode(href), origin); if (x.origin === origin) url = x.href; } catch { /* bağlantı yok */ }
    return {
      url,
      id: /data-sa-id="(\d+)"/.exec(b)[1],
      status: /data-sa-group="(\w+)"/.exec(b)?.[1] || 'pending',
      title: decode((/st-assign-title">\s*([^<]*?)\s*</.exec(b) || [])[1] || ''),
      course: c ? c[1] + c[2] : '',
      due: mon ? `${d[3]}-${String(mon).padStart(2, '0')}-${d[1].padStart(2, '0')}T${d[4].padStart(2, '0')}:${d[5]}:00+03:00` : null, // İstanbul saati
    };
  });
}

// Sınav takvimi (.ics): SUMMARY "Sınav: MCE 350 ..." -> course "MCE350", zamanlar UTC.
function parseIcs(txt) {
  const flat = txt.replace(/\r?\n[ \t]/g, ''); // katlanmış satırları aç
  return flat.split('BEGIN:VEVENT').slice(1).map(b => {
    const g = k => (new RegExp(`^${k}[^:\\n]*:(.*)$`, 'm').exec(b) || [])[1]?.trim();
    const iso = s => s && s.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z');
    const m = /Sınav:\s*([A-Z]+)\s*(\d+)/.exec(g('SUMMARY') || '');
    return m && { course: m[1] + m[2], start: iso(g('DTSTART')), end: iso(g('DTEND')), room: g('LOCATION') || '' };
  }).filter(Boolean);
}

// Ödev ayrıntısı (/student/assignments/<id>/detail) ekleri: hocanın dosyaları (helper_) ve öğrencinin gönderimleri (submission_).
function parseAttachments(html, origin) {
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*class="sad-att"[^>]*>/g)) {
    const href = /href="([^"]*)"/.exec(m[0])?.[1], name = /title="([^"]*)"/.exec(m[0])?.[1];
    let url; try { url = new URL(decode(href || ''), origin); } catch { continue; }
    if (url.origin !== origin) continue; // site dışı bağlantıya oturum çerezi gitmez
    out.push({ file: decode(name || '') || url.pathname.split('/').pop(), url: url.href, kind: /\/submission_/.test(url.pathname) ? 'gönderimim' : 'ek' });
  }
  return out;
}

// Duyuru akışı (/student/announcements/overview-fragment) ekleri: { course, title, file, url }.
function parseAnnouncementFiles(html, origin) {
  const out = [];
  for (const b of html.split('<article').slice(1)) {
    const c = /ov-ann-tl-course">[^<]*?\b([A-Z]{2,})\s*(\d{3})\b/.exec(b), title = decode((/ov-ann-card-title">\s*([^<]*?)\s*</.exec(b) || [])[1] || '');
    for (const m of b.matchAll(/<a class="ov-ann-file" href="([^"]*)" title="([^"]*)"/g)) {
      let url; try { url = new URL(decode(m[1]), origin); } catch { continue; }
      if (url.origin === origin) out.push({ course: c ? c[1] + c[2] : '', title, file: decode(m[2]), url: url.href });
    }
  }
  return out;
}

// /notifications sayfası: { id, title, message, time ("4 saat önce"), unread, url }. Yalnızca site içi bağlantılar.
function parseNotifications(html, origin) {
  const out = [];
  for (const m of html.matchAll(/<a href="([^"]*)"\s+class="kc-notif-row([^"]*)"\s+data-id="(\d+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const txt = re => decode((re.exec(m[4]) || [])[1] || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    let url = null; try { const x = new URL(decode(m[1]), origin); if (x.origin === origin) url = x.href; } catch { /* bağlantı yok */ }
    out.push({ id: m[3], title: txt(/<strong>([\s\S]*?)<\/strong>/), message: txt(/ov-notif-react-msg">([\s\S]*?)<\/span>/), time: txt(/<time>([\s\S]*?)<\/time>/), unread: /\bis-unread\b/.test(m[2]), url });
  }
  return out;
}

// Ödev sayfasındaki dosya yükleme formu: { action, fileField, fields (gizli alanlar: csrf vb.) }; yoksa null.
// Uç nokta sabit yazılmaz, sayfadaki formdan okunur. Yalnızca site içi https adres.
function parseUploadForm(html, page) { // page: formun bulunduğu sayfanın adresi (boş action ona gider)
  const origin = new URL(page).origin;
  for (const m of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const file = /<input\b[^>]*\btype="file"[^>]*>/i.exec(m[2])?.[0], fileField = file && /\bname="([^"]+)"/.exec(file)?.[1];
    if (!fileField) continue;
    let action; try { action = new URL(decode(/\baction="([^"]*)"/i.exec(m[1])?.[1] || ''), page); } catch { continue; }
    if (action.origin !== origin || action.protocol !== 'https:') continue;
    const fields = {};
    for (const t of m[2].matchAll(/<input\b[^>]*\btype="hidden"[^>]*>/gi)) {
      const n = /\bname="([^"]+)"/.exec(t[0])?.[1];
      if (n) fields[decode(n)] = decode(/\bvalue="([^"]*)"/.exec(t[0])?.[1] || '');
    }
    return { action: action.href, fileField: decode(fileField), fields };
  }
  return null;
}

module.exports = { parseUploadForm, decode, field, parseCourses, parsePlan, parseLinks, parseAssignments, parseIcs, parseNotifications, payloads, parseAttachments, parseAnnouncementFiles };
