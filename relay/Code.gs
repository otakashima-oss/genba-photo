/**
 * 現場フォト 受け渡し係（Google Apps Script）
 *
 * 会社の Google アカウントの「マイドライブ」に「現場フォト受け渡し」フォルダを作り、
 * 現場フォトから預けられた写真を、相手が現場フォトを開いたときに渡します。
 * 送る人・受け取る人の Google アカウントは、ばらばらでかまいません（ログインも要りません）。
 *
 * 使い方（くわしくは「受け渡し係の設定手順」を見てください）
 *  1. script.google.com で新しいプロジェクトを作り、この文を全部貼り付ける
 *  2. 下の KEY を、社内だけで使う合言葉に書きかえる（英数字で12文字以上がおすすめ）
 *  3. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *     次のユーザーとして実行：自分 ／ アクセスできるユーザー：全員
 *  4. 出てきた「ウェブアプリの URL」と合言葉を、現場フォトの設定に入れる
 *
 * 写真は、受け取られても KEEP_DAYS 日は残ります（同じ人の携帯と iPad の両方が受け取れるように）。
 * それを過ぎると、次にだれかが現場フォトを開いたときにゴミ箱へ移します。
 */

const KEY = 'ここに合言葉を入れる';   // ← 社内だけの合言葉に書きかえる
const FOLDER = '現場フォト受け渡し';   // 写真を預かるフォルダ（会社のマイドライブに自動で作る）
const KEEP_DAYS = 14;                  // 預かってから、この日数がたった写真は片付ける（ゴミ箱へ）
const EVERYONE = '全員';               // 宛先が「全員」のときの名前

function doGet() {
  return out({ ok: true, app: 'genba-relay', v: 1 });
}

function doPost(e) {
  let q;
  try { q = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, err: 'bad' }); }
  if (KEY === 'ここに合言葉を入れる') return out({ ok: false, err: 'nokey' });
  if (!q || q.key !== KEY) return out({ ok: false, err: 'key' });
  try {
    switch (q.action) {
      case 'hello': return out(hello(q)); // 名前を登録して、渡せる相手の一覧を返す
      case 'put': return out(put(q));     // 写真を1枚預かる
      case 'list': return out(list(q));   // 自分あての写真の一覧
      case 'get': return out(get(q));     // 写真を1枚取り出す
      case 'done': return out(done(q));   // この端末は受け取りました
    }
    return out({ ok: false, err: 'action' });
  } catch (err) {
    return out({ ok: false, err: String(err && err.message || err) });
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function folder() {
  const it = DriveApp.getFoldersByName(FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER);
}
function name(s) { return String(s || '').trim().replace(/\s+/g, ' ').slice(0, 40); }
function props() { return PropertiesService.getScriptProperties(); }
function members() { try { return JSON.parse(props().getProperty('members') || '[]'); } catch (e) { return []; } }

function hello(q) {
  const me = name(q.me);
  if (!me) return { ok: false, err: 'me' };
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const m = members();
    if (m.indexOf(me) < 0) { m.push(me); m.sort(); props().setProperty('members', JSON.stringify(m)); }
    return { ok: true, members: m };
  } finally { lock.releaseLock(); }
}

// 写真1枚 ＝ 写真のファイル（.jpg）＋ 情報のファイル（.json）
function put(q) {
  const it = q.item;
  if (!it || !it.id || !it.photo) return { ok: false, err: 'item' };
  const to = name(q.to) || EVERYONE, from = name(q.from), dev = String(q.dev || '');
  const f = folder();
  const photo = f.createFile(Utilities.newBlob(Utilities.base64Decode(it.photo), 'image/jpeg', it.id + '.jpg'));
  const meta = {
    id: String(it.id), site: String(it.site || ''), employee: String(it.employee || ''), shot: String(it.shot || ''),
    created: String(it.created || ''), comment: String(it.comment || '').slice(0, 2000), note: String(it.note || '').slice(0, 2000),
    from: from, fromDev: dev, to: to, put: new Date().toISOString(), photoId: photo.getId(), took: []
  };
  f.createFile(Utilities.newBlob(JSON.stringify(meta), 'application/json', it.id + '_' + Date.now() + '.json'));
  return { ok: true };
}

function list(q) {
  const me = name(q.me), dev = String(q.dev || '');
  if (!me || !dev) return { ok: false, err: 'me' };
  const old = Date.now() - KEEP_DAYS * 86400000, items = [];
  const files = folder().getFilesByType('application/json');
  while (files.hasNext()) {
    const jf = files.next();
    let m;
    try { m = JSON.parse(jf.getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
    if (new Date(m.put).getTime() < old) { trash(jf, m); continue; } // 古いものは片付ける
    // 自分あて・全員あてで、自分（この端末）が送ったものでなく、この端末がまだ受け取っていないもの
    // 同じ名前の携帯と iPad は別々に受け取れる（端末ごとに記録する）
    const forMe = (m.to === me || m.to === EVERYONE) && m.fromDev !== dev;
    if (!forMe || (m.took || []).indexOf(dev) >= 0) continue;
    m.metaId = jf.getId();
    items.push(m);
  }
  items.sort(function (a, b) { return (a.site + a.shot).localeCompare(b.site + b.shot); });
  return { ok: true, items: items.slice(0, 200) };
}

function get(q) {
  const f = DriveApp.getFileById(String(q.photoId));
  if (!inFolder(f)) return { ok: false, err: 'notfound' };
  return { ok: true, photo: Utilities.base64Encode(f.getBlob().getBytes()) };
}

function done(q) {
  const dev = String(q.dev || '');
  const jf = DriveApp.getFileById(String(q.metaId));
  if (!inFolder(jf)) return { ok: true };
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const m = JSON.parse(jf.getBlob().getDataAsString('UTF-8'));
    // 受け取った端末を記録する（同じ名前の別の端末もあとで受け取れるように、期限までは残す）
    if ((m.took || []).indexOf(dev) < 0) { m.took = (m.took || []).concat([dev]); jf.setContent(JSON.stringify(m)); }
    return { ok: true };
  } finally { lock.releaseLock(); }
}

function inFolder(f) {
  const id = folder().getId(), ps = f.getParents();
  while (ps.hasNext()) if (ps.next().getId() === id) return true;
  return false;
}
function trash(jf, m) {
  try { DriveApp.getFileById(m.photoId).setTrashed(true); } catch (e) {}
  jf.setTrashed(true);
}
