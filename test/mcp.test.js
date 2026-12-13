const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const path = require('path');
const P = require('../lib/panopto');
const { vttToText } = require('../lib/transcribe');
const { htmlText, TOOLS, fresh } = require('../index');
const { parseNotifications, payloads, parsePlan, parseAttachments, parseAnnouncementFiles, parseUploadForm } = require('../lib/parse');

const ID = '5988b11c-18c9-4f36-bce1-b4ce00d5b292';

test('vttToText: SRT -> zaman damgalı paragraflar, tekrar satırı atılır', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,000\nMerhaba\n\n2\n00:00:03,000 --> 00:00:05,000\nMerhaba\n\n3\n00:01:05,500 --> 00:01:07,000\nOhm <i>yasası</i>\n';
  assert.equal(vttToText(srt), '[0:01] Merhaba\n[1:05] Ohm yasası\n');
});

test('autoForm: LTI formunun adresi ve gizli alanları (HTML kaçışları çözülür)', () => {
  const f = P.autoForm('<form id="ltiAutoForm" action="https://panopto.ieu.edu.tr/x/login?a=1&amp;b=2" method="post"><input type="hidden" name="iss" value="https://learn.ieu.edu.tr"><input type="hidden" name="id_token" value="a&quot;b"></form>');
  assert.equal(f.action, 'https://panopto.ieu.edu.tr/x/login?a=1&b=2');
  assert.equal(f.body.get('iss'), 'https://learn.ieu.edu.tr');
  assert.equal(f.body.get('id_token'), 'a"b');
  assert.equal(P.autoForm('<p>form yok</p>'), null);
});

test('folderFrom: yönlendirmedeki ders klasörü; parseSessions: yalnızca geçerli kayıtlar', () => {
  assert.equal(P.folderFrom(['https://p/a', `https://p/EmbeddedList.aspx?embedded=1&folderID=${ID}`]), ID);
  assert.equal(P.folderFrom([`https://p/List.aspx#folderID=%22${ID}%22`]), ID);
  assert.equal(P.folderFrom(['https://p/a']), null);
  const s = P.parseSessions({ Results: [
    { DeliveryID: ID.toUpperCase(), SessionName: 'Hafta\n3', StartTime: '/Date(1724583014866)/', Duration: 2700.4, HasCaptions: true },
    { DeliveryID: '../etc', SessionName: 'kötü' },
  ] });
  assert.deepEqual(s, [{ id: ID, title: 'Hafta 3', start: '2024-08-25T10:50:14.866Z', minutes: 45, captions: true }]);
});

test('htmlText ve read_learn_page site dışına çıkmaz', async () => {
  assert.equal(htmlText('<script>x()</script><p>Merhaba&nbsp;<a href="/student/a">bağ</a></p><p>iki</p>'), 'Merhaba bağ [/student/a]\niki');
  const page = TOOLS.find(t => t.name === 'read_learn_page');
  for (const p of ['https://evil.example/student', '/login', '/studentx', '//evil.example/student']) {
    await assert.rejects(page.run({ path: p }), /Yalnızca/);
  }
});

test('MCP sunucusu: initialize ve tools/list (ağ yok)', async () => {
  const p = spawn(process.execPath, [path.join(__dirname, '../index.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  p.stdout.on('data', d => { out += d; });
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  p.stdin.end();
  await new Promise(r => p.on('close', r));
  const [init, list, extra] = out.trim().split('\n').map(JSON.parse);
  assert.equal(init.result.serverInfo.name, 'ieulearn');
  assert.deepEqual(list.result.tools.map(t => t.name), ['list_courses', 'list_assignments', 'list_notifications', 'list_exams', 'course_content', 'list_documents', 'read_learn_page', 'download_file', 'upload_file', 'panopto_videos', 'panopto_transcript']);
  assert.equal(extra, undefined); // bildirime yanıt yok
});

test('ffHeaders: çerez yalnızca Panopto akışına, yalnızca https', () => {
  const pj = { header: 'a=1' };
  assert.deepEqual(P.ffHeaders(pj, 'https://panopto.ieu.edu.tr/Panopto/Content/x.mp4'), ['-protocol_whitelist', 'https,tls,tcp,crypto', '-headers', 'Cookie: a=1\r\n']);
  assert.deepEqual(P.ffHeaders(pj, 'https://cdn.example/x.mp4'), ['-protocol_whitelist', 'https,tls,tcp,crypto']);
  assert.deepEqual(P.ffHeaders(pj, 'http://panopto.ieu.edu.tr/x.mp4'), ['-protocol_whitelist', 'https,tls,tcp,crypto']);
});

test('download_file: site dışı ve öğrenci/yükleme dışı adresleri reddeder (ağ yok)', async () => {
  const dl = TOOLS.find(t => t.name === 'download_file');
  for (const url of ['https://evil.example/uploads/a.pdf', '/login', '/admin/x.pdf', 'javascript:alert(1)', 'http://learn.ieu.edu.tr/uploads/a.pdf']) {
    await assert.rejects(dl.run({ url }), /Yalnızca|geçersiz/);
  }
});

test('bildirimler: satırlar ayrışır, site dışı bağlantı atılır; fresh yalnızca yenileri bir kez verir', () => {
  const row = (id, cls, href, t) => `<a href="${href}"\n class="kc-notif-row ov-notif-item${cls}"\n data-id="${id}"><strong>${t}</strong><time>4 saat önce</time><span class="ov-notif-react-msg">Hoca:\nToday&apos;s &quot;lab&quot;</span></a>`;
  const html = row(2, ' is-unread', 'https://learn.ieu.edu.tr/student?msg=1#messages', 'A: Today&apos;s') + row(1, '', 'https://evil.example/x', 'B');
  const l = parseNotifications(html, 'https://learn.ieu.edu.tr');
  assert.deepEqual(l[0], { id: '2', title: "A: Today's", message: 'Hoca: Today\'s "lab"', time: '4 saat önce', unread: true, url: 'https://learn.ieu.edu.tr/student?msg=1#messages' });
  assert.equal(l[1].url, null);
  const fs = require('fs'), os = require('os');
  process.env.IEULEARN_CACHE = fs.mkdtempSync(path.join(os.tmpdir(), 'ieu-n-'));
  try {
    assert.deepEqual(fresh(l).map(n => n.id), ['2']); // ilk çalışma: okunmamışlar
    assert.deepEqual(fresh(l), []);
    assert.deepEqual(fresh([{ id: '3', unread: false }, ...l]).map(n => n.id), ['3']);
  } finally { fs.rmSync(process.env.IEULEARN_CACHE, { recursive: true }); delete process.env.IEULEARN_CACHE; }
});

test('belgeler: PDF/PPTX ikizleri ve syllabus listede; ödev ekleri ve duyuru ekleri site içi adresleriyle', () => {
  const O = 'https://learn.ieu.edu.tr', pl = o => `data-rv-payload="${JSON.stringify(o).replace(/"/g, '&quot;')}"`;
  const plan = [pl({ id: 1, title: 'Hafta 1', file_name: 'Hafta 1.pdf', file_ext: 'pdf' }), pl({ id: 2, title: 'Hafta 1', file_name: 'Hafta 1.pptx', file_ext: 'pptx' }), pl({ id: 3, title: 'Syllabus', file_name: 's.pdf' }), pl({ id: 1, title: 'Hafta 1', file_name: 'Hafta 1.pdf' })].join(' ');
  assert.deepEqual(payloads(plan).map(p => p.id), [1, 2, 3]);
  assert.deepEqual(parsePlan(plan).map(p => p.id), [1]); // course_content tek kopya gösterir
  const det = '<a class="sad-att" href="https://learn.ieu.edu.tr/uploads/assignments/2026/11/helper_a_Sheet4.pdf" target="_blank" title="Sheet 4.pdf"></a>'
    + '<a class="sad-att" href="/uploads/assignments/2026/11/submission_1_2_3.pdf" title="benim.pdf"></a><a class="sad-att" href="https://evil.example/x.pdf" title="x"></a>';
  assert.deepEqual(parseAttachments(det, O), [
    { file: 'Sheet 4.pdf', url: O + '/uploads/assignments/2026/11/helper_a_Sheet4.pdf', kind: 'ek' },
    { file: 'benim.pdf', url: O + '/uploads/assignments/2026/11/submission_1_2_3.pdf', kind: 'gönderimim' },
  ]);
  const ann = '<article x><div class="ov-ann-tl-course">2026-1 MCE 402 Mekatronik 1</div><h4 class="ov-ann-card-title">\n HW1 <span>x</span></h4>'
    + '<a class="ov-ann-file" href="https://learn.ieu.edu.tr/student/announcements/3291/file/0" title="HW1 &amp; şablon.docx">';
  assert.deepEqual(parseAnnouncementFiles(ann, O), [{ course: 'MCE402', title: 'HW1', file: 'HW1 & şablon.docx', url: O + '/student/announcements/3291/file/0' }]);
});

test('parseUploadForm: dosya alanlı form, gizli alanlar; site dışı ya da dosyasız form yok sayılır', () => {
  const page = 'https://learn.ieu.edu.tr/student/assignments/7/detail';
  assert.equal(parseUploadForm('<form action="https://evil.example/up"><input type="file" name="f"></form><form action="/x"><input name="a"></form>', page), null);
  assert.deepEqual(parseUploadForm('<form method="post" action="/student/assignments/7/submit" enctype="multipart/form-data"><input type="hidden" name="csrf_token" value="a&amp;b"><input type="file" name="files[]" multiple></form>', page),
    { action: 'https://learn.ieu.edu.tr/student/assignments/7/submit', fileField: 'files[]', fields: { csrf_token: 'a&b' } });
  assert.equal(parseUploadForm('<form><input type="file" name="f"></form>', page).action, page); // boş action: aynı sayfa
});

test('upload_file: önizleme göndermez, confirm ile formdaki adrese csrf ve dosyayla gönderir; gizli dosyayı reddeder', async () => {
  const fs = require('fs'), os = require('os'), learn = require('../lib/learn');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ieu-u-')), f = path.join(dir, 'odev.pdf');
  fs.writeFileSync(f, '%PDF-1.4 merhaba');
  fs.mkdirSync(path.join(dir, '.ssh')); fs.writeFileSync(path.join(dir, '.ssh', 'id'), 'gizli');
  const orig = { ...learn }, posts = [];
  let submitted = false;
  Object.assign(process.env, { IEU_USER: 'u', IEU_PASS: 'p' });
  learn.loginLearn = async () => ({ home: '' });
  learn.assignmentsFragment = async () => new Response('<article data-sa-id="99" data-sa-group="pending"><a class="st-assign-link" href="/student/assignments/7"></a><span class="st-assign-title">HW 1</span> 2026-1 MCE 412</article>');
  learn.req = async (jar, url, opt = {}) => {
    if (opt.method === 'POST') { posts.push({ url, opt }); submitted = true; return new Response('{"success":true}', { headers: { 'content-type': 'application/json' } }); }
    return new Response('<form action="/student/assignments/7/submit" method="post"><input type="hidden" name="csrf_token" value="tok"><input type="file" name="file"></form>'
      + (submitted ? '<a class="sad-att" href="/uploads/assignments/submission_7_odev.pdf" title="odev.pdf"></a>' : ''));
  };
  const up = TOOLS.find(t => t.name === 'upload_file');
  try {
    const pre = JSON.parse(JSON.stringify(await up.run({ assignment: 'https://learn.ieu.edu.tr/student/assignments/7', path: f })));
    assert.equal(posts.length, 0);
    assert.deepEqual(pre.would_upload, { assignment: '7', course: 'MCE412', title: 'HW 1', due: null, status: 'pending', file: fs.realpathSync(f), name: 'odev.pdf', bytes: 16, to: 'https://learn.ieu.edu.tr/student/assignments/7/submit' });
    const done = await up.run({ assignment: '7', path: f, confirm: true });
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, 'https://learn.ieu.edu.tr/student/assignments/7/submit');
    assert.equal(posts[0].opt.body.get('csrf_token'), 'tok');
    assert.equal(await posts[0].opt.body.get('file').text(), '%PDF-1.4 merhaba');
    assert.equal(posts[0].opt.body.get('file').name, 'odev.pdf');
    assert.equal(done.submissions[0].file, 'odev.pdf');
    for (const bad of [path.join(dir, '.ssh', 'id'), path.join(dir, 'yok.pdf'), path.join(__dirname, '../.env')]) {
      await assert.rejects(up.run({ assignment: '7', path: bad, confirm: true }), /Gizli|bulunamadı|Ayar/);
    }
    assert.equal(posts.length, 1);
  } finally { Object.assign(learn, orig); fs.rmSync(dir, { recursive: true }); delete process.env.IEU_USER; delete process.env.IEU_PASS; }
});
