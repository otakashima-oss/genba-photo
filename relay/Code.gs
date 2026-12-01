/* ※ 版33から使っていません。写真は各自の Google ドライブの郵便受けで渡します（資料/友だちに渡す準備の手順.md）。参考に残しています。 */
/**
 * 現場フォト 受け渡し係（Google Apps Script）版2：友だち登録
 *
 * 会社の Google アカウントの「マイドライブ」に「現場フォト受け渡し」フォルダを作り、
 * 現場フォトから預けられた写真を、相手が現場フォトを開いたときに渡します。
 * 各自は自分の Google アカウントでアプリにログインしています。受け渡し係は、その Google のログインで本人を確かめます。
 * 写真を渡せるのは「友だち」（QR コード・招待リンクで登録した相手）と、自分の別の端末（iPad など）だけです。
 *
 * 使い方（くわしくは 資料\受け渡し係の設定手順.md）
 *  1. 会社の Google アカウントで script.google.com を開き、新しいプロジェクトを作って、この文を全部貼り付ける
 *  2. 下の KEY を、社内だけで使う合言葉に書きかえる（英数字で12文字以上がおすすめ）
 *  3. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *     次のユーザーとして実行：自分 ／ アクセスできるユーザー：全員
 *  4. 出てきた「ウェブアプリの URL」と合言葉を、現場フォトの設定に入れる（「設定用リンク」で社員に配れる）
 *
 * 写真は、受け取られても KEEP_DAYS 日は残ります（同じ人の携帯と iPad の両方が受け取れるように）。
 * それを過ぎると、次にだれかが現場フォトを開いたときにゴミ箱へ移します。
 */

const KEY = 'ここに合言葉を入れる';   // ← 社内だけの合言葉に書きかえる
const CLIENT_ID = '363839598685-k1f388ic9e3m2e4u53vtr3edsdpmmrmt.apps.googleusercontent.com'; // 現場フォトの Google ログイン（config.js と同じ）
const FOLDER = '現場フォト受け渡し';   // 写真を預かるフォルダ（会社のマイドライブに自動で作る）
const KEEP_DAYS = 14;                  // 預かってから、この日数がたった写真は片付ける（ゴミ箱へ）
const INVITE_DAYS = 7;                 // 友だち追加の QR・リンクが使える日数

function doGet() {
  return out({ ok: true, app: 'genba-relay', v: 2 });
}

function doPost(e) {
  let q;
  try { q = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, err: 'bad' }); }
  if (KEY === 'ここに合言葉を入れる') return out({ ok: false, err: 'nokey' });
  if (!q || q.key !== KEY) return out({ ok: false, err: 'key' });
  try {
    const me = whoIs(q.token);          // Google のログインで本人を確かめる
    if (!me) return out({ ok: false, err: 'login' });
    switch (q.action) {
      case 'hello': return out(hello(me, q));       // 名前を登録して、友だちの一覧を返す
      case 'invite': return out(invite(me));        // 友だち追加の合図（QR・リンク）を作る
      case 'join': return out(join(me, q));         // 合図を読んで友だちになる
      case 'unfriend': return out(unfriend(me, q)); // 友だちから外す
      case 'put': return out(put(me, q));           // 写真を1枚預かる
      case 'list': return out(list(me, q));         // 自分あての写真の一覧
      case 'get': return out(get(me, q));           // 写真を1枚取り出す
      case 'done': return out(done(me, q));         // この端末は受け取りました
    }
    return out({ ok: false, err: 'action' });
  } catch (err) {
    return out({ ok: false, err: String(err && err.message || err) });
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function props() { return PropertiesService.getScriptProperties(); }
function pget(k, d) { try { const v = props().getProperty(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function pset(k, v) { props().setProperty(k, JSON.stringify(v)); }
function locked(fn) { const lock = LockService.getScriptLock(); lock.waitLock(10000); try { return fn(); } finally { lock.releaseLock(); } }
function folder() {
  const it = DriveApp.getFoldersByName(FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(FOLDER);
}
function clean(s, n) { return String(s || '').trim().replace(/\s+/g, ' ').slice(0, n || 40); }

// Google のログイン（アクセストークン）から、本人のメールアドレスを得る。50分は覚えておく
function whoIs(token) {
  token = String(token || '');
  if (!token) return '';
  const cache = CacheService.getScriptCache(), ck = 'tk' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  const hit = cache.get(ck); if (hit) return hit;
  const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return '';
  const j = JSON.parse(r.getContentText());
  if (CLIENT_ID && j.aud !== CLIENT_ID && j.azp !== CLIENT_ID) return '';     // 現場フォトのログインだけを受け付ける
  if (!j.email || String(j.email_verified) !== 'true') return '';
  const email = String(j.email).toLowerCase();
  cache.put(ck, email, Math.max(60, Math.min(3000, Number(j.expires_in || 600) - 60)));
  return email;
}
function nameOf(email) { const u = pget('u:' + email, null); return (u && u.name) || email.split('@')[0]; }
function friendsOf(email) { return pget('f:' + email, []); }
function friendList(email) { return friendsOf(email).map(function (e) { return { email: e, name: nameOf(e) }; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'ja'); }); }

function hello(me, q) {
  const name = clean(q.name);
  if (name) locked(function () { const u = pget('u:' + me, {}); if (u.name !== name) { u.name = name; pset('u:' + me, u); } });
  return { ok: true, me: me, name: nameOf(me), friends: friendList(me) };
}

// 友だち追加の合図：8文字の記号。QR コードと招待リンクの両方に使う
function invite(me) {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = ''; for (let i = 0; i < 8; i++) code += abc.charAt(Math.floor(Math.random() * abc.length));
  pset('i:' + code, { email: me, exp: Date.now() + INVITE_DAYS * 86400000 });
  // 古い合図を片付ける
  const all = props().getProperties();
  Object.keys(all).forEach(function (k) { if (k.indexOf('i:') === 0) { try { if (JSON.parse(all[k]).exp < Date.now()) props().deleteProperty(k); } catch (e) {} } });
  return { ok: true, code: code, days: INVITE_DAYS };
}
function join(me, q) {
  const code = clean(q.code, 20).toUpperCase(), inv = pget('i:' + code, null);
  if (!inv || inv.exp < Date.now()) return { ok: false, err: 'code' };
  if (inv.email === me) return { ok: false, err: 'self' };
  locked(function () {
    const a = friendsOf(me), b = friendsOf(inv.email);
    if (a.indexOf(inv.email) < 0) { a.push(inv.email); pset('f:' + me, a); }
    if (b.indexOf(me) < 0) { b.push(me); pset('f:' + inv.email, b); }
  });
  return { ok: true, friend: { email: inv.email, name: nameOf(inv.email) }, friends: friendList(me) };
}
function unfriend(me, q) {
  const who = clean(q.email, 100).toLowerCase();
  locked(function () {
    pset('f:' + me, friendsOf(me).filter(function (e) { return e !== who; }));
    pset('f:' + who, friendsOf(who).filter(function (e) { return e !== me; }));
  });
  return { ok: true, friends: friendList(me) };
}

// 写真1枚 ＝ 写真のファイル（.jpg）＋ 情報のファイル（.json）
function put(me, q) {
  const it = q.item, to = clean(q.to, 100).toLowerCase(), dev = String(q.dev || '');
  if (!it || !it.id || !it.photo) return { ok: false, err: 'item' };
  if (to !== me && friendsOf(me).indexOf(to) < 0) return { ok: false, err: 'notfriend' };
  const f = folder();
  const photo = f.createFile(Utilities.newBlob(Utilities.base64Decode(it.photo), 'image/jpeg', it.id + '.jpg'));
  const meta = {
    id: String(it.id), site: String(it.site || ''), employee: String(it.employee || ''), shot: String(it.shot || ''),
    created: String(it.created || ''), comment: String(it.comment || '').slice(0, 2000), note: String(it.note || '').slice(0, 2000),
    from: nameOf(me), fromEmail: me, fromDev: dev, to: to, put: new Date().toISOString(), photoId: photo.getId(), took: []
  };
  f.createFile(Utilities.newBlob(JSON.stringify(meta), 'application/json', it.id + '_' + Date.now() + '.json'));
  return { ok: true };
}

function list(me, q) {
  const dev = String(q.dev || '');
  if (!dev) return { ok: false, err: 'dev' };
  const old = Date.now() - KEEP_DAYS * 86400000, items = [];
  const files = folder().getFilesByType('application/json');
  while (files.hasNext()) {
    const jf = files.next();
    let m;
    try { m = JSON.parse(jf.getBlob().getDataAsString('UTF-8')); } catch (e) { continue; }
    if (new Date(m.put).getTime() < old) { trash(jf, m); continue; } // 古いものは片付ける
    // 自分あてで、この端末が送ったものでなく、この端末がまだ受け取っていないもの（携帯と iPad は別々に受け取れる）
    if (m.to !== me || m.fromDev === dev || (m.took || []).indexOf(dev) >= 0) continue;
    m.metaId = jf.getId();
    items.push(m);
  }
  items.sort(function (a, b) { return (a.site + a.shot).localeCompare(b.site + b.shot); });
  return { ok: true, items: items.slice(0, 200) };
}

function metaFor(me, metaId) {
  const jf = DriveApp.getFileById(String(metaId));
  if (!inFolder(jf)) return null;
  const m = JSON.parse(jf.getBlob().getDataAsString('UTF-8'));
  return m.to === me ? { jf: jf, m: m } : null;   // 自分あての写真だけ
}
function get(me, q) {
  const x = metaFor(me, q.metaId);
  if (!x) return { ok: false, err: 'notfound' };
  return { ok: true, photo: Utilities.base64Encode(DriveApp.getFileById(x.m.photoId).getBlob().getBytes()) };
}
function done(me, q) {
  const dev = String(q.dev || '');
  return locked(function () {
    const x = metaFor(me, q.metaId);
    if (!x) return { ok: true };
    if ((x.m.took || []).indexOf(dev) < 0) { x.m.took = (x.m.took || []).concat([dev]); x.jf.setContent(JSON.stringify(x.m)); }
    return { ok: true };
  });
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
