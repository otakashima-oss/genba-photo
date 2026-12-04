/* 現場クン：画面の動き（版34）
   撮る：
   1. 現場名を入れる（前に使った現場名はボタンで選べる）
   2. 写真を撮る（アルバムからは複数枚選べる）→ 一覧に足す。長い辺 1600px の JPEG に縮める。撮影日時は写真の情報（EXIF）から読む
   3. 現場のコメント（現場ごとに1つ）と、写真ごとのコメント（キーボードのマイクで話せる）
   4. 「アプリに保存」：携帯の中（IndexedDB）に保存する。ここでは送らない
   過去の写真：
   5. 現場名・コメント・日付で探す。現場ごとに並べ、押すと大きく表示（コメントも直せる）
   6. 送る写真を選んで「ドライブへ送る」：本人の Google ドライブの「現場クン（アプリ）」フォルダに保存（Drive API、drive.file）
      現場名・撮影者・撮影日時・コメントは、ファイルの説明（description）に JSON で入れる
   7. 送ったあと「携帯から消しますか？」と聞く。消さない写真は「✓ 送信済」と表示して残す
   事務所の画面（office.html）が、ドライブから指定のフォルダに取り込み、報告書を作る。
   設定（config.js）：window.GOOGLE_CLIENT_ID */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var MAX_SEC = 90, MAX_PX = 1600, QUALITY = 0.82, THUMB_PX = 480;
  var DRIVE = 'https://www.googleapis.com/auth/drive.file'; // このアプリが作ったファイルだけを扱える許可
  var SCOPE = DRIVE + ' email';
  var FOLDER = '現場クン（アプリ）';
  var store = {
    get: function (k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  // Google Cloud のプロジェクト（クライアント ID）が変わったら、ドライブとの対応を白紙に戻す（版36）。
  // 新しいプロジェクトからは前のプロジェクトで作ったファイルが見えないので、そのままだと「ドライブで消された」と取り違えて携帯の写真を消してしまう。
  // 携帯の写真・コメント・現場のコメントは消さず、次の同期で新しいドライブに入れ直す。友だち（郵便受け・鍵）は作り直しになる
  (function () {
    var cid = window.GOOGLE_CLIENT_ID || '', OLD = '363839598685-k1f388ic9e3m2e4u53vtr3edsdpmmrmt.apps.googleusercontent.com';
    var prev = store.get('client_id') || (store.get('drive_folder') || store.get('drive_ok') || store.get('mb_me') ? OLD : '');
    if (!cid) return;
    store.set('client_id', cid);
    if (!prev || prev === cid) return;
    ['drive_token', 'drive_folder', 'drive_ok', 'info_seen', 'del_queue', 'site_del', 'mb_me', 'mb_taken', 'mb_dirty', 'synced_at'].forEach(store.del);
    var n = {}; try { n = JSON.parse(store.get('site_notes') || '{}'); } catch (e) {}
    store.set('note_dirty', JSON.stringify(Object.keys(n).filter(function (s) { return n[s]; })));
    store.set('client_reset', '1');
  })();

  // ---------- お知らせ ----------
  var msgTimer = null;
  function show(text, kind) {
    var m = $('msg'); m.textContent = text; m.className = 'msg show ' + (kind || 'info');
    clearTimeout(msgTimer);
    if (kind === 'good') msgTimer = setTimeout(hideMsg, 6000);
  }
  function hideMsg() { $('msg').className = 'msg'; }
  $('msg').onclick = hideMsg;

  // ---------- 携帯の中の保存場所（IndexedDB） ----------
  // records：保存した写真の情報と小さい写真（一覧用）。photos：大きい写真（id → base64）。
  // draft：撮っている途中の写真。outbox：版11までの「まだ送れていない写真」（起動時に records へ移す）
  var dbp = null;
  function db() {
    return dbp || (dbp = new Promise(function (ok, ng) {
      var r = indexedDB.open('genba-photo', 2);
      r.onupgradeneeded = function () {
        var d = r.result, names = d.objectStoreNames;
        if (!names.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'id' });
        if (!names.contains('draft')) d.createObjectStore('draft');
        if (!names.contains('records')) d.createObjectStore('records', { keyPath: 'id' });
        if (!names.contains('photos')) d.createObjectStore('photos');
      };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { ng(r.error); };
    }));
  }
  // names：使う保存場所（1つか複数）。fn(s) の s は名前→保存場所
  function tx(names, mode, fn) {
    names = [].concat(names);
    return db().then(function (d) {
      return new Promise(function (ok, ng) {
        var t = d.transaction(names, mode), s = {}, out;
        names.forEach(function (n) { s[n] = t.objectStore(n); });
        var req = fn(names.length === 1 ? s[names[0]] : s); if (req) req.onsuccess = function () { out = req.result; };
        t.oncomplete = function () { ok(out); }; t.onerror = function () { ng(t.error); }; t.onabort = function () { ng(t.error); };
      });
    });
  }
  var idb = {
    // 撮っている途中の写真は、現場ごとに { 現場名: [写真…] } で残す（版16）。'photos' は版15までの1つだけの下書き
    getDrafts: function () { return tx('draft', 'readonly', function (s) { return s.get('bysite'); }); },
    getOldDraft: function () { return tx('draft', 'readonly', function (s) { return s.get('photos'); }); },
    setDrafts: function (v) { return tx('draft', 'readwrite', function (s) { s.delete('photo'); s.delete('photos'); s.put(v, 'bysite'); }); },
    allRecords: function () { return tx('records', 'readonly', function (s) { return s.getAll(); }).then(function (l) { return l || []; }); },
    putRecord: function (r) { return tx('records', 'readwrite', function (s) { s.put(r); }); },
    getPhoto: function (id) { return tx('photos', 'readonly', function (s) { return s.get(id); }); },
    // 写真の情報と大きい写真を、いっしょに保存する（片方だけ残らないように）
    addAll: function (list) { return tx(['records', 'photos'], 'readwrite', function (s) { list.forEach(function (x) { s.records.put(x.rec); s.photos.put(x.data, x.rec.id); }); }); },
    removeAll: function (ids) { return tx(['records', 'photos'], 'readwrite', function (s) { ids.forEach(function (id) { s.records.delete(id); s.photos.delete(id); }); }); },
    outbox: function () { return tx('outbox', 'readonly', function (s) { return s.getAll(); }).then(function (l) { return l || []; }); },
    clearOutbox: function (ids) { return tx('outbox', 'readwrite', function (s) { ids.forEach(function (id) { s.delete(id); }); }); }
  };
  // 携帯の中の写真を、消されにくくする（ブラウザが容量不足で勝手に消さないように頼む）
  function askPersist() { try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {} }

  // ---------- 保存のしかた（版45） ----------
  // drive_mode：'drive'＝Google ドライブを使う、'local'＝使わない（携帯だけ）、空＝まだ選んでいない（起動時に選んでもらう）
  // 携帯だけのあいだは、同期・友だち（郵便受け）を止め、消した写真・現場もドライブへは伝えない。
  // あとで「ドライブを使う」に戻したら（merge_next）、最初の同期で携帯とドライブの写真を両方残す：
  //   ドライブにない携帯の写真は送り直し、携帯にないドライブの写真は携帯に入れる
  function localMode() { return store.get('drive_mode') === 'local'; }

  // ---------- 撮影者 ----------
  function showWho() { $('who').textContent = store.get('employee') || '（未登録）'; }
  function openSettings() {
    $('employee').value = store.get('employee');
    $('relay-url').value = store.get('relay_url'); $('relay-key').value = store.get('relay_key'); relayState();
    $('settings-close').hidden = !store.get('employee');
    $('install').hidden = true;
    $('settings').hidden = false;
  }
  $('settings-close').onclick = function () { $('settings').hidden = true; };
  $('open-settings').onclick = openSettings;
  $('save-settings').onclick = function () {
    var name = $('employee').value.trim();
    if (!name) { show('撮影者（社員名）を入れてください。', 'err'); return; }
    store.set('employee', name); showWho(); $('settings').hidden = true;
    var ru = $('relay-url').value.trim(), rk = $('relay-key').value.trim();
    if (ru !== store.get('relay_url') || rk !== store.get('relay_key')) { store.set('relay_url', ru); store.set('relay_key', rk); }
    setTimeout(function () { relayPull(true); }, 300);
    show(name + ' さんで登録しました。', 'good');
    if (!store.get('drive_mode')) { openMode(true); return; } // 続けて保存のしかたを選ぶ（版45）
    if (ios || android) showInstall();
  };
  showWho();

  // ---------- ⚙ アプリの設定：保存のしかた（版45） ----------
  var modeFirst = false;
  function openMode(first) {
    modeFirst = !!first;
    var m = store.get('drive_mode');
    Array.prototype.forEach.call(document.querySelectorAll('input[name="dmode"]'), function (x) { x.checked = x.value === m; });
    $('mode-first').hidden = !first; $('mode-close').hidden = !!first;
    $('settings').hidden = true; $('install').hidden = true; $('mode').hidden = false;
  }
  function applyMode() {
    var l = localMode();
    $('mode-bar').hidden = !l;
    $('open-friends').hidden = l;
    var fb = document.querySelector('.filters button[data-f="unsent"]'); if (fb) fb.hidden = l;
    if (l && filter === 'unsent') { filter = 'all'; Array.prototype.forEach.call(document.querySelectorAll('.filters button'), function (x) { x.className = x.dataset.f === 'all' ? 'on' : ''; }); }
    syncShow(hasToken() ? 'ok' : 'login');
    if (recs) { updateBadge(); if (!$('v-past').hidden) renderPast(); }
  }
  $('open-mode').onclick = function () { openMode(false); };
  $('mode-close').onclick = function () { $('mode').hidden = true; };
  $('mode-save').onclick = function () {
    var c = document.querySelector('input[name="dmode"]:checked');
    if (!c) { show('「ドライブを使う」か「ドライブを使わない」を選んでください。', 'err'); return; }
    var was = store.get('drive_mode'), v = c.value;
    if (v === 'local' && was !== 'local' && !confirm('ドライブを使わない（携帯だけ）にします。\n\n写真はこの携帯の中だけになります。携帯をなくす・壊す・機種を変える・ホーム画面の現場クンを消すと、写真も消えます。パソコン版では見られません。\n\nよろしいですか？')) return;
    store.set('drive_mode', v);
    if (was === 'local' && v === 'drive') store.set('merge_next', '1');
    if (v === 'local') { askPersist(); clearTimeout(syncTimer); }
    $('mode').hidden = true; applyMode();
    if (v === 'local') show(was === 'local' ? '携帯だけのモードです。' : '「ドライブを使わない（携帯だけ）」にしました。写真はドライブに送りません。', 'good');
    else if (was === 'local') { show('「ドライブを使う」にしました。上の「☁ 押して同期」を押すと、携帯とドライブの写真を両方残して1つにします。', 'good'); scheduleSync(800); }
    else { show('「ドライブを使う」にしました。', 'good'); scheduleSync(800); }
    if (modeFirst) { modeFirst = false; if (ios || android) setTimeout(showInstall, 1500); }
  };

  // ---------- 画面の切り替え（撮る／過去の写真） ----------
  function showView(v) {
    $('v-shoot').hidden = v !== 'shoot'; $('v-past').hidden = v !== 'past';
    $('tab-shoot').className = v === 'shoot' ? 'on' : ''; $('tab-past').className = v === 'past' ? 'on' : '';
    if (v === 'past') renderPast(); else showShoot();
  }
  $('tab-shoot').onclick = function () { showView('shoot'); };
  $('tab-past').onclick = function () {
    // 版25：今撮っている現場から来たときは、その現場の写真をすぐ見せる（探す言葉・絞り込みも外す）
    if (curSite && !$('v-shoot').hidden && !$('shoot-site').hidden) {
      openSite = curSite; filter = 'all'; $('q').value = '';
      Array.prototype.forEach.call(document.querySelectorAll('.filters button'), function (x) { x.className = x.dataset.f === 'all' ? 'on' : ''; });
    }
    showView('past'); $('past-list').scrollTop = 0;
  };

  // ---------- 現場（版16：最初の画面は現場リスト。現場を選ぶと、その現場の撮影になる） ----------
  function sites() { try { return JSON.parse(store.get('sites') || '[]'); } catch (e) { return []; } }
  function rememberSite(s) { store.set('sites', JSON.stringify([s].concat(sites().filter(function (x) { return x !== s; })).slice(0, 50))); }

  // ---------- 現場のコメント（現場ごとに1つ） ----------
  function notes() { try { return JSON.parse(store.get('site_notes') || '{}'); } catch (e) { return {}; } }
  function noteOf(site) { return notes()[site] || ''; }
  function setNote(site, v) {
    if (!site) return;
    var n = notes(); v = String(v || '').slice(0, 2000);
    if (v.trim()) n[site] = v; else delete n[site];
    store.set('site_notes', JSON.stringify(n));
    var at = jget('note_at', {}); at[site] = Date.now(); store.set('note_at', JSON.stringify(at));
    markNote(site);
  }
  // 現場ごと消す（版29）：現場リストの名前と現場のコメントも消し、撮るときのリストに出さない
  function forgetSites(list, local) {
    if (!list.length) return;
    if (!local && !localMode()) { var sq = jget('site_del', []); list.forEach(function (s) { if (sq.indexOf(s) < 0) sq.push(s); }); store.set('site_del', JSON.stringify(sq)); }
    store.set('note_dirty', JSON.stringify(noteDirty().filter(function (s) { return list.indexOf(s) < 0; })));
    store.set('sites', JSON.stringify(sites().filter(function (x) { return list.indexOf(x) < 0; })));
    var n = notes(); list.forEach(function (s) { delete n[s]; }); store.set('site_notes', JSON.stringify(n));
    if (list.indexOf(curSite) >= 0) { curSite = ''; try { sessionStorage.removeItem('cur_site'); } catch (e) {} }
    if (list.indexOf(openSite) >= 0) openSite = '';
  }

  // 現場名を変える（版37）
  // 携帯の中の「現場リスト・現場のコメント・開いている現場」を from → to にする（写真は別に直す）。
  // to がもうあれば1つにまとめる（現場のコメントは両方を残す）。push：ドライブへ送る印を付けるか
  function moveSiteLocal(from, to, at, push) {
    var l = sites(), out = [];
    l.forEach(function (x) { var y = x === from ? to : x; if (out.indexOf(y) < 0) out.push(y); });
    store.set('sites', JSON.stringify(out));
    var n = notes(), na = jget('note_at', {});
    if (n[from]) {
      if (!n[to]) n[to] = n[from]; else if (n[to].indexOf(n[from]) < 0) n[to] = n[to] + '\n' + n[from];
      delete n[from]; store.set('site_notes', JSON.stringify(n));
      na[to] = Math.max(Number(na[to]) || 0, at); delete na[from]; store.set('note_at', JSON.stringify(na));
      if (push) markNote(to);
    }
    store.set('note_dirty', JSON.stringify(noteDirty().map(function (s) { return s === from ? to : s; }).filter(function (s, i, a) { return a.indexOf(s) === i; })));
    if (curSite === from) { curSite = to; try { sessionStorage.setItem('cur_site', to); } catch (e) {} }
    if (openSite === from) openSite = to;
  }
  function renameSite(from) {
    var to = prompt('「' + from + '」の新しい現場名を入れてください。\n（この現場の写真・現場のコメント・ドライブの現場のフォルダも、新しい名前になります）', from);
    if (to == null) return;
    to = to.trim().replace(/\s+/g, ' ');
    if (!to) { show('現場名が空です。名前は変えていません。', 'err'); return; }
    if (to === from) return;
    var exists = allSiteNames().indexOf(to) >= 0;
    if (exists && !confirm('「' + to + '」という現場は、もうあります。\n「' + from + '」の写真を「' + to + '」に入れて、1つの現場にまとめますか？\n（現場のコメントは両方を残します）')) return;
    var at = Date.now(), mine = recs.filter(function (r) { return r.site === from; });
    seq(mine, function (r) { r.site = to; r.siteAt = at; if (r.fileId) r.dirty = 1; return idb.putRecord(r); }).then(function () {
      moveSiteLocal(from, to, at, true);
      // ドライブの現場のフォルダ・ほかの端末で入れた写真は、次の同期で直す
      // 携帯だけのあいだは送らない（ドライブの写真は前の名前のまま残す。版45）
      if (!localMode()) { var q = jget('site_ren', []); q.push({ from: from, to: to, at: at }); store.set('site_ren', JSON.stringify(q)); }
      return loadRecords();
    }).then(function () {
      if (!$('v-past').hidden) renderPast();
      if (curSite) { $('s-name').textContent = curSite; $('site-note').value = noteOf(curSite); }
      show('現場名を「' + to + '」に変えました' + (exists ? '（「' + to + '」にまとめました）' : '') + '。' + (localMode() ? '' : 'ドライブも自動で直します。'), 'good');
      scheduleSync(1000);
    }, function () { show('現場名を変えられませんでした。もう一度お試しください。', 'err'); loadRecords(); });
  }

  var curSite = ''; // いま撮っている現場（空なら現場リスト）。カメラから戻って画面が読み直されたときだけ続きにする
  try { curSite = sessionStorage.getItem('cur_site') || ''; } catch (e) {}
  // 現場リストの順：最近使った現場 → 保存した写真がある現場。撮影途中の現場はいちばん上
  function allSiteNames() {
    var l = sites().slice(), rs = (recs || []).slice().sort(function (a, b) { return String(b.created || b.shot).localeCompare(String(a.created || a.shot)); });
    rs.forEach(function (r) { if (l.indexOf(r.site) < 0) l.push(r.site); });
    return l;
  }
  function renderSiteList() {
    var box = $('shoot-site-list'); box.innerHTML = '';
    var l = allSiteNames();
    if (!l.length) box.appendChild(el('div', 'empty', 'まだ現場がありません。上に現場名を入れて「＋ 新しい現場」を押してください。'));
    l.forEach(function (site) {
      var mine = (recs || []).filter(function (r) { return r.site === site; });
      var row = el('button', 'srow'); row.type = 'button';
      var last = mine.slice().sort(function (a, b) { return b.shot.localeCompare(a.shot); })[0];
      var t = last ? last.thumb : '';
      if (t) { var img = el('img', 'sthumb'); img.alt = ''; img.src = 'data:image/jpeg;base64,' + t; row.appendChild(img); } else row.appendChild(el('span', 'sicon', '📷'));
      var body = el('div', 'sbody');
      body.appendChild(el('b', '', site));
      body.appendChild(mine.length ? siteInfo(mine) : el('span', 'sinfo', '保存した写真はまだありません'));
      if (noteOf(site)) body.appendChild(el('div', 'snote', noteOf(site)));
      row.appendChild(body);
      row.appendChild(el('span', 'arrow', '›'));
      row.onclick = function () { openShootSite(site); };
      box.appendChild(row);
    });
  }
  function openShootSite(site) {
    curSite = site; try { sessionStorage.setItem('cur_site', site); } catch (e) {}
    rememberSite(site);
    $('s-name').textContent = site;
    $('site-note').value = noteOf(site);
    showShoot(); render();
    var l = $('list'); l.scrollTop = l.scrollHeight;
  }
  function showShoot() {
    var on = !!curSite;
    $('shoot-sites').hidden = on; $('shoot-site').hidden = !on;
    if (!on) return renderSiteList();
    var n = (recs || []).filter(function (r) { return r.site === curSite; }).length;
    $('s-see').textContent = n ? '送る・報告書（' + n + '枚）' : '写真はまだありません';
    $('s-see').disabled = !n;
  }
  $('s-back').onclick = function () {
    curSite = ''; try { sessionStorage.removeItem('cur_site'); } catch (e) {}
    showShoot(); $('shoot-site-list').scrollTop = 0;
  };
  $('s-see').onclick = function () { openSite = curSite; showView('past'); $('past-list').scrollTop = 0; };
  $('site-note').addEventListener('input', function () { if (curSite) setNote(curSite, $('site-note').value); });
  function startNew() {
    var s = $('new-site').value.trim().replace(/\s+/g, ' ');
    if (!s) { show('新しい現場名を入れてください。', 'err'); $('new-site').focus(); return; }
    $('new-site').value = ''; $('new-site').blur(); hideMsg();
    openShootSite(s);
  }
  $('new-site-go').onclick = startNew;
  $('new-site').addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); startNew(); } });

  // ---------- 撮った写真の一覧（何枚でも。1枚ごとにコメント） ----------
  function pad(n) { return ('0' + n).slice(-2); }
  function fmt(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function now() { return fmt(new Date()); }
  function newKey() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function shortDate(s) { var m = /^\d{4}-(\d{2})-(\d{2}) (\d{2}:\d{2})/.exec(s || ''); return m ? Number(m[1]) + '/' + Number(m[2]) + ' ' + m[3] : (s || ''); }

  // EXIF の撮影日時（DateTimeOriginal）を読む。なければ null
  function exifDate(buf) {
    try {
      var v = new DataView(buf);
      if (v.getUint16(0) !== 0xFFD8) return null;
      var p = 2;
      while (p + 4 < v.byteLength) {
        var mk = v.getUint16(p), len = v.getUint16(p + 2);
        if (mk === 0xFFE1 && v.getUint32(p + 4) === 0x45786966) { // "Exif"
          var t = p + 10, le = v.getUint16(t) === 0x4949;
          var u16 = function (o) { return v.getUint16(t + o, le); }, u32 = function (o) { return v.getUint32(t + o, le); };
          var find = function (ifd, tag) {
            var n = u16(ifd);
            for (var i = 0; i < n; i++) { var e = ifd + 2 + i * 12; if (u16(e) === tag) return e; }
            return -1;
          };
          var ifd0 = u32(4), ex = find(ifd0, 0x8769);
          var e = ex >= 0 ? find(u32(ex + 8), 0x9003) : -1;
          if (e < 0) e = find(ifd0, 0x0132); // DateTime
          if (e < 0) return null;
          var off = u32(e + 8), s = '';
          for (var k = 0; k < 19; k++) s += String.fromCharCode(v.getUint8(t + off + k));
          var m = s.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/);
          return m && m[1] !== '0000' ? m[1] + '-' + m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5] : null;
        }
        if ((mk & 0xFF00) !== 0xFF00) return null;
        p += 2 + len;
      }
    } catch (e) {}
    return null;
  }
  function loadImage(src) {
    return new Promise(function (ok, ng) {
      var url = typeof src === 'string' ? src : URL.createObjectURL(src), img = new Image();
      var done = function () { if (typeof src !== 'string') setTimeout(function () { URL.revokeObjectURL(url); }, 1000); };
      img.onload = function () { ok(img); done(); };
      img.onerror = function () { done(); ng(new Error('写真を読み込めませんでした。')); };
      img.src = url;
    });
  }
  function shrink(img, px, q) {
    var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, px / Math.max(w, h));
    var c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); // 携帯のブラウザは写真の向きを直して描く
    return c.toDataURL('image/jpeg', q).split(',')[1];
  }
  // 大きい写真（base64）から一覧用の小さい写真を作る（版11までの下書き・送れていない写真用）
  function thumbOf(b64) { return loadImage('data:image/jpeg;base64,' + b64).then(function (img) { return shrink(img, THUMB_PX, 0.7); }, function () { return ''; }); }
  // ---------- 撮ったらすぐ携帯に保存（版17：「アプリに保存」ボタンはなし） ----------
  // 保存した写真：{ id, site, employee, shot, created, comment, thumb, size, sentAt }（大きい写真は photos に別に入れる）
  var recs = [];
  function loadRecords() { return idb.allRecords().then(function (l) { recs = l; updateBadge(); if (!$('v-shoot').hidden) showShoot(); }); }
  // 1枚を縮めて、その現場の写真としてすぐ保存する
  function addFile(file, fromCamera, site) {
    var shotP = file.arrayBuffer ? file.arrayBuffer().then(exifDate, function () { return null; }) : Promise.resolve(null);
    return Promise.all([loadImage(file), shotP]).then(function (r) {
      var img = r[0];
      var shot = r[1] || (fromCamera ? now() : (file.lastModified ? fmt(new Date(file.lastModified)) : now()));
      var data = shrink(img, MAX_PX, QUALITY);
      var rec = { id: newKey(), site: site, employee: store.get('employee'), shot: shot, created: now(), comment: '', thumb: shrink(img, THUMB_PX, 0.7), size: Math.round(data.length * 0.75), sentAt: '' };
      return idb.addAll([{ data: data, rec: rec }]).then(function () { scheduleSync(); });
    });
  }
  function addFiles(files, fromCamera) {
    files = Array.prototype.slice.call(files || []);
    if (!files.length || !curSite) return;
    if (!store.get('employee')) { openSettings(); show('先に撮影者（社員名）を登録してください。', 'err'); return; }
    var site = curSite, ok = 0; // 選んだときの現場に保存する（途中で現場を変えても混ざらない）
    rememberSite(site);
    show(files.length > 1 ? files.length + '枚の写真を保存しています…' : '写真を保存しています…', 'info');
    files.reduce(function (p, f) { return p.then(function () { return addFile(f, fromCamera, site).then(function () { ok++; }, function () {}); }); }, Promise.resolve())
      .then(function () {
        askPersist();
        return loadRecords();
      }).then(function () {
        if (curSite === site) { render(); var l = $('list'); l.scrollTop = l.scrollHeight; }
        if (ok === files.length) show('「' + site + '」に ' + ok + '枚 保存しました。コメントはいつでも書けます。', 'good');
        else show(ok + '枚だけ保存できました。携帯の空き容量を確かめてください。', 'err');
      });
  }

  // この現場の写真（古い順。新しい写真がいちばん下＝撮るボタンの近く）。コメントは書くとすぐ保存
  var cTimers = {};
  function saveComment(r, v) {
    v = String(v || '').slice(0, 2000);
    if (v === (r.comment || '')) return Promise.resolve();
    r.comment = v; r.commentAt = Date.now(); if (r.fileId) r.dirty = 1; scheduleSync(5000); return idb.putRecord(r).catch(function () { show('コメントを保存できませんでした。', 'err'); });
  }
  function render() {
    var list = $('list');
    Array.prototype.slice.call(list.querySelectorAll('.card')).forEach(function (c) { c.remove(); });
    var mine = (recs || []).filter(function (r) { return r.site === curSite; }).sort(function (a, b) { return (a.shot + a.id).localeCompare(b.shot + b.id); });
    $('empty').hidden = mine.length > 0;
    mine.forEach(function (r, i) {
      var card = document.createElement('div'); card.className = 'card'; card.dataset.key = r.id;
      card.innerHTML = '<div class="left"><img alt=""><button class="del" type="button" aria-label="この写真を消す">🗑 消す</button></div><div class="body"><div class="meta"><b>' + (i + 1) + '枚目</b>　撮影日時：' + r.shot + '<span class="csent"></span></div>' +
        '<div class="cm"><textarea placeholder="コメント"></textarea></div></div>';
      card.querySelector('img').src = 'data:image/jpeg;base64,' + r.thumb;
      if (r.sentAt && !localMode()) card.querySelector('.csent').textContent = '　☁ 同期済';
      var ta = card.querySelector('textarea'); ta.value = r.comment || '';
      ta.addEventListener('input', function () { clearTimeout(cTimers[r.id]); cTimers[r.id] = setTimeout(function () { saveComment(r, ta.value); }, 500); });
      ['change', 'compositionend', 'blur'].forEach(function (ev) { ta.addEventListener(ev, function () { clearTimeout(cTimers[r.id]); saveComment(r, ta.value); }); });
      // 🎤 話す（版25）：聞き取った文字をコメント欄に入れて、すぐ保存
      card.querySelector('.del').onclick = function () {
        if (!confirm((i + 1) + '枚目の写真を消しますか？' + (r.sentAt ? '\n携帯とドライブの両方から消えます（ドライブのゴミ箱に30日残ります）。' : '\nまだドライブに入っていないので、元に戻せません。'))) return;
        queueDel([r]); idb.removeAll([r.id]).then(loadRecords).then(render);
      };
      list.appendChild(card);
    });
  }
  $('camera').onchange = function () { addFiles(this.files, true); this.value = ''; };
  $('album').onchange = function () { addFiles(this.files, false); this.value = ''; };

  // 版16までの「撮っている途中の写真」（保存ボタンを押す前のもの）は、起動時にそのまま保存する
  function migrateDrafts() {
    return Promise.all([idb.getDrafts().catch(function () { return null; }), idb.getOldDraft().catch(function () { return null; })]).then(function (r) {
      var d = r[0] && typeof r[0] === 'object' ? r[0] : {}, items = [];
      if (Array.isArray(r[1]) && r[1].length) { var s0 = (store.get('site') || '').trim() || '現場名なし'; d[s0] = (d[s0] || []).concat(r[1]); }
      Object.keys(d).forEach(function (site) {
        (Array.isArray(d[site]) ? d[site] : []).forEach(function (p) {
          if (!p || !p.data) return;
          items.push({ data: p.data, rec: { id: p.key || newKey(), site: site, employee: store.get('employee'), shot: p.shot || now(), created: now(), comment: (p.comment || '').trim().slice(0, 2000), thumb: p.thumb || '', size: Math.round(p.data.length * 0.75), sentAt: '' } });
        });
      });
      if (!items.length) return;
      return Promise.all(items.map(function (x) { return x.rec.thumb ? x.rec.thumb : thumbOf(x.data); })).then(function (th) {
        items.forEach(function (x, i) { x.rec.thumb = th[i]; });
        return idb.addAll(items);
      }).then(function () { return idb.setDrafts({}); });
    }).catch(function () {});
  }

  // 版11までの「まだ送れていない写真」を、保存した写真（まだ送っていない）に移す
  function migrateOutbox() {
    return idb.outbox().then(function (l) {
      if (!l.length) return;
      return Promise.all(l.map(function (r) { return thumbOf(r.photo); })).then(function (thumbs) {
        var items = l.map(function (r, i) { return { data: r.photo, rec: { id: r.id, site: r.site, employee: r.employee, shot: r.shot, created: r.created, comment: r.comment || '', thumb: thumbs[i], size: Math.round(r.photo.length * 0.75), sentAt: '' } }; });
        return idb.addAll(items).then(function () { return idb.clearOutbox(l.map(function (r) { return r.id; })); });
      });
    }).catch(function () {});
  }

  // ---------- 過去の写真：探す・並べる ----------
  var filter = 'all', sel = {}, shown = []; // shown：いま画面に並んでいる順（大きく見るときの前後に使う）
  function updateBadge() {
    var n = localMode() ? 0 : recs.filter(function (r) { return !r.sentAt; }).length, b = $('unsent-badge');
    b.hidden = !n; b.textContent = '未同期 ' + n; if ($('sync') && !syncing && $('sync').className.indexOf('ok') >= 0) syncShow('ok');
  }
  function norm(s) { return String(s || '').normalize ? String(s || '').normalize('NFKC').toLowerCase() : String(s || '').toLowerCase(); }
  // 探す言葉をそろえる：「11/27」「11月27日」「2026/11/7」→「11-27」「2026-11-07」。「11月」→「11-」
  function normTok(t) {
    t = norm(t);
    var d = t.replace(/年/g, '-').replace(/月/g, '-').replace(/日/g, '').replace(/\//g, '-');
    if (/^\d[\d-]*$/.test(d) && d.indexOf('-') >= 0) {
      var tail = /-$/.test(d);
      d = d.split('-').filter(Boolean).map(function (x) { return x.length === 1 ? '0' + x : x; }).join('-');
      return d + (tail ? '-' : '');
    }
    return t;
  }
  // 写真が探す言葉に合うか。現場名に、全部の言葉が入っていれば合う（版19から現場名だけ）
  function matches(r, toks, nt) {
    if (filter === 'unsent' && r.sentAt) return false;
    if (!toks.length) return true;
    var hay = norm(r.site); // 現場名だけで探す（版19。コメントや日付では探さない）
    return toks.every(function (t) { return hay.indexOf(t) >= 0; });
  }
  function sizeText(n) { var mb = n / 1048576; return mb < 1 ? Math.max(1, Math.round(n / 1024)) + 'KB' : (mb < 10 ? mb.toFixed(1) : Math.round(mb)) + 'MB'; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function dayLabel(d) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? Number(m[2]) + '/' + Number(m[3]) : (d || ''); }
  // 現場の情報：枚数・撮った日の範囲・送った枚数
  function siteInfo(all) {
    var sent = all.filter(function (r) { return r.sentAt; }).length;
    var days = all.map(function (r) { return r.shot.slice(0, 10); }).sort();
    var range = days[0] === days[days.length - 1] ? dayLabel(days[0]) : dayLabel(days[0]) + '〜' + dayLabel(days[days.length - 1]);
    var s = el('span', 'sinfo', all.length + '枚・' + range + '　');
    if (localMode()) return s;
    if (sent) s.appendChild(el('span', 'gsent', sent === all.length ? '☁ 全部同期済' : '☁ 同期済 ' + sent + '枚・'));
    if (sent < all.length) s.appendChild(el('span', 'unsent', '未同期 ' + (all.length - sent) + '枚'));
    return s;
  }
  var openSite = ''; // 開いている現場（空なら現場の一覧）
  function renderPast() {
    var toks = $('q').value.trim().split(/[\s　]+/).filter(Boolean).map(normTok), nt = notes();
    var narrowed = toks.length > 0 || filter !== 'all';
    // 現場ごとにまとめる（全部の写真と、探す言葉・絞り込みに合う写真）。新しく撮った現場が上、写真も新しいものが上
    var all = {}, hit = {}, order = [];
    recs.slice().sort(function (a, b) { return (b.shot + b.id).localeCompare(a.shot + a.id); }).forEach(function (r) {
      if (!all[r.site]) { all[r.site] = []; hit[r.site] = []; order.push(r.site); }
      all[r.site].push(r);
      if (matches(r, toks, nt)) hit[r.site].push(r);
    });
    // 現場の並びは、アプリに保存した時刻（created）の新しい順（版25。iPad のカメラの撮影日時がずれていても、今撮った現場が上）
    var last = {}; order.forEach(function (s) { last[s] = all[s].reduce(function (m, r) { var c = r.created || r.shot || ''; return c > m ? c : m; }, ''); });
    order.sort(function (a, b) { return last[b].localeCompare(last[a]); });
    var sitesHit = order.filter(function (s) { return hit[s].length; });
    if (openSite && !(hit[openSite] && hit[openSite].length)) openSite = '';
    var box = $('past-list'); box.innerHTML = ''; shown = [];
    $('site-head').hidden = !openSite;
    // 現場を開いているときは、探す欄と受け取るボタンを隠して、写真を広く見せる（版21。探すのは現場名だけなので要らない）
    document.querySelector('#v-past .row').hidden = !!openSite; document.querySelector('#v-past .recvrow').hidden = !!openSite;

    if (!openSite) {
      // ---- 現場の一覧 ----
      if (!sitesHit.length) box.appendChild(el('div', 'empty', recs.length ? '見つかりませんでした。探す言葉を変えてください。' : 'まだ保存した写真はありません。「撮る」で現場を選んで写真を撮ってください。'));
      // 版23：現場の行は「○で選ぶ」＋「押すと開く」。送る・PDF・渡す・消すは下のボタン1か所で、選んだ現場の写真全部に
      sitesHit.forEach(function (site) {
        var mine = all[site], on = mine.every(function (r) { return sel[r.id]; });
        var wrap = el('div', 'sitebox' + (on ? ' sel' : ''));
        var row = el('button', 'srow'); row.type = 'button';
        var img = el('img', 'sthumb'); img.alt = ''; img.loading = 'lazy';
        var t = hit[site][0].thumb; if (t) img.src = 'data:image/jpeg;base64,' + t;
        row.appendChild(img);
        var body = el('div', 'sbody');
        body.appendChild(el('b', '', site));
        body.appendChild(siteInfo(mine));
        if (nt[site]) body.appendChild(el('div', 'snote', nt[site]));
        if (narrowed && hit[site].length < mine.length) body.appendChild(el('div', 'shit', '合う写真 ' + hit[site].length + '枚'));
        // 横の空いたところに、その現場のほかの写真を並べる（入るだけ）
        var strip = el('div', 'sstrip');
        hit[site].slice(1, 13).forEach(function (r) {
          if (!r.thumb) return;
          var s2 = el('img'); s2.alt = ''; s2.loading = 'lazy'; s2.src = 'data:image/jpeg;base64,' + r.thumb; strip.appendChild(s2);
        });
        if (strip.childNodes.length) body.appendChild(strip);
        row.appendChild(body);
        row.appendChild(el('span', 'arrow', '›'));
        row.onclick = function () { openSite = site; renderPast(); $('past-list').scrollTop = 0; };
        wrap.appendChild(row);
        var chk = el('button', 'schk', on ? '✓' : ''); chk.type = 'button'; chk.setAttribute('aria-label', 'この現場を選ぶ');
        chk.onclick = function (e) { e.stopPropagation(); mine.forEach(function (r) { if (on) delete sel[r.id]; else sel[r.id] = 1; }); renderPast(); };
        wrap.appendChild(chk);
        box.appendChild(wrap);
      });
    } else {
      // ---- 開いた現場の写真 ----
      var g = hit[openSite];
      $('sh-name').textContent = openSite;
      var info = $('sh-info'); info.innerHTML = ''; info.appendChild(siteInfo(all[openSite]));
      if (document.activeElement !== $('sh-note')) $('sh-note').value = nt[openSite] || '';
      $('sh-filter').hidden = !(narrowed && g.length < all[openSite].length);
      $('sh-filter').textContent = '探す言葉・絞り込みに合う ' + g.length + ' 枚だけを表示しています（全部で ' + all[openSite].length + ' 枚）';
      var allSel = g.every(function (r) { return sel[r.id]; });
      $('grp-all').textContent = allSel ? '全部外す' : '全部選ぶ';
      $('grp-all').onclick = function () { g.forEach(function (r) { if (allSel) delete sel[r.id]; else sel[r.id] = 1; }); renderPast(); };
      var grid = el('div', 'grid');
      g.forEach(function (r) {
        var idx = shown.length; shown.push(r);
        var th = el('div', 'th' + (sel[r.id] ? ' sel' : '') + (r.sentAt ? ' is-sent' : ''));
        var pic = el('div', 'pic'), img = el('img'); img.alt = ''; img.loading = 'lazy';
        if (r.thumb) img.src = 'data:image/jpeg;base64,' + r.thumb;
        if (wide()) watchBig(img, r.id); // iPad：大きく並べるので、見えたら元の写真に入れかえる（ぼやけないように）
        pic.appendChild(img);
        if (r.sentAt && !localMode()) pic.appendChild(el('div', 'sent', '☁ 同期済'));
        var chk = el('button', 'chk', sel[r.id] ? '✓' : ''); chk.type = 'button'; chk.setAttribute('aria-label', 'この写真を選ぶ');
        chk.onclick = function (e) { e.stopPropagation(); if (sel[r.id]) delete sel[r.id]; else sel[r.id] = 1; renderPast(); };
        pic.appendChild(chk);
        th.appendChild(pic);
        th.appendChild(el('div', 'cap', shortDate(r.shot)));
        if (r.comment) th.appendChild(el('div', 'ctext', r.comment));
        th.onclick = function () { openViewer(idx); };
        grid.appendChild(th);
      });
      var wrap = el('div', 'group'); wrap.appendChild(grid); box.appendChild(wrap);
    }
    // 使っている容量（写真の大きさの合計）
    $('usage').textContent = recs.length ? '携帯に ' + recs.length + '枚（約' + sizeText(recs.reduce(function (a, r) { return a + (r.size || 0); }, 0)) + '）' : '';
    showSelBar();
  }
  $('back').onclick = function () { openSite = ''; renderPast(); };
  $('sh-rename').onclick = function () { if (openSite) renameSite(openSite); };
  $('s-rename').onclick = function () { if (curSite) renameSite(curSite); };
  // iPad など広い画面（版21）：一覧用の小さい写真では大きく並べたときにぼやけるので、画面に見えた写真から元の写真を読む
  function wide() { return window.matchMedia && matchMedia('(min-width: 768px)').matches; }
  var bigCache = {}, bigOrder = [], bigObs = null;
  function watchBig(img, id) {
    if (bigCache[id]) { img.src = bigCache[id]; return; }
    if (!('IntersectionObserver' in window)) return;
    bigObs = bigObs || new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        var im = e.target, rid = im.dataset.rid; bigObs.unobserve(im);
        idb.getPhoto(rid).then(function (d) {
          if (!d) return;
          var u = 'data:image/jpeg;base64,' + d;
          bigCache[rid] = u; bigOrder.push(rid);
          if (bigOrder.length > 40) delete bigCache[bigOrder.shift()]; // 覚えておくのは40枚まで
          im.src = u;
        }, function () {});
      });
    }, { rootMargin: '300px' });
    img.dataset.rid = id; bigObs.observe(img);
  }
  // 現場のコメントを直す（撮る画面のコメント欄と同じもの）
  $('sh-note').addEventListener('input', function () {
    if (!openSite) return;
    setNote(openSite, $('sh-note').value);
    if (curSite === openSite) $('site-note').value = $('sh-note').value;
  });
  function selIds() { return recs.filter(function (r) { return sel[r.id]; }).map(function (r) { return r.id; }); }
  function showSelBar() {
    var n = selIds().length;
    var nSites = 0; if (n && !openSite) { var ss = {}; recs.forEach(function (r) { if (sel[r.id]) ss[r.site] = 1; }); nSites = Object.keys(ss).length; }
    $('sel-count').textContent = n ? (nSites ? nSites + '現場（' + n + '枚）を選んでいます' : n + '枚を選んでいます') : '○で現場を選んでください';
    $('sel-clear').hidden = !n; $('usage').hidden = !!n;
    $('sel-send').disabled = !n || sendingNow;
    $('sel-share').disabled = !(n || openSite) || sendingNow;
    $('sel-share').textContent = n || !openSite ? '📲 人に渡す' : '📲 全部渡す';
    document.querySelector('#v-past footer').hidden = !openSite && !n;
    $('sel-pdf').disabled = !(n || openSite) || sendingNow;
    $('sel-del').disabled = !n || sendingNow;
    if (!n && openSite && !sendingNow) {
      var un = bySite(openSite).filter(function (r) { return !r.sentAt; }).length;
      $('sel-send').disabled = false;
      $('sel-send').textContent = un ? '☁ 全部ドライブへ' : '✓ 送信済';
      $('sel-count').textContent = un ? '未同期 ' + un + '枚。○で写真を選べます' : '○で写真を選べます';
    } else if (!sendingNow) $('sel-send').textContent = n ? '☁ ' + n + '枚ドライブへ' : '☁ ドライブへ送る';
    $('usage').hidden = $('usage').hidden || !!openSite; // 現場を開いているときは、容量の表示を出さない（1行に収める）
  }
  var qTimer = null;
  $('q').addEventListener('input', function () { clearTimeout(qTimer); qTimer = setTimeout(renderPast, 200); });
  Array.prototype.forEach.call(document.querySelectorAll('.filters button'), function (b) {
    b.onclick = function () {
      filter = b.dataset.f;
      Array.prototype.forEach.call(document.querySelectorAll('.filters button'), function (x) { x.className = x === b ? 'on' : ''; });
      renderPast();
    };
  });
  $('sel-clear').onclick = function () { sel = {}; renderPast(); };

  // 携帯から消す（元に戻せない）
  function removeRecords(ids) {
    return idb.removeAll(ids).then(function () {
      ids.forEach(function (id) { delete sel[id]; });
      return loadRecords();
    }).then(renderPast);
  }
  $('sel-del').onclick = function () { deleteIds(selIds()); };
  // 現場を丸ごと削除（版41）：開いている現場の写真を全部
  $('sh-del').onclick = function () { if (openSite) deleteIds(bySite(openSite).map(function (r) { return r.id; })); };
  function deleteIds(ids) {
    if (!ids.length) return;
    var on = {}; ids.forEach(function (id) { on[id] = 1; });
    var unsent = recs.filter(function (r) { return on[r.id] && !r.sentAt; }).length;
    // 写真が全部消える現場は、現場ごと消す（版29）
    var whole = []; recs.forEach(function (r) { if (on[r.id] && whole.indexOf(r.site) < 0 && recs.every(function (x) { return x.site !== r.site || on[x.id]; })) whole.push(r.site); });
    var wmsg = whole.length ? '\n\n次の現場は写真が全部なくなるので、現場ごと消します（撮るときの現場リストにも出なくなります。現場のコメントと、ドライブの現場のフォルダ（パソコン版で作った書類も）も消えます。ドライブのゴミ箱には30日残ります）：\n・' + whole.join('\n・') : '';
    var head = (whole.length === 1 && ids.length === bySite(whole[0]).length ? '現場「' + whole[0] + '」の写真 ' : '選んだ ') + ids.length + ' 枚を';
    if (localMode()) { // 携帯だけ（版45）：ドライブには触らない
      if (!confirm(head + '、この携帯から消します。' + (whole.length ? '\n\n次の現場は写真が全部なくなるので、現場ごと消します（現場のコメントも消えます）：\n・' + whole.join('\n・') : '') + '\n\n※ 携帯だけのモードなので、消した写真はもとに戻せません（前にドライブへ入れた写真は、ドライブには残っています）。\n\n消しますか？')) return;
    } else if (!confirm(head + '、携帯とドライブの両方から消します（ドライブのゴミ箱に30日残ります）。' + wmsg + (unsent ? '\n\n※ この中に、まだドライブに入っていない写真が ' + unsent + ' 枚あります。この写真は、どこにも残りません。' : '') + '\n\n消しますか？')) return;
    queueDel(recs.filter(function (r) { return on[r.id]; }));
    forgetSites(whole);
    if (whole.indexOf(openSite) >= 0) openSite = ''; // 開いていた現場を消したら、現場の一覧に戻る
    removeRecords(ids).then(function () { show(ids.length + ' 枚を消しました。' + (whole.length ? '現場 ' + whole.length + ' か所も消しました。' : ''), 'good'); renderSiteList(); }, function () { show('消せませんでした。もう一度お試しください。', 'err'); });
  };

  // ---------- 写真を大きく見る ----------
  var vIdx = -1, vTimer = null;
  function vRec() { return shown[vIdx]; }
  function openViewer(i) { vIdx = i; $('viewer').hidden = false; showViewer(); }
  function closeViewer() { saveViewerComment(); $('viewer').hidden = true; vIdx = -1; renderPast(); }
  function showViewer() {
    var r = vRec(); if (!r) { closeViewer(); return; }
    $('v-pos').textContent = (vIdx + 1) + ' / ' + shown.length;
    $('v-prev').disabled = vIdx <= 0; $('v-next').disabled = vIdx >= shown.length - 1;
    var img = $('v-img'); img.src = r.thumb ? 'data:image/jpeg;base64,' + r.thumb : '';
    idb.getPhoto(r.id).then(function (d) { if (d && vRec() === r) img.src = 'data:image/jpeg;base64,' + d; }, function () {});
    var meta = $('v-meta'); meta.innerHTML = '';
    meta.appendChild(el('b', '', r.site)); meta.appendChild(el('br'));
    meta.appendChild(document.createTextNode('撮影日時：' + r.shot + '　撮影者：' + r.employee));
    if (r.from) meta.appendChild(el('span', 'from', r.from + ' さんから受け取り'));
    $('v-comment').value = r.comment || '';
    var s = $('v-sent');
    s.className = 'vsent ' + (r.sentAt || localMode() ? 'done' : 'not');
    s.textContent = localMode() ? '📱 携帯だけのモード（この写真はドライブに送りません）' : r.sentAt ? '☁ ドライブに入っています。直したコメントも自動でドライブに入ります' : 'まだドライブに入っていません（電波のある所で、自動で入ります）';
    $('v-select').textContent = sel[r.id] ? '✓ 選んでいます（外す）' : 'この写真を選ぶ';
  }
  function saveViewerComment() {
    clearTimeout(vTimer);
    var r = vRec(); if (!r) return;
    var v = $('v-comment').value.slice(0, 2000);
    if (v === (r.comment || '')) return;
    r.comment = v; r.commentAt = Date.now(); if (r.fileId) r.dirty = 1; scheduleSync(5000); idb.putRecord(r).catch(function () { show('コメントを保存できませんでした。', 'err'); });
  }
  $('v-comment').addEventListener('input', function () { clearTimeout(vTimer); vTimer = setTimeout(saveViewerComment, 500); });
  $('v-comment').addEventListener('blur', saveViewerComment);
  $('v-close').onclick = closeViewer;
  function move(d) { var j = vIdx + d; if (j < 0 || j >= shown.length) return; saveViewerComment(); vIdx = j; showViewer(); }
  $('v-prev').onclick = function () { move(-1); };
  $('v-next').onclick = function () { move(1); };
  // 写真を左右に指で動かすと、前後の写真へ
  var tx0 = null, ty0 = null;
  $('v-area').addEventListener('touchstart', function (e) { if (e.touches.length === 1) { tx0 = e.touches[0].clientX; ty0 = e.touches[0].clientY; } else tx0 = null; }, { passive: true });
  $('v-area').addEventListener('touchend', function (e) {
    if (tx0 == null) return;
    var dx = e.changedTouches[0].clientX - tx0, dy = e.changedTouches[0].clientY - ty0; tx0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1);
  }, { passive: true });
  $('v-select').onclick = function () { var r = vRec(); if (!r) return; if (sel[r.id]) delete sel[r.id]; else sel[r.id] = 1; showViewer(); };
  $('v-del').onclick = function () {
    var r = vRec(); if (!r) return;
    if (!confirm(localMode() ? 'この写真を、この携帯から消します（携帯だけのモードなので、もとに戻せません）。\n\n消しますか？' : 'この写真を、携帯とドライブの両方から消します（ドライブのゴミ箱に30日残ります）。' + (r.sentAt ? '' : '\n\n※ まだドライブに入っていない写真です。消すと、どこにも残りません。') + '\n\n消しますか？')) return;
    queueDel([r]); idb.removeAll([r.id]).then(function () {
      delete sel[r.id];
      recs = recs.filter(function (x) { return x.id !== r.id; }); updateBadge();
      shown.splice(vIdx, 1);
      if (!shown.length) { closeViewer(); return; }
      if (vIdx >= shown.length) vIdx = shown.length - 1;
      showViewer();
      show('消しました。', 'good');
    }, function () { show('消せませんでした。', 'err'); });
  };

  // ---------- Google ログイン（Google ドライブの許可：このアプリが作ったファイルだけ） ----------
  var token = null, tokenExp = 0, tokenClient = null;
  try { var t0 = JSON.parse(localStorage.getItem('drive_token') || 'null'); if (t0 && t0.exp > Date.now()) { token = t0.token; tokenExp = t0.exp; } } catch (e) {}
  function hasToken() { return token && tokenExp - 60000 > Date.now(); }
  function dropToken() { token = null; tokenExp = 0; store.del('drive_token'); }
  function getToken() {
    if (hasToken()) return Promise.resolve(token);
    return new Promise(function (resolve, reject) {
      if (!window.GOOGLE_CLIENT_ID) return reject(new Error('Google の設定（クライアント ID）がまだです。管理者に連絡してください。'));
      if (!window.google || !google.accounts || !google.accounts.oauth2) return reject(new Error('Google のログイン画面を読み込めませんでした。電波を確かめてください。'));
      tokenClient = tokenClient || google.accounts.oauth2.initTokenClient({ client_id: window.GOOGLE_CLIENT_ID, scope: SCOPE, callback: function () {} });
      tokenClient.callback = function (r) {
        if (r.error || !r.access_token) return reject(new Error('Google のログイン・許可ができませんでした（' + (r.error || '不明') + '）。'));
        if (google.accounts.oauth2.hasGrantedAllScopes && !google.accounts.oauth2.hasGrantedAllScopes(r, DRIVE)) return reject(new Error('「Google ドライブ」の許可にチェックを入れてください。'));
        token = r.access_token; tokenExp = Date.now() + Number(r.expires_in || 3600) * 1000;
        try { localStorage.setItem('drive_token', JSON.stringify({ token: token, exp: tokenExp })); } catch (e) {}
        rememberAccount(token);
        resolve(token);
      };
      tokenClient.error_callback = function (e) { reject(new Error(e && e.type === 'popup_closed' ? 'Google のログイン画面が閉じられました。もう一度送ってください。' : 'Google のログイン画面を開けませんでした。')); };
      var opt = { prompt: store.get('drive_ok') ? '' : 'consent' };
      if (store.get('google_email')) opt.login_hint = store.get('google_email');
      tokenClient.requestAccessToken(opt);
    });
  }
  function rememberAccount(tk) {
    if (store.get('google_email')) return;
    fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { 'Authorization': 'Bearer ' + tk } })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (u) { if (u.email) store.set('google_email', u.email); }, function () {});
  }

  // ---------- Google ドライブに保存 ----------
  // 通信できないときは e.offline
  function api(url, opt) {
    return fetch(url, opt).then(function (res) {
      if (res.ok) return res.json();
      if (res.status === 401) dropToken();
      return res.json().catch(function () { return {}; }).then(function (j) {
        var e = new Error(res.status === 401 ? 'Google の許可が切れました。もう一度送ってください。' :
          res.status === 403 && /has not been used|disabled/i.test((j.error && j.error.message) || '') ? 'Google ドライブの機能（API）が有効になっていません。管理者に連絡してください。' :
          '送れませんでした（' + res.status + (j.error && j.error.message ? '：' + j.error.message : '') + '）。');
        e.status = res.status; throw e;
      });
    }, function () { var e = new Error('電波がないため送れませんでした。'); e.offline = true; throw e; });
  }
  // 保存先のフォルダ（このアプリが作ったもの）。なければ作る
  function folderId(tk) {
    if (store.get('drive_folder')) return Promise.resolve(store.get('drive_folder'));
    var q = "mimeType='application/vnd.google-apps.folder' and name='" + FOLDER + "' and trashed=false";
    return api('https://www.googleapis.com/drive/v3/files?fields=files(id)&q=' + encodeURIComponent(q), { headers: { 'Authorization': 'Bearer ' + tk } })
      .then(function (j) {
        if (j.files && j.files.length) return j.files[0].id;
        return api('https://www.googleapis.com/drive/v3/files?fields=id', {
          method: 'POST', headers: { 'Authorization': 'Bearer ' + tk, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder', appProperties: { genbaFolder: '1' } })
        }).then(function (f) { return f.id; });
      })
      .then(function (id) { store.set('drive_folder', id); return id; });
  }
  function bytes(b64s) { var bin = atob(b64s), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function safeName(s) { return String(s || '').replace(/[\\\/:*?"<>|\s]/g, '').slice(0, 30); }
  function upload(tk, folder, r) {
    // 事務所の画面（office.js）が読む形：description に JSON、appProperties.genba = 'v1'
    var meta = {
      name: r.shot.replace(/[-:]/g, '').replace(' ', '_') + '_' + safeName(r.employee) + '_' + safeName(r.site) + '.jpg',
      parents: [folder], mimeType: 'image/jpeg',
      description: JSON.stringify({ id: r.id, site: r.site, siteAt: r.siteAt || 0, employee: r.employee, shot: r.shot, created: r.created, comment: r.comment || '', note: noteOf(r.site) }), // note：現場のコメント、siteAt：現場名を変えた時刻（版37）
      appProperties: { genba: 'v1', rid: r.id }
    };
    var bd = 'genba' + r.id;
    var body = new Blob(['--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + bd + '\r\nContent-Type: image/jpeg\r\n\r\n', bytes(r.photo), '\r\n--' + bd + '--\r\n']);
    return api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'Authorization': 'Bearer ' + tk, 'Content-Type': 'multipart/related; boundary=' + bd }, body: body
    });
  }
  function sendOne(r) {
    return getToken().then(function (tk) {
      return folderId(tk).then(function (fid) {
        return upload(tk, fid, r).catch(function (e) {
          if (e.status !== 404) throw e;
          store.del('drive_folder'); // フォルダが消されていたら作り直す
          return folderId(tk).then(function (f2) { return upload(tk, f2, r); });
        });
      }).then(function (j) { store.set('drive_ok', '1'); return j; });
    });
  }

  // ---------- 選んだ写真をドライブへ送る ----------
  // 送り先のアカウントを確認の文に添える（版28：事務所がどこで見るか分かるように）
  function dest() { var e = store.get('google_email'); return '\n\n送り先：' + (e ? e + ' ' : 'これからログインする Google アカウント') + 'のドライブ\n事務所のパソコン版も、同じアカウントでログインすると見られます。'; }
  var sendingNow = false;
  function bySite(site) { return recs.filter(function (r) { return r.site === site; }).sort(function (a, b) { return (a.shot + a.id).localeCompare(b.shot + b.id); }); }
  // 送るボタン：写真を選んでいればその写真だけ。現場を開いて何も選んでいなければ、その現場の未送信の写真を全部（版17）
  $('sel-send').onclick = function () {
    var list = recs.filter(function (r) { return sel[r.id]; }).sort(function (a, b) { return (a.shot + a.id).localeCompare(b.shot + b.id); });
    if (list.length && !openSite) {
      // 現場で選んだとき：まだ送っていない写真だけ。全部送信済みなら、送り直すか聞く
      var un = list.filter(function (r) { return !r.sentAt; });
      if (un.length) { if (!confirm('選んだ現場の、まだ送っていない写真 ' + un.length + '枚を、Google ドライブへ送りますか？' + dest())) return; return sendList(un); }
      if (!confirm('選んだ現場の写真 ' + list.length + '枚は、全部送信済みです。全部もう一度送りますか？')) return;
      return sendList(list);
    }
    if (list.length) {
      var already = list.filter(function (r) { return r.sentAt; }).length;
      if (already && !confirm('選んだ中の ' + already + ' 枚は、もう送信済みです。もう一度送りますか？\n（事務所で取り込み済みの写真は、二重には入りません）')) return;
      return sendList(list);
    }
    if (openSite) sendSite(openSite);
  };
  // 現場の写真を全部送る（まだ送っていない写真だけ。全部送信済みなら、送り直すか聞く）
  function sendSite(site) {
    var all = bySite(site), list = all.filter(function (r) { return !r.sentAt; });
    if (!all.length) return;
    if (!list.length) {
      if (!confirm('「' + site + '」の写真 ' + all.length + '枚は、全部送信済みです。全部もう一度送りますか？\n（事務所で取り込み済みの写真は、二重には入りません）')) return;
      list = all;
    } else if (!confirm('「' + site + '」のまだ送っていない写真 ' + list.length + '枚を、Google ドライブへ送りますか？' + dest())) return;
    sendList(list);
  }
  function sendList(list) {
    if (sendingNow || !list.length) return;
    if (!store.get('employee')) { openSettings(); show('先に撮影者（社員名）を登録してください。', 'err'); return; }
    if (navigator.onLine === false) { show('電波がないため送れません。電波のある所で、もう一度「ドライブへ送る」を押してください（写真は携帯に残っています）。', 'err'); return; }
    var btn = $('sel-send'), total = list.length, done = [];
    show('ドライブへ送っています…（' + total + '枚）', 'info');
    sendingNow = true; showSelBar();
    function next(i) {
      if (i >= list.length) return Promise.resolve();
      var r = list[i];
      btn.textContent = '送信中 ' + (i + 1) + '/' + total;
      $('msg').textContent = 'ドライブへ送っています…（' + (i + 1) + ' / ' + total + '枚）';
      return idb.getPhoto(r.id).then(function (data) {
        if (!data) throw new Error('「' + r.site + '」' + r.shot + ' の写真が携帯の中に見つかりませんでした。');
        return sendOne({ id: r.id, site: r.site, employee: r.employee, shot: r.shot, created: r.created, comment: r.comment, photo: data });
      }).then(function () {
        r.sentAt = now();
        return idb.putRecord(r);
      }).then(function () { done.push(r); return next(i + 1); });
    }
    next(0).then(function () { return null; }, function (e) { return e; }).then(function (err) {
      sendingNow = false;
      done.forEach(function (r) { delete sel[r.id]; });
      updateBadge(); renderPast();
      if (err) show((done.length ? done.length + '枚は送りました。' : '') + err.message + '（送れなかった写真は、携帯に残っています）', 'err');
      else hideMsg();
      if (!done.length) return;
      // 送った写真を携帯から消すか聞く。消さない写真は「✓ 送信済」と表示して残す
      setTimeout(function () {
        if (confirm(done.length + ' 枚を Google ドライブに送りました。\n\n送った写真を、この携帯から消しますか？\n\n「OK」：消す\n「キャンセル」：残す（「✓ 送信済」と表示します）')) {
          removeRecords(done.map(function (r) { return r.id; })).then(function () { show('送った ' + done.length + ' 枚を携帯から消しました。', 'good'); }, function () { show('消せませんでした。', 'err'); });
        } else if (!err) {
          show(done.length + ' 枚を送りました。携帯にも残しています（「✓ 送信済」の印が付いています）。', 'good');
        }
      }, 50);
    });
  }

  // ---------- ドライブと自動で同期（版30：自分の Google ドライブが元） ----------
  // 撮る・コメントを直す・消すと、電波があれば自動でドライブに反映する。
  // 開いたとき・電波が戻ったときに、ドライブの変更（パソコン版で直したコメント・消した写真・足した写真）を携帯に入れる。
  // ログインの許可は約1時間で切れる。切れているときは上の「☁ 押して同期」を押してもらう（iPhone は押したときしかログイン画面を開けない）
  function jget(k, d) { try { return JSON.parse(store.get(k) || '') || d; } catch (e) { return d; } }
  function delQueue() { return jget('del_queue', []); }
  function noteDirty() { return jget('note_dirty', []); }
  function markNote(site) { var l = noteDirty(); if (l.indexOf(site) < 0) { l.push(site); store.set('note_dirty', JSON.stringify(l)); } scheduleSync(4000); }
  // 携帯で消した写真：ドライブにあるものは、次の同期でドライブのゴミ箱へ（30日は戻せる）
  function queueDel(list) {
    if (localMode()) return; // 携帯だけのあいだに消したものは、ドライブへ伝えない（版45）
    var q = delQueue(); list.forEach(function (r) { if (r && (r.fileId || r.sentAt) && q.indexOf(r.id) < 0) q.push(r.id); });
    store.set('del_queue', JSON.stringify(q)); scheduleSync();
  }
  // ドライブの一覧（何ページでも）
  function listQ(tk, q, fields, page) {
    return api('https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) + '&pageSize=200&fields=nextPageToken,files(' + fields + ')' + (page ? '&pageToken=' + page : ''), { headers: { 'Authorization': 'Bearer ' + tk } })
      .then(function (j) { var l = j.files || []; return j.nextPageToken ? listQ(tk, q, fields, j.nextPageToken).then(function (m) { return l.concat(m); }) : l; });
  }
  // 現場の情報.json を書く（なければ現場のフォルダ・ファイルを作る。パソコン版と同じ形）
  function writeInfo(tk, site, obj, inf, folderBySite) {
    var H = { 'Authorization': 'Bearer ' + tk }, body = JSON.stringify(obj);
    if (inf) return api('https://www.googleapis.com/upload/drive/v3/files/' + inf.id + '?uploadType=media&fields=id,modifiedTime', { method: 'PATCH', headers: { 'Authorization': 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: body });
    var fp = folderBySite[site] ? Promise.resolve(folderBySite[site]) : folderId(tk).then(function (root) {
      return api('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { 'Authorization': 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: safeName(site) || '現場名なし', mimeType: 'application/vnd.google-apps.folder', parents: [root], description: site, appProperties: { genbaSite: '1' } }) })
        .then(function (f) { folderBySite[site] = f.id; return f.id; });
    });
    return fp.then(function (fid) {
      var bd = 'genbainfo' + newKey(), meta = { name: '現場の情報.json', parents: [fid], mimeType: 'application/json', appProperties: { genbaInfo: '1' } };
      return api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime', {
        method: 'POST', headers: { 'Authorization': H.Authorization, 'Content-Type': 'multipart/related; boundary=' + bd },
        body: '--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + bd + '\r\nContent-Type: application/json\r\n\r\n' + body + '\r\n--' + bd + '--\r\n'
      });
    });
  }
  // プロジェクトが変わったあとの最初の同期：写真とドライブのファイルの対応（fileId）と送信済みの印（sentAt）を外す → 新しいドライブへ入れ直す（版36）
  function resetLinks() {
    if (!store.get('client_reset')) return Promise.resolve();
    return idb.allRecords().then(function (l) {
      return seq(l.filter(function (r) { return r.fileId || r.dirty || r.sentAt; }), function (r) { delete r.fileId; delete r.dirty; delete r.sentAt; return idb.putRecord(r); });
    }).then(function () { store.del('client_reset'); return loadRecords(); });
  }
  function seq(list, fn) { return list.reduce(function (p, x, i) { return p.then(function () { return fn(x, i); }); }, Promise.resolve()); }
  function descOf(r) { return JSON.stringify({ id: r.id, site: r.site, siteAt: r.siteAt || 0, employee: r.employee, shot: r.shot, created: r.created, comment: r.comment || '', commentAt: r.commentAt || 0, note: noteOf(r.site) }); }
  // ドライブのファイル名の中の現場名を入れかえる（版37。名前の最後が「_現場名.jpg」）
  function renameFile(name, from, to) {
    var a = '_' + safeName(from) + '.jpg';
    return name && name.slice(-a.length) === a ? name.slice(0, -a.length) + '_' + safeName(to) + '.jpg' : name;
  }
  function patchFile(tk, id, body) {
    return api('https://www.googleapis.com/drive/v3/files/' + id + '?fields=id', { method: 'PATCH', headers: { 'Authorization': 'Bearer ' + tk, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .catch(function (e) { if (e.status === 404) return null; throw e; });
  }
  var syncing = false, syncAgain = false, syncTimer = null; var mergedAt = 0; // 両方残したお知らせを、すぐあとの同期で消さない（版45）
  function scheduleSync(ms) { clearTimeout(syncTimer); if (localMode()) return; syncTimer = setTimeout(function () { syncNow(false); }, ms == null ? 2500 : ms); }
  function syncShow(state, text) {
    var b = $('sync'), n = (recs || []).filter(function (r) { return !r.sentAt; }).length;
    if (localMode()) { b.className = 'sync local'; b.textContent = '📱 携帯だけ'; return; }
    b.className = 'sync ' + state + (state === 'ok' && n ? ' wait' : '');
    b.textContent = text || (state === 'run' ? '☁ 同期中' : state === 'off' ? '📵 電波なし' : state === 'login' ? '☁ 押して同期' : state === 'err' ? '⚠ 押して同期' : n ? '☁ 未同期 ' + n : '☁ 同期済');
  }
  function syncNow(interactive) {
    if (syncing) { syncAgain = true; return; }
    if (!store.get('employee')) return;
    if (localMode()) { syncShow('local'); return; }
    if (navigator.onLine === false) { syncShow('off'); if (interactive) show('電波がありません。写真は携帯にためておき、電波が戻ったら自動でドライブに入れます。', 'info'); return; }
    if (!hasToken() && !interactive) { syncShow('login'); return; }
    syncing = true; syncShow('run');
    var tk, byRid = {}, patched = {}, st = { up: 0, down: 0, del: 0, gone: 0, fix: 0, keep: 0 }, changed = false, warn = '', folderBySite = {}, infoBySite = {};
    var merge = !!store.get('merge_next'); // 携帯だけ → ドライブを使う に戻した最初の同期（版45）
    // 現場のフォルダの名前を変える（版37）。新しい名前のフォルダがもうあれば、中身（パソコン版の書類など）をそちらへ移し、
    // 前のフォルダと「現場の情報.json」はゴミ箱へ（現場のコメントは携帯でまとめたものを、あとの 5. で書く）
    function renameFolder(from, to) {
      var fid = folderBySite[from], tid = folderBySite[to];
      if (!fid || fid === tid) return Promise.resolve();
      delete folderBySite[from];
      if (!tid) {
        folderBySite[to] = fid; if (infoBySite[from]) infoBySite[to] = infoBySite[from]; delete infoBySite[from];
        return patchFile(tk, fid, { name: safeName(to) || '現場名なし', description: to });
      }
      delete infoBySite[from];
      return listQ(tk, "'" + fid + "' in parents and trashed=false", 'id,appProperties').then(function (kids) {
        return seq(kids, function (k) {
          if (k.appProperties && k.appProperties.genbaInfo) return patchFile(tk, k.id, { trashed: true });
          return api('https://www.googleapis.com/drive/v3/files/' + k.id + '?addParents=' + tid + '&removeParents=' + fid + '&fields=id', { method: 'PATCH', headers: { 'Authorization': 'Bearer ' + tk } })
            .catch(function (e) { if (e.status === 404) return null; throw e; });
        });
      }).then(function () { return patchFile(tk, fid, { trashed: true }); });
    }
    getToken().then(function (t) {
      tk = t;
      return resetLinks();
    }).then(function () {
      return Promise.all([driveList(tk), listQ(tk, "appProperties has { key='genbaSite' and value='1' } and trashed=false", 'id,name,description'), listQ(tk, "appProperties has { key='genbaInfo' and value='1' } and trashed=false", 'id,parents,modifiedTime')]);
    }).then(function (all) {
      var files = all[0], fsite = {};
      all[1].forEach(function (f) { var s = f.description || f.name; folderBySite[s] = f.id; fsite[f.id] = s; });
      all[2].forEach(function (f) { var s = fsite[(f.parents || [])[0]]; if (s) infoBySite[s] = f; });
      files.forEach(function (f) {
        var rid = f.appProperties && f.appProperties.rid;
        if (!rid) { try { rid = JSON.parse(f.description || '{}').id; } catch (e) {} }
        if (rid) byRid[rid] = f;
      });
      // 1. 携帯で消した写真 → ドライブのゴミ箱へ
      var q = delQueue();
      return seq(q, function (rid) {
        var f = byRid[rid]; if (!f) return;
        return patchFile(tk, f.id, { trashed: true }).then(function () { delete byRid[rid]; st.del++; });
      }).then(function () { store.set('del_queue', JSON.stringify(delQueue().filter(function (x) { return q.indexOf(x) < 0; }))); }).then(function () {
        // 現場ごと消した（版31）：ドライブの現場のフォルダ（パソコン版で作った書類も）をゴミ箱へ。消したほうを優先
        var sq = jget('site_del', []);
        return seq(sq, function (site) {
          Object.keys(byRid).forEach(function (rid) { var d = {}; try { d = JSON.parse(byRid[rid].description || '{}'); } catch (e) {} if (d.site === site) { delete byRid[rid]; } });
          delete infoBySite[site];
          var fid = folderBySite[site]; delete folderBySite[site];
          return fid ? patchFile(tk, fid, { trashed: true }).then(function () { st.del++; }) : null;
        }).then(function () { store.set('site_del', JSON.stringify(jget('site_del', []).filter(function (s) { return sq.indexOf(s) < 0; }))); });
      }).then(function () {
        // 現場名を変えた（版37）：ドライブの写真（ほかの端末で入れた分も）の現場名・ファイル名と、現場のフォルダを直す
        var rq = jget('site_ren', []);
        return seq(rq, function (rn) {
          var jobs = [];
          Object.keys(byRid).forEach(function (rid) {
            var f = byRid[rid], d = {}; try { d = JSON.parse(f.description || '{}'); } catch (e) { return; }
            if (d.site === rn.from && (Number(d.siteAt) || 0) <= rn.at) jobs.push({ f: f, d: d });
          });
          return seq(jobs, function (j) {
            j.d.site = rn.to; j.d.siteAt = rn.at;
            var body = { description: JSON.stringify(j.d) }, nn = renameFile(j.f.name, rn.from, rn.to); if (nn && nn !== j.f.name) body.name = nn;
            return patchFile(tk, j.f.id, body).then(function () { j.f.description = body.description; if (body.name) j.f.name = body.name; st.fix++; });
          }).then(function () { return renameFolder(rn.from, rn.to); });
        }).then(function () { store.set('site_ren', JSON.stringify(jget('site_ren', []).filter(function (x) { return !rq.some(function (y) { return y.at === x.at && y.from === x.from; }); }))); });
      });
    }).then(function () {
      // 2. まだドライブにない写真 → 送る（もう入っていれば、つなぐだけ）
      return seq(recs.filter(function (r) { return !r.fileId; }), function (r) {
        var f = byRid[r.id];
        if (f) { r.fileId = f.id; r.sentAt = r.sentAt || now(); return idb.putRecord(r); }
        if (r.sentAt) return; // 版29までに送って、ドライブから消えた写真は送り直さない
        syncShow('run', '☁ 送信 ' + (st.up + 1));
        return idb.getPhoto(r.id).then(function (data) {
          if (!data) return;
          return sendOne({ id: r.id, site: r.site, employee: r.employee, shot: r.shot, created: r.created, comment: r.comment, photo: data }).then(function (j) {
            if (!j || !j.id) throw new Error('ドライブに送れませんでした。');
            r.fileId = j.id; r.sentAt = now(); delete r.dirty; patched[r.id] = 1; st.up++;
            byRid[r.id] = { id: j.id }; // 今送った写真は、さっきの一覧にない。消されたと見なさないように足す
            return idb.putRecord(r);
          });
        });
      });
    }).then(function () {
      // 3. 直したコメント・現場名 → ドライブへ。ドライブのほうが後から直されていれば、そちらを残す（後優先、版31。現場名は版37）
      return seq(recs.filter(function (r) { return r.fileId && r.dirty && !patched[r.id] && byRid[r.id]; }), function (r) {
        var f = byRid[r.id], d = {}; try { d = JSON.parse(f.description || '{}'); } catch (e) {}
        var took = false, oldSite = r.site;
        if ((Number(d.commentAt) || 0) > (Number(r.commentAt) || 0)) { r.comment = String(d.comment || '').slice(0, 2000); r.commentAt = Number(d.commentAt); took = true; }
        if (d.site && (Number(d.siteAt) || 0) > (Number(r.siteAt) || 0)) { r.site = String(d.site); r.siteAt = Number(d.siteAt); took = true; }
        if (took) { changed = true; if (r.site !== oldSite && !recs.some(function (x) { return x !== r && x.site === oldSite; })) moveSiteLocal(oldSite, r.site, r.siteAt, false); }
        if ((d.comment || '') === (r.comment || '') && d.site === r.site) { delete r.dirty; patched[r.id] = 1; if (took) st.fix++; return idb.putRecord(r); }
        var body = { description: descOf(r) }, nn = renameFile(f.name, d.site, r.site); if (nn && nn !== f.name) body.name = nn;
        return patchFile(tk, r.fileId, body).then(function () { f.description = body.description; delete r.dirty; patched[r.id] = 1; st.fix++; return idb.putRecord(r); });
      });
    }).then(function () {
      // 4. ドライブの変更を携帯へ
      var have = {}, gone = [], ups = [], linked = 0, ren = [];
      recs.forEach(function (r) {
        have[r.id] = 1; if (!r.fileId) return; linked++;
        var f = byRid[r.id];
        if (!f) { gone.push(r.id); return; }
        if (patched[r.id] || r.dirty || !f.description) return;
        var d = {}; try { d = JSON.parse(f.description); } catch (e) { return; }
        var up = false;
        if (typeof d.comment === 'string' && d.comment !== (r.comment || '')) { r.comment = d.comment.slice(0, 2000); r.commentAt = Number(d.commentAt) || Date.now(); up = true; }
        // パソコン版・ほかの端末で現場名を変えた（版37）
        if (d.site && d.site !== r.site && (Number(d.siteAt) || 0) > (Number(r.siteAt) || 0)) { ren.push([r.site, String(d.site), Number(d.siteAt)]); r.site = String(d.site); r.siteAt = Number(d.siteAt); up = true; }
        if (up) ups.push(r);
      });
      // 名前が変わって写真がなくなった現場は、現場リスト・現場のコメントも新しい名前へ
      ren.forEach(function (x) { if (!recs.some(function (r) { return r.site === x[0]; })) moveSiteLocal(x[0], x[1], x[2], false); });
      // 携帯だけ → ドライブを使う に戻した最初の同期（版45）：ドライブで消えていた写真も携帯から消さず、ドライブへ送り直す（両方残す）
      var unlink = [];
      if (merge && gone.length) { recs.forEach(function (r) { if (gone.indexOf(r.id) >= 0) { delete r.fileId; delete r.sentAt; delete r.dirty; unlink.push(r); } }); st.keep = gone.length; gone = []; }
      // 別のアカウントでログインしたときなどに、携帯の写真をまとめて消さないための歯止め
      if (gone.length > 5 && gone.length > linked / 2) { warn = 'ドライブから写真 ' + gone.length + ' 枚が見つかりません。いつもと違う Google アカウントでログインしていませんか？（携帯の写真は消していません）'; gone = []; }
      var dq = delQueue(), todo = [];
      Object.keys(byRid).forEach(function (rid) { if (!have[rid] && dq.indexOf(rid) < 0) todo.push(byRid[rid]); });
      return seq(ups, function (r) { st.fix++; changed = true; return idb.putRecord(r); })
        .then(function () { if (unlink.length) { changed = true; syncAgain = true; } return seq(unlink, function (r) { return idb.putRecord(r); }); })
        .then(function () {
          if (!gone.length) return;
          st.gone = gone.length; changed = true; gone.forEach(function (id) { delete sel[id]; });
          var gs = []; recs.forEach(function (r) { if (gone.indexOf(r.id) >= 0 && gs.indexOf(r.site) < 0) gs.push(r.site); });
          return idb.removeAll(gone).then(function () {
            var left = {}; recs.forEach(function (r) { if (gone.indexOf(r.id) < 0) left[r.site] = 1; });
            forgetSites(gs.filter(function (s) { return !left[s] && !folderBySite[s]; }), true);
          });
        })
        .then(function () {
          if (!todo.length) return;
          var items = [], nts = {}, mineNotes = notes();
          return seq(todo, function (f, i) {
            syncShow('run', '☁ 受信 ' + (i + 1) + '/' + todo.length);
            var d = {}; try { d = JSON.parse(f.description || '{}'); } catch (e) {}
            d.id = d.id || (f.appProperties && f.appProperties.rid);
            return fetch('https://www.googleapis.com/drive/v3/files/' + f.id + '?alt=media', { headers: { 'Authorization': 'Bearer ' + tk } })
              .then(function (res) { if (!res.ok) throw new Error(res.status); return res.arrayBuffer(); })
              .then(function (buf) { d.photo = b64of(buf); items.push(d); if (d.note && d.site && !mineNotes[d.site] && !nts[d.site]) nts[d.site] = d.note; }, function () {});
          }).then(function () {
            return takeIn(items, {}, '', now(), have);
          }).then(function (r) {
            st.down = r.fresh; if (r.fresh) changed = true;
            // 現場のコメント：携帯になければ入れる（ドライブへ送り返さない）
            var n = notes(); Object.keys(nts).forEach(function (s) { if (!n[s]) n[s] = nts[s]; }); store.set('site_notes', JSON.stringify(n));
            return idb.allRecords().then(function (l) { return seq(l.filter(function (x) { return !x.fileId && byRid[x.id]; }), function (x) { x.fileId = byRid[x.id].id; return idb.putRecord(x); }); });
          });
        });
    }).then(function () {
      // 5. 現場のコメント（版31）：ドライブの「現場の情報.json」（パソコン版と同じ所）で、後から直したほうを残す
      var nd = noteDirty(), seen = jget('info_seen', {}), at = jget('note_at', {});
      var list = nd.slice(); Object.keys(infoBySite).forEach(function (s) { if (list.indexOf(s) < 0) list.push(s); });
      return seq(list, function (site) {
        var inf = infoBySite[site], dirty = nd.indexOf(site) >= 0;
        if (!dirty && inf && seen[inf.id] === inf.modifiedTime) return;
        var getR = inf ? fetch('https://www.googleapis.com/drive/v3/files/' + inf.id + '?alt=media', { headers: { 'Authorization': 'Bearer ' + tk } }).then(function (res) { return res.ok ? res.json() : {}; }).catch(function () { return {}; }) : Promise.resolve({});
        return getR.then(function (rj) {
          rj = rj && typeof rj === 'object' ? rj : {};
          var rAt = Number(rj.noteAt) || 0, lAt = Number(at[site]) || 0;
          if (dirty && lAt >= rAt) { // 携帯のほうが新しい → ドライブへ
            rj.note = noteOf(site); rj.noteAt = lAt || Date.now();
            return writeInfo(tk, site, rj, inf, folderBySite).then(function (w) { if (w && w.id) seen[w.id] = w.modifiedTime; st.fix++; });
          }
          if (rj.note != null && String(rj.note) !== noteOf(site)) { // ドライブのほうが新しい → 携帯へ（送り返さない）
            var n = notes(); if (String(rj.note).trim()) n[site] = String(rj.note).slice(0, 2000); else delete n[site];
            store.set('site_notes', JSON.stringify(n)); at[site] = rAt; store.set('note_at', JSON.stringify(at)); changed = true; st.fix++;
            if (site === curSite && document.activeElement !== $('site-note')) $('site-note').value = noteOf(site);
          }
          if (inf) seen[inf.id] = inf.modifiedTime;
        });
      }).then(function () {
        store.set('info_seen', JSON.stringify(seen));
        store.set('note_dirty', JSON.stringify(noteDirty().filter(function (s) { return nd.indexOf(s) < 0; })));
      });
    }).then(function () { return null; }, function (e) { return e || new Error('同期できませんでした。'); }).then(function (err) {
      syncing = false;
      var after = changed ? loadRecords().then(function () { if (!$('v-past').hidden) renderPast(); else if (curSite && !document.activeElement.matches('textarea')) render(); }) : Promise.resolve();
      return after.then(function () {
        store.set('synced_at', now());
        if (err) {
          if (err.offline) syncShow('off'); else if (!hasToken()) syncShow('login'); else syncShow('err');
          if (interactive || !err.offline) show('ドライブと同期できませんでした。' + (err.message || '') + '（写真は携帯に残っています）', 'err');
        } else {
          syncShow('ok'); updateBadge(); setTimeout(function () { meSync(); mailPull(false); }, 500);
          if (merge) { store.del('merge_next'); mergedAt = Date.now(); }
          if (warn) show(warn, 'err');
          else if (merge) {
            show('携帯とドライブの写真を、両方残して1つにしました。' + (st.up ? '携帯から送った ' + st.up + '枚。' : '') + (st.down ? 'ドライブから携帯に入れた ' + st.down + '枚。' : '') + (st.keep ? 'ドライブで消えていた ' + st.keep + '枚は、携帯から送り直します。' : ''), 'good');
          } else if (Date.now() - mergedAt < 20000 && !st.down && !st.gone) {
            // 両方残したお知らせのままにする
          } else if (interactive || st.down || st.gone) {
            var parts = []; if (st.up) parts.push('送った ' + st.up + '枚'); if (st.down) parts.push('ドライブから入れた ' + st.down + '枚'); if (st.gone) parts.push('ドライブで消されていた ' + st.gone + '枚を携帯からも消しました'); if (st.del) parts.push('ドライブのゴミ箱へ ' + st.del + '枚'); if (st.fix) parts.push('コメントの更新 ' + st.fix + '件');
            show('ドライブと同期しました。' + (parts.length ? parts.join('、') + '。' : '変わったところはありません。'), 'good');
          }
        }
        if (syncAgain) { syncAgain = false; scheduleSync(1000); }
      });
    });
  }
  $('sync').onclick = function () { clearTimeout(syncTimer); if (localMode()) { openMode(false); return; } syncNow(true); };
  window.addEventListener('online', function () { scheduleSync(1000); });
  window.addEventListener('offline', function () { syncShow('off'); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') scheduleSync(800); });

  // ---------- ほかの人に渡す（AirDrop・クイック共有・Bluetooth。LINE は使わない：版45） ----------
  // 選んだ写真とコメントを1つのファイル（中身は JSON の文字。Android の共有で渡せるように .txt）にまとめる。
  // iPhone の共有画面は「押したその場」でしか開けないので、先にファイルを作り、もう一度押してもらう
  var SHARE_MARK = 'genba-photo-share';
  var shareItems = [], shareNotes = {};
  var shareFile = null, shareUrl = null;
  function shareName(list) {
    var ss = []; list.forEach(function (r) { if (ss.indexOf(r.site) < 0) ss.push(r.site); });
    var d = new Date();
    return '現場クン_' + (ss.length === 1 ? safeName(ss[0]).slice(0, 20) : '複数の現場') + '_' + list.length + '枚_' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.txt';
  }
  // ほかの人に渡すボタン：写真を選んでいればその写真だけ。現場を開いて何も選んでいなければ、その現場の写真を全部（版17）
  $('sel-share').onclick = function () {
    var list = recs.filter(function (r) { return sel[r.id]; }).sort(function (a, b) { return (a.shot + a.id).localeCompare(b.shot + b.id); });
    if (!list.length && openSite) list = bySite(openSite);
    shareList(list);
  };
  function shareList(list) {
    if (!list.length) return;
    show('渡すファイルを作っています…', 'info');
    Promise.all(list.map(function (r) { return idb.getPhoto(r.id); })).then(function (datas) {
      var items = list.map(function (r, i) { return { id: r.id, site: r.site, employee: r.employee, shot: r.shot, created: r.created, comment: r.comment || '', photo: datas[i] || '' }; })
        .filter(function (x) { return x.photo; });
      var nts = {}; items.forEach(function (x) { if (noteOf(x.site)) nts[x.site] = noteOf(x.site); }); // 現場のコメント
      var body = JSON.stringify({ app: SHARE_MARK, v: 1, from: store.get('employee'), made: now(), notes: nts, items: items });
      shareItems = items; shareNotes = nts; showRelayNames();
      shareFile = new File([body], shareName(list), { type: 'text/plain' });
      // iPhone・iPad は .txt だと AirDrop で「Pages」などに開かれてしまう。アプリの決まっていない形（.genba）にすると、
      // 受け取った側の「ファイル」アプリの「ダウンロード」に入り、「📥 受け取る」で選べる（版20）。Android は共有できる形が決まっているので .txt のまま
      if (ios) {
        var g = new File([body], shareName(list).replace(/\.txt$/, '.genba'), { type: 'application/octet-stream' });
        if (navigator.canShare && navigator.canShare({ files: [g] })) shareFile = g;
      }
      if (shareUrl) URL.revokeObjectURL(shareUrl);
      shareUrl = URL.createObjectURL(shareFile);
      var sites = []; items.forEach(function (x) { if (sites.indexOf(x.site) < 0) sites.push(x.site); });
      $('share-info').textContent = '準備ができました：' + sites.join('、') + '　' + items.length + '枚（約' + sizeText(shareFile.size) + '）';
      var canShare = navigator.share && navigator.canShare && navigator.canShare({ files: [shareFile] });
      $('share-go').hidden = !canShare;
      var dl = $('share-dl'); dl.hidden = !!canShare; dl.href = shareUrl; dl.download = shareFile.name;
      hideMsg(); $('share').hidden = false;
    }, function () { show('ファイルを作れませんでした。', 'err'); });
  }
  $('share-go').onclick = function () {
    if (!shareFile) return;
    navigator.share({ files: [shareFile], title: shareFile.name.replace(/\.(txt|genba)$/, '') }).then(function () {
      $('share').hidden = true; sel = {}; renderPast();
      show('渡しました。相手に、右上の自分の名前を押して開く画面の「📥 ファイルから受け取る」で読み込んでもらってください。', 'good');
    }, function (e) {
      if (e && e.name === 'AbortError') return; // 共有の画面を閉じただけ
      $('share-dl').hidden = false;
      show('共有の画面を開けませんでした。「ファイルを保存する」で保存してください。', 'err');
    });
  };
  $('share-close').onclick = function () { $('share').hidden = true; };

  // ---------- 友だちに渡す（版33：個人のドライブを郵便受けに） ----------
  // 会社の受け渡し係は使わない。各自のドライブに「郵便受け」フォルダ（リンクを知っている人は読める）を作り、
  // 友だちあての写真を、2人だけの鍵（ECDH P-256 → AES-GCM）で暗号にして入れる。
  // 受け取る側は、友だちの「郵便受け.json」を API キーで読み、自分あての（自分の鍵で開ける）ものだけ取り込む。
  // 友だち登録はお互いに QR（名刺）を読む。読んだら相手の郵便受けに「あいさつ」を入れ、相手が読めば「お互い登録済み」
  // 鍵と友だちの一覧は、自分のドライブの「友だちと鍵（さわらない）.json」にも置く（同じアカウントの iPad でも使える）
  var MB_DAYS = 14, ME_NAME = '友だちと鍵（さわらない）.json';
  var GAPI = 'https://www.googleapis.com/drive/v3/files', GUP = 'https://www.googleapis.com/upload/drive/v3/files';
  function devId() { var d = store.get('dev_id'); if (!d) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); store.set('dev_id', d); } return d; }
  function relayOn() { return true; }
  function relayState() {}
  function mbMe() { return jget('mb_me', null); }
  function setMe(m, dirty) { store.set('mb_me', JSON.stringify(m)); if (dirty) store.set('mb_dirty', '1'); }
  function friends() { var m = mbMe(); return (m && m.friends) || []; }
  function myEmail() { return String(store.get('google_email') || '').toLowerCase(); }
  function rid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  // 文字と数の変換
  function b64u(u8) { var s = ''; for (var i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function unb64u(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return bytes(s); }
  function utf8(s) { return new TextEncoder().encode(s); }
  function deutf8(u8) { return new TextDecoder().decode(u8); }
  // 鍵
  var keyCache = {};
  function newKeys() {
    return crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']).then(function (kp) {
      return Promise.all([crypto.subtle.exportKey('jwk', kp.privateKey), crypto.subtle.exportKey('jwk', kp.publicKey)]);
    }).then(function (r) { return { priv: r[0], pub: { x: r[1].x, y: r[1].y } }; });
  }
  function pairKey(f) {
    var me = mbMe(), ck = f.e + '|' + f.k.x;
    if (keyCache[ck]) return keyCache[ck];
    return (keyCache[ck] = Promise.all([
      crypto.subtle.importKey('jwk', me.priv, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']),
      crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: f.k.x, y: f.k.y, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
    ]).then(function (k) { return crypto.subtle.deriveBits({ name: 'ECDH', public: k[1] }, k[0], 256); })
      .then(function (bits) { return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['encrypt', 'decrypt']); }));
  }
  function enc(key, u8) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, u8).then(function (ct) { var o = new Uint8Array(12 + ct.byteLength); o.set(iv); o.set(new Uint8Array(ct), 12); return o; });
  }
  function dec(key, u8) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.subarray(0, 12) }, key, u8.subarray(12)).then(function (p) { return new Uint8Array(p); }); }
  // ドライブ（自分のもの）
  function H(tk, ct) { var h = { 'Authorization': 'Bearer ' + tk }; if (ct) h['Content-Type'] = ct; return h; }
  function upMulti(tk, meta, body, type) {
    var bd = 'genbamb' + rid();
    var blob = new Blob(['--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + bd + '\r\nContent-Type: ' + type + '\r\n\r\n', body, '\r\n--' + bd + '--\r\n']);
    return api(GUP + '?uploadType=multipart&fields=id', { method: 'POST', headers: H(tk, 'multipart/related; boundary=' + bd), body: blob });
  }
  function upMedia(tk, id, body, type) { return api(GUP + '/' + id + '?uploadType=media&fields=id', { method: 'PATCH', headers: H(tk, type), body: body }); }
  function getMine(tk, id) { return fetch(GAPI + '/' + id + '?alt=media', { headers: H(tk) }).then(function (r) { if (!r.ok) { var e = new Error('ドライブを読めませんでした（' + r.status + '）。'); e.status = r.status; throw e; } return r.json(); }); }
  // 友だちの郵便受け（リンクを知っている人は読める）を API キーで読む。ログインは要らない
  function pubGet(id) {
    if (!window.GOOGLE_API_KEY) return Promise.reject(new Error('nokey'));
    return fetch(GAPI + '/' + id + '?alt=media&key=' + encodeURIComponent(window.GOOGLE_API_KEY)).then(function (r) { if (!r.ok) throw new Error('郵便受けを読めませんでした（' + r.status + '）。'); return r.arrayBuffer(); });
  }
  // 自分の鍵・郵便受けを用意する（なければ作る）。ドライブの「友だちと鍵」と、この端末の写しを合わせる
  var meP = null;
  function ensureMe(interactive) {
    if (meP) return meP;
    var tp = hasToken() ? Promise.resolve(token) : interactive ? getToken() : Promise.reject(new Error('Google のログインが切れています。上の「☁ 押して同期」を押してください。'));
    meP = tp.then(function (tk) {
      // 自分のメールアドレス（名刺に入れる）
      return myEmail() ? tk : fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: H(tk) }).then(function (r) { return r.ok ? r.json() : {}; }).then(function (u) { if (u.email) store.set('google_email', u.email); return tk; }, function () { return tk; });
    }).then(function (tk) {
      var local = mbMe();
      if (local && local.outbox && local.meFile && !store.get('mb_dirty')) return local;
      return listQ(tk, "appProperties has { key='genbaMe' and value='1' } and trashed=false", 'id').then(function (l) {
        return l.length ? getMine(tk, l[0].id).then(function (j) { j.meFile = l[0].id; return j; }) : null;
      }).then(function (remote) {
        var m = remote || local;
        var mk = m && m.priv ? Promise.resolve(m) : newKeys().then(function (k) { return Object.assign({ friends: [] }, m || {}, k); });
        return mk.then(function (m) {
          // 友だちの一覧：ドライブとこの端末の両方にいる人を合わせる（外した人は removed に残す）
          if (remote && local && local !== remote) {
            var gone = (remote.removed || []).concat(local.removed || []);
            var all = {}; (remote.friends || []).concat(local.friends || []).forEach(function (f) { if (gone.indexOf(f.e) < 0) all[f.e] = Object.assign(all[f.e] || {}, f, { mutual: (all[f.e] && all[f.e].mutual) || f.mutual }); });
            m.friends = Object.keys(all).map(function (k) { return all[k]; }); m.removed = gone.slice(-50);
          }
          if (m.outbox && m.folder) return m;
          // 郵便受けを作る：フォルダ（リンクを知っている人は読める）と 郵便受け.json
          return folderId(tk).then(function (root) {
            return api(GAPI + '?fields=id', { method: 'POST', headers: H(tk, 'application/json'), body: JSON.stringify({ name: '郵便受け（友だち用・さわらない）', mimeType: 'application/vnd.google-apps.folder', parents: [root], appProperties: { genbaMailbox: '1' } }) });
          }).then(function (f) {
            m.folder = f.id;
            return api(GAPI + '/' + f.id + '/permissions?fields=id', { method: 'POST', headers: H(tk, 'application/json'), body: JSON.stringify({ type: 'anyone', role: 'reader' }) });
          }).then(function () {
            return upMulti(tk, { name: '郵便受け.json', parents: [m.folder], mimeType: 'application/json' }, JSON.stringify({ v: 1, items: [] }), 'application/json');
          }).then(function (f) { m.outbox = f.id; return m; });
        }).then(function (m) { return saveMe(tk, m); });
      });
    }).then(function (m) { meP = null; return m; }, function (e) { meP = null; throw e; });
    return meP;
  }
  function saveMe(tk, m) {
    m = m || mbMe(); var body = JSON.stringify({ v: 1, priv: m.priv, pub: m.pub, outbox: m.outbox, folder: m.folder, friends: m.friends || [], removed: m.removed || [] });
    var p = m.meFile ? upMedia(tk, m.meFile, body, 'application/json').then(function () { return m.meFile; }, function (e) { if (e.status === 404) { m.meFile = ''; return saveMe(tk, m).then(function (x) { return x.meFile; }); } throw e; })
      : folderId(tk).then(function (root) { return upMulti(tk, { name: ME_NAME, parents: [root], mimeType: 'application/json', appProperties: { genbaMe: '1' } }, body, 'application/json'); }).then(function (f) { return f.id; });
    return p.then(function (id) { m.meFile = id; setMe(m); store.del('mb_dirty'); return m; });
  }
  // 自分の郵便受けに入れる（読んで、足して、古いものを片付けて、書く）
  function outboxAdd(tk, entries) {
    var m = mbMe();
    return getMine(tk, m.outbox).catch(function () { return { v: 1, items: [] }; }).then(function (j) {
      var old = Date.now() - MB_DAYS * 86400000, drop = [];
      var items = (j.items || []).filter(function (x) { if (x.at < old) { if (x.p) drop.push(x.p); return false; } return true; }).concat(entries);
      return upMedia(tk, m.outbox, JSON.stringify({ v: 1, items: items }), 'application/json').then(function () {
        return seq(drop, function (id) { return patchFile(tk, id, { trashed: true }).catch(function () {}); });
      });
    });
  }
  function helloEntry(f) {
    var m = mbMe();
    return pairKey(f).then(function (key) { return enc(key, utf8(JSON.stringify({ t: 'hello', n: store.get('employee'), e: myEmail() }))); })
      .then(function (c) { return { i: rid(), at: Date.now(), m: b64u(c), p: '' }; });
  }
  // 私の名刺（QR・招待リンクの中身）
  function myCard(m) { return { v: 1, n: store.get('employee'), e: myEmail(), o: m.outbox, k: m.pub }; }
  function cardLink(m) { return location.origin + location.pathname + '#card=' + b64u(utf8(JSON.stringify(myCard(m)))); }
  function readCard(s) {
    s = String(s || '');
    var x = /[#&?]card=([A-Za-z0-9_-]+)/.exec(s);
    if (!x) return null;
    try { var c = JSON.parse(deutf8(unb64u(x[1]))); return c && c.e && c.o && c.k && c.k.x ? c : null; } catch (e) { return null; }
  }
  (function takeCardFromLink() {
    var c = readCard(location.hash || ''); if (!c) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
    setTimeout(function () { openFriends(); $('fr-code').value = cardLink0(c); show(c.n + ' さんの招待リンクを読み取りました。「追加」を押してください。', 'info'); }, 800);
  })();
  function cardLink0(c) { return location.origin + location.pathname + '#card=' + b64u(utf8(JSON.stringify(c))); }

  // ---------- 👥 友だちの画面 ----------
  function loadScript(src) {
    return new Promise(function (ok, ng) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { ng(new Error('部品を読み込めませんでした。電波を確かめてください。')); }; document.head.appendChild(s); });
  }
  function frSay(t) { $('fr-state').textContent = t || ''; }
  function drawFriends() {
    var box = $('fr-list'); box.innerHTML = '';
    var l = friends();
    if (!l.length) box.appendChild(el('p', 'hint', 'まだ友だちがいません。お互いに「👤 私の QR を出す」と「📷 相手の QR を読む」をしてください。'));
    l.forEach(function (f) {
      var row = el('div', 'frrow'); row.appendChild(el('b', '', f.n + ' さん'));
      row.appendChild(el('span', 'hint', f.mutual ? '✓ お互い登録済み' : '⏳ 相手にも、あなたの QR を読んでもらってください'));
      var x = el('button', 'frdel', '外す'); x.type = 'button';
      x.onclick = function () {
        if (!confirm(f.n + ' さんを友だちから外しますか？（これからは渡すことも、受け取ることもしません）')) return;
        var m = mbMe(); m.friends = (m.friends || []).filter(function (g) { return g.e !== f.e; }); m.removed = (m.removed || []).concat([f.e]).slice(-50); setMe(m, true);
        drawFriends(); frSay(f.n + ' さんを外しました。');
        if (hasToken()) saveMe(token).catch(function () {});
      };
      row.appendChild(x); box.appendChild(row);
    });
  }
  function openFriends() {
    $('settings').hidden = true; $('share').hidden = true; $('friends').hidden = false;
    $('fr-qrbox').hidden = true; stopScan(); drawFriends();
    if (!store.get('employee')) { frSay('先に、撮影者（社員名）を登録してください。'); return; }
    frSay(window.GOOGLE_API_KEY ? 'お互いに、片方が「👤 私の QR を出す」、もう片方が「📷 相手の QR を読む」をします。終わったら入れ替わって、もう一度します。' : '受け取りの準備（API キー）がまだです。管理者に連絡してください（渡すことはできます）。');
    mailPull(false);
  }
  $('open-friends').onclick = openFriends;
  $('share-friends').onclick = openFriends;
  $('fr-close').onclick = function () { stopScan(); $('friends').hidden = true; };
  // 👤 私の QR：相手に読んでもらう。招待リンクとしてもコピーできる（期限なし）
  var myInvite = '';
  $('fr-myqr').onclick = function () {
    if (!store.get('employee')) return frSay('先に、撮影者（社員名）を登録してください。');
    stopScan(); frSay('QR を作っています…（はじめては、ドライブに郵便受けを作ります）');
    Promise.all([ensureMe(true), window.qrcode ? null : loadScript('lib/qrcode.js')]).then(function (r) {
      if (!myEmail()) return new Promise(function (ok) { setTimeout(ok, 1200); }).then(function () { return r[0]; });
      return r[0];
    }).then(function (m) {
      if (!myEmail()) throw new Error('Google アカウントのメールアドレスが分かりませんでした。もう一度押してください。');
      myInvite = cardLink(m);
      var qr = qrcode(0, 'L'); qr.addData(myInvite); qr.make();
      $('fr-qr').innerHTML = ''; var im = new Image(); im.alt = '友だち追加の QR コード'; im.src = qr.createDataURL(4, 4); $('fr-qr').appendChild(im);
      $('fr-qrcode').textContent = store.get('employee') + '（' + myEmail() + '）';
      $('fr-qrbox').hidden = false;
      frSay('相手に、この QR を「📷 相手の QR を読む」で読んでもらってください。あなたも相手の QR を読むと「お互い登録済み」になります。');
    }).catch(function (e) { frSay(e.message); });
  };
  $('fr-copy').onclick = function () { if (myInvite) copyText(myInvite, '招待リンクをコピーしました。メールなどで相手に送ってください。相手は、アプリの「👥 友だち」の欄に貼り付けて「追加」を押します。', frSay); };
  function copyText(t, okMsg, say) {
    function done() { say(okMsg); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { prompt('このリンクをコピーしてください', t); });
    else prompt('このリンクをコピーしてください', t);
  }
  // 相手の名刺を読んで友だちにする → 自分の郵便受けに、相手あての「あいさつ」を入れる
  function joinFriend(text) {
    var c = readCard(text);
    if (!c) return frSay('友だち追加の QR・招待リンクではありません。');
    frSay('友だちに追加しています…');
    ensureMe(true).then(function (m) {
      if (c.e === myEmail()) throw new Error('これは自分の QR・リンクです。相手のものを読んでください。');
      var old = (m.friends || []).filter(function (f) { return f.e === c.e; })[0];
      var f = { n: c.n || c.e.split('@')[0], e: c.e, o: c.o, k: c.k, mutual: !!(old && old.mutual && old.k.x === c.k.x) };
      m.friends = (m.friends || []).filter(function (g) { return g.e !== c.e; }).concat([f]);
      m.removed = (m.removed || []).filter(function (e) { return e !== c.e; });
      setMe(m, true);
      return helloEntry(f).then(function (h) { return outboxAdd(token, [h]); }).then(function () { return saveMe(token); }).then(function () { return f; });
    }).then(function (f) {
      $('fr-code').value = ''; drawFriends();
      frSay(f.n + ' さんを登録しました。' + (f.mutual ? 'お互い登録済みです。' : '相手にも、あなたの QR を読んでもらってください。'));
      lastPull = 0; mailPull(false);
    }, function (e) { frSay(e.message); });
  }
  $('fr-add').onclick = function () { joinFriend($('fr-code').value); };
  // 📷 相手の QR を読む：カメラの映像から読む。カメラが使えないときは写真から読む
  var scanStream = null, scanTimer = null;
  function stopScan() {
    clearInterval(scanTimer); scanTimer = null;
    if (scanStream) { scanStream.getTracks().forEach(function (t) { t.stop(); }); scanStream = null; }
    $('fr-scanbox').hidden = true;
  }
  function readQR(src, w, h) {
    var c = document.createElement('canvas'), k = Math.min(1, 1000 / Math.max(w, h)); c.width = Math.round(w * k); c.height = Math.round(h * k);
    var x = c.getContext('2d'); x.drawImage(src, 0, 0, c.width, c.height);
    var d = x.getImageData(0, 0, c.width, c.height), r = jsQR(d.data, c.width, c.height);
    return r && r.data;
  }
  $('fr-scan').onclick = function () {
    $('fr-qrbox').hidden = true; $('fr-scanbox').hidden = false; frSay('相手の QR を、枠の中に写してください。');
    var ready = window.jsQR ? Promise.resolve() : loadScript('lib/jsQR.js');
    ready.then(function () {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('nocam');
      return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    }).then(function (st) {
      scanStream = st; var v = $('fr-video'); v.srcObject = st; v.play();
      scanTimer = setInterval(function () {
        if (!v.videoWidth) return;
        var t = readQR(v, v.videoWidth, v.videoHeight);
        if (t) { stopScan(); joinFriend(t); }
      }, 300);
    }).catch(function (e) {
      frSay(e && (e.message === 'nocam' || e.name) ? 'カメラを使えませんでした。「🖼 写真で読む」で相手の QR を撮ってください。' : e.message);
    });
  };
  $('fr-photo').onchange = function () {
    var f = this.files && this.files[0]; this.value = ''; if (!f) return;
    (window.jsQR ? Promise.resolve() : loadScript('lib/jsQR.js')).then(function () { return loadImage(f); }).then(function (im) {
      var t = readQR(im, im.naturalWidth || im.width, im.naturalHeight || im.height);
      if (!t) return frSay('写真から QR を読み取れませんでした。QR を大きく、はっきり写してください。');
      stopScan(); joinFriend(t);
    }, function (e) { frSay(e.message || '写真を読めませんでした。'); });
  };

  // ---------- 渡す：友だちの名前を押す ----------
  function showRelayNames() {
    var box = $('relay-names'), l = friends();
    if (localMode()) { $('relay-to').hidden = true; $('share-filehelp').hidden = false; return; } // 携帯だけ：ファイルで渡すだけ（版45）
    $('relay-to').hidden = false; $('share-filehelp').hidden = l.some(function (f) { return f.mutual; });
    box.innerHTML = '';
    l.forEach(function (f) {
      var b = el('button', f.mutual ? '' : 'wait', f.n + ' さん' + (f.mutual ? '' : '（相手の登録待ち）')); b.type = 'button';
      b.onclick = function () {
        if (!f.mutual) { show(f.n + ' さんが、まだあなたの QR を読んでいません。読んでもらうと渡せるようになります。', 'err'); return; }
        mailSend(f);
      };
      box.appendChild(b);
    });
    $('relay-none').hidden = l.length > 0;
  }
  function mailSend(f) {
    var items = shareItems.slice(), i = 0, entries = [], label = f.n + ' さん';
    if (!items.length) return;
    $('share').hidden = true;
    show(label + ' に渡しています…（0 / ' + items.length + '枚）', 'info');
    var key;
    ensureMe(true).then(function () { return pairKey(f); }).then(function (k) {
      key = k;
      return seq(items, function (x, n) {
        $('msg').textContent = label + ' に渡しています…（' + (n + 1) + ' / ' + items.length + '枚）';
        return enc(key, bytes(x.photo)).then(function (c) {
          return upMulti(token, { name: 'p' + rid() + '.bin', parents: [mbMe().folder], mimeType: 'application/octet-stream' }, c, 'application/octet-stream');
        }).then(function (up) {
          var meta = { t: 'photo', id: x.id, site: x.site, employee: x.employee, shot: x.shot, created: x.created, comment: x.comment, note: shareNotes[x.site] || '', from: store.get('employee') };
          return enc(key, utf8(JSON.stringify(meta))).then(function (c) { entries.push({ i: rid(), at: Date.now(), m: b64u(c), p: up.id }); i++; });
        });
      });
    }).then(function () { return outboxAdd(token, entries); }).then(function () {
      sel = {}; renderPast();
      show(label + ' に ' + items.length + '枚 渡しました。相手が現場クンを開くと、自動で入ります（' + MB_DAYS + '日間）。', 'good');
    }, function (e) {
      show(e.message + '（もう一度「📲 人に渡す」を押してください）', 'err');
    });
  }

  // ---------- 受け取った現場名が、自分の現場とぶつかったとき（版32） ----------
  // 「印を付けて別の現場にする」か「自分の現場に入れる」かを選んでもらう。同じ人・同じ現場名は、次からは同じようにする
  function resolveSites(items) {
    var mine = {}; allSiteNames().forEach(function (s) { mine[s] = 1; });
    var memo = jget('site_map', {}), groups = {}, ask = [];
    items.forEach(function (x) { var k = (x.from || '') + '\n' + x.site; (groups[k] = groups[k] || { from: x.from || '', site: x.site, n: 0 }).n++; });
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      if (!mine[g.site]) g.to = g.site;
      else if (memo[k]) { g.to = memo[k]; g.auto = 1; }
      else ask.push(g);
    });
    return (ask.length ? askClash(ask, mine) : Promise.resolve()).then(function () {
      ask.forEach(function (g) { memo[(g.from || '') + '\n' + g.site] = g.to; });
      store.set('site_map', JSON.stringify(memo));
      items.forEach(function (x) { x.site = groups[(x.from || '') + '\n' + x.site].to; });
      return function (from, site) { var g = groups[(from || '') + '\n' + site]; return g ? g.to : site; };
    });
  }
  function askClash(list, mine) {
    return new Promise(function (ok) {
      var box = $('clash-list'); box.innerHTML = '';
      list.forEach(function (g, i) {
        var base = g.site + '（' + (g.from ? g.from + 'さんから' : '受け取り') + '）', nm = base, k = 2;
        while (mine[nm]) nm = base + k++;
        var d = el('div', 'clash');
        d.appendChild(el('b', '', '「' + g.site + '」' + (g.from ? g.from + ' さんから ' : '') + g.n + '枚'));
        var r1 = el('label', 'copt'); r1.innerHTML = '<input type="radio" name="clash' + i + '" value="new" checked> 印を付けて、別の現場にする';
        var inp = el('input', 'cname'); inp.value = nm; inp.setAttribute('aria-label', '別の現場の名前');
        var r2 = el('label', 'copt'); r2.innerHTML = '<input type="radio" name="clash' + i + '" value="merge"> 自分の「' + esc(g.site) + '」に入れる';
        inp.addEventListener('focus', function () { r1.querySelector('input').checked = true; });
        d.appendChild(r1); d.appendChild(inp); d.appendChild(r2); box.appendChild(d);
        g._get = function () { return r2.querySelector('input').checked ? g.site : (inp.value.trim().slice(0, 60) || nm); };
      });
      hideMsg(); $('clash').hidden = false;
      $('clash-go').onclick = function () { list.forEach(function (g) { g.to = g._get(); delete g._get; }); $('clash').hidden = true; ok(); };
    });
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ---------- 受け取る：友だちの郵便受けを見に行く（開いたとき・戻ったとき・同期のあと。ログインは要らない） ----------
  var pulling = false, lastPull = 0;
  function mailPull(force) {
    var l = friends();
    if (localMode() || !l.length || !mbMe() || !mbMe().priv || !store.get('employee') || pulling || navigator.onLine === false || !$('clash').hidden || !window.GOOGLE_API_KEY) return;
    if (!force && Date.now() - lastPull < 20000) return;
    pulling = true; lastPull = Date.now();
    var taken = jget('mb_taken', {}), have = {}, got = [], froms = [], hello = false;
    recs.forEach(function (r) { have[r.id] = 1; });
    seq(l, function (f) {
      return pubGet(f.o).then(function (buf) {
        var j = {}; try { j = JSON.parse(deutf8(new Uint8Array(buf))); } catch (e) {}
        return pairKey(f).then(function (key) {
          return seq((j.items || []).filter(function (x) { return !taken[x.i]; }), function (x) {
            return dec(key, unb64u(x.m)).then(function (p) {
              var m = JSON.parse(deutf8(p));
              if (m.t === 'hello') { if (!f.mutual) { f.mutual = true; hello = true; } taken[x.i] = x.at; return; }
              if (m.t !== 'photo' || !m.id) { taken[x.i] = x.at; return; }
              if (have[m.id]) { taken[x.i] = x.at; return; }
              return pubGet(x.p).then(function (b) { return dec(key, new Uint8Array(b)); }).then(function (ph) {
                m.photo = b64of(ph.buffer); m.from = m.from || f.n; m._i = x.i; m._at = x.at; got.push(m);
              }, function () {});
            }, function () { taken[x.i] = x.at; }); // 自分あてでない（鍵が合わない）
          });
        });
      }, function () {}); // 郵便受けを読めない友だちは飛ばす
    }).then(function () {
      if (hello) { var m = mbMe(); m.friends = l; setMe(m, true); if (hasToken()) saveMe(token).catch(function () {}); if (!$('friends').hidden) drawFriends(); }
      if (!got.length) return 0;
      return resolveSites(got).then(function () {
        var n = 0;
        return seq(got, function (m) {
          var nt = {}; if (m.note) nt[m.site] = m.note;
          return takeIn([m], nt, m.from, '', have).then(function (r) { n += r.fresh; taken[m._i] = m._at; if (r.fresh && froms.indexOf(m.from) < 0) froms.push(m.from); });
        }).then(function () { return n; });
      });
    }).then(function (n) {
      var old = Date.now() - 40 * 86400000; Object.keys(taken).forEach(function (k) { if (taken[k] < old) delete taken[k]; });
      store.set('mb_taken', JSON.stringify(taken));
      pulling = false;
      if (!n) return;
      return loadRecords().then(function () {
        if (!$('v-past').hidden) renderPast();
        if (curSite) $('site-note').value = noteOf(curSite);
        show((froms.length ? froms.join('・') + ' さんから ' : '') + n + '枚 届きました。「過去の写真」で見られます。', 'good');
      });
    }, function (e) { pulling = false; $('clash').hidden = true; if (force) show(e.message, 'err'); });
  }
  var relayPull = mailPull;
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') mailPull(false); });
  setInterval(function () { if (document.visibilityState === 'visible') mailPull(false); }, 60000);
  // 同期のときに、この端末で変えた友だちの一覧をドライブへ。ほかの端末で変えた分も取り込む
  function meSync() { if (!localMode() && hasToken() && (store.get('mb_dirty') || !mbMe())) return ensureMe(false).catch(function () {}); }

  // ---------- 報告書PDF（版15） ----------
  // 選んだ写真で、事務所の報告書と同じ形（A4縦・1ページに3枚）の PDF を携帯の中で作る。
  // 1ページを canvas に描いて JPEG にし、その画像を1ページずつ並べた PDF にする（日本語の文字もそのまま出る）
  var repFile = null, repUrl = null;
  var PX = 1240, PY = 1754, MM = PX / 210; // A4 を 150dpi で描く。MM = 1mm の点の数
  var FONT = '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic UI","Meiryo","Noto Sans JP",sans-serif';
  function wrapText(ctx, text, maxW, maxLines) {
    var lines = [];
    String(text || '').split('\n').forEach(function (para) {
      var cur = '';
      Array.from(para).forEach(function (ch) {
        if (ctx.measureText(cur + ch).width > maxW && cur) { lines.push(cur); cur = ch; } else cur += ch;
      });
      lines.push(cur);
    });
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…'; }
    return lines;
  }
  function drawPage(pg, items, site, head, pageNo, pageAll) {
    var c = document.createElement('canvas'); c.width = PX; c.height = PY;
    var x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, PX, PY);
    x.fillStyle = '#1f2933'; x.textBaseline = 'top';
    var L = 12 * MM, W = PX - 24 * MM, y = 12 * MM;
    if (head) {
      x.font = '700 ' + Math.round(6 * MM) + 'px ' + FONT; x.textAlign = 'center';
      x.fillText('工 事 写 真 報 告 書', PX / 2, y); y += 10 * MM; x.textAlign = 'left';
      x.font = '700 ' + Math.round(4.2 * MM) + 'px ' + FONT; x.fillText('現場名：' + site, L, y); y += 6.5 * MM;
      x.font = Math.round(3.2 * MM) + 'px ' + FONT; x.fillStyle = '#5b6875';
      x.fillText(head.info, L, y); y += 5 * MM;
      if (head.note) { wrapText(x, '現場のコメント：' + head.note, W, 2).forEach(function (t) { x.fillText(t, L, y); y += 4.6 * MM; }); }
      y += 2 * MM; x.fillStyle = '#1f2933';
    } else {
      x.font = Math.round(3.2 * MM) + 'px ' + FONT; x.fillStyle = '#5b6875';
      x.fillText('現場名：' + site, L, y); y += 7 * MM; x.fillStyle = '#1f2933';
    }
    var H = 74 * MM, PW = 104 * MM;
    items.forEach(function (it) {
      x.strokeStyle = '#8a97a6'; x.lineWidth = 2; x.strokeRect(L, y, W, H);
      x.fillStyle = '#fafbfc'; x.fillRect(L + 1, y + 1, PW - 2, H - 2);
      x.beginPath(); x.moveTo(L + PW, y); x.lineTo(L + PW, y + H); x.stroke();
      if (it.img) {
        var k = Math.min((PW - 4 * MM) / it.img.width, (H - 4 * MM) / it.img.height);
        var iw = it.img.width * k, ih = it.img.height * k;
        x.drawImage(it.img, L + (PW - iw) / 2, y + (H - ih) / 2, iw, ih);
      }
      var tx = L + PW, tw = W - PW, th = 18 * MM, row = 9 * MM;
      var rows = [['No.', String(it.no)], ['撮影日時', it.r.shot], ['撮影者', it.r.employee || '']];
      rows.forEach(function (rw, i) {
        var ry = y + i * row;
        x.fillStyle = '#e8eef5'; x.fillRect(tx + 1, ry + 1, th, row - 1);
        x.strokeStyle = '#c9d3de'; x.beginPath(); x.moveTo(tx, ry + row); x.lineTo(tx + tw, ry + row); x.stroke();
        x.fillStyle = '#1f2933'; x.font = Math.round(3 * MM) + 'px ' + FONT; x.fillText(rw[0], tx + 2 * MM, ry + 2.6 * MM);
        x.font = Math.round(3.5 * MM) + 'px ' + FONT; x.fillText(rw[1], tx + th + 2 * MM, ry + 2.3 * MM);
      });
      var cy = y + 3 * row;
      x.fillStyle = '#e8eef5'; x.fillRect(tx + 1, cy, th, H - 3 * row - 1);
      x.fillStyle = '#1f2933'; x.font = Math.round(3 * MM) + 'px ' + FONT; x.fillText('コメント', tx + 2 * MM, cy + 2.6 * MM);
      x.font = Math.round(3.5 * MM) + 'px ' + FONT;
      wrapText(x, it.r.comment || '', tw - th - 4 * MM, Math.floor((H - 3 * row - 3 * MM) / (5.4 * MM))).forEach(function (t, i) { x.fillText(t, tx + th + 2 * MM, cy + 2.3 * MM + i * 5.4 * MM); });
      y += H + 4 * MM;
    });
    x.font = Math.round(3 * MM) + 'px ' + FONT; x.fillStyle = '#5b6875'; x.textAlign = 'center';
    x.fillText(pageNo + ' / ' + pageAll + ' ページ', PX / 2, PY - 10 * MM);
    return new Promise(function (ok) { c.toBlob(function (b) { b.arrayBuffer().then(function (buf) { ok(new Uint8Array(buf)); }); }, 'image/jpeg', 0.85); });
  }
  // JPEG を1枚ずつ A4 ページに貼った PDF を作る（ライブラリを使わない最小の形）
  function makePdf(jpegs) {
    var enc = new TextEncoder(), parts = [], size = 0, offs = [];
    function add(x) { var b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; }
    function obj(n, body) { offs[n] = size; add(n + ' 0 obj\n'); body(); add('\nendobj\n'); }
    var n = jpegs.length, kids = [];
    for (var i = 0; i < n; i++) kids.push((3 + i * 3) + ' 0 R');
    add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    obj(1, function () { add('<< /Type /Catalog /Pages 2 0 R >>'); });
    obj(2, function () { add('<< /Type /Pages /Count ' + n + ' /Kids [' + kids.join(' ') + '] >>'); });
    jpegs.forEach(function (j, i) {
      var p = 3 + i * 3, cs = 'q 595.28 0 0 841.89 0 0 cm /Im0 Do Q';
      obj(p, function () { add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ' + (p + 2) + ' 0 R >> >> /Contents ' + (p + 1) + ' 0 R >>'); });
      obj(p + 1, function () { add('<< /Length ' + cs.length + ' >>\nstream\n' + cs + '\nendstream'); });
      obj(p + 2, function () { add('<< /Type /XObject /Subtype /Image /Width ' + PX + ' /Height ' + PY + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + j.length + ' >>\nstream\n'); add(j); add('\nendstream'); });
    });
    var xref = size, total = 3 + n * 3;
    var t = 'xref\n0 ' + total + '\n0000000000 65535 f \n';
    for (var k = 1; k < total; k++) t += ('000000000' + offs[k]).slice(-10) + ' 00000 n \n';
    add(t + 'trailer\n<< /Size ' + total + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    return new Blob(parts, { type: 'application/pdf' });
  }
  $('sel-pdf').onclick = function () {
    var list = recs.filter(function (r) { return sel[r.id]; }).sort(function (a, b) { return (a.site + a.shot + a.id).localeCompare(b.site + b.shot + b.id); });
    if (!list.length && openSite) list = bySite(openSite); // 何も選んでいなければ、開いている現場の全部
    if (!list.length) return;
    show('報告書PDFを作っています…', 'info');
    $('sel-pdf').disabled = true;
    Promise.all(list.map(function (r) { return idb.getPhoto(r.id).then(function (d) { return d ? loadImage('data:image/jpeg;base64,' + d) : null; }, function () { return null; }); }))
      .then(function (imgs) {
        // 現場ごとに分けて、1ページ目に見出し、あとは1ページに3枚
        var bySite = [], pages = [];
        list.forEach(function (r, i) {
          var g = bySite.filter(function (b) { return b.site === r.site; })[0];
          if (!g) { g = { site: r.site, items: [] }; bySite.push(g); }
          g.items.push({ r: r, img: imgs[i], no: g.items.length + 1 });
        });
        bySite.forEach(function (g) {
          var days = g.items.map(function (it) { return it.r.shot.slice(0, 10); }).sort();
          var who = []; g.items.forEach(function (it) { if (it.r.employee && who.indexOf(it.r.employee) < 0) who.push(it.r.employee); });
          var info = '撮影日：' + (days[0] === days[days.length - 1] ? days[0] : days[0] + '〜' + days[days.length - 1]) + '　撮影者：' + who.join('、') + '　写真：' + g.items.length + '枚　作成：' + now().slice(0, 10);
          for (var i = 0; i < g.items.length; i += 3) pages.push({ site: g.site, items: g.items.slice(i, i + 3), head: i === 0 ? { info: info, note: noteOf(g.site) } : null });
        });
        return pages.reduce(function (pr, pg, i) {
          return pr.then(function (acc) { return drawPage(pg, pg.items, pg.site, pg.head, i + 1, pages.length).then(function (j) { acc.push(j); return acc; }); });
        }, Promise.resolve([])).then(function (jpegs) {
          var d = new Date();
          var name = '工事写真報告書_' + (bySite.length === 1 ? safeName(bySite[0].site).slice(0, 20) : '複数の現場') + '_' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.pdf';
          repFile = new File([makePdf(jpegs)], name, { type: 'application/pdf' });
          if (repUrl) URL.revokeObjectURL(repUrl);
          repUrl = URL.createObjectURL(repFile);
          $('rep-info').textContent = '準備ができました：' + bySite.map(function (g) { return g.site; }).join('、') + '　写真 ' + list.length + '枚・' + jpegs.length + 'ページ（約' + sizeText(repFile.size) + '）';
          var canShare = navigator.share && navigator.canShare && navigator.canShare({ files: [repFile] });
          $('rep-go').hidden = !canShare;
          $('rep-open').href = repUrl;
          var dl = $('rep-dl'); dl.hidden = !!canShare; dl.href = repUrl; dl.download = repFile.name;
          hideMsg(); $('rep').hidden = false;
        });
      }).catch(function () { show('報告書PDFを作れませんでした。写真の枚数を減らして、もう一度ためしてください。', 'err'); })
      .then(function () { showSelBar(); });
  };
  $('rep-go').onclick = function () {
    if (!repFile) return;
    navigator.share({ files: [repFile], title: repFile.name.replace(/\.pdf$/, '') }).then(function () {
      $('rep').hidden = true; show('報告書PDFを送りました。', 'good');
    }, function (e) {
      if (e && e.name === 'AbortError') return;
      $('rep-dl').hidden = false;
      show('共有の画面を開けませんでした。「ファイルを保存する」で保存してから送ってください。', 'err');
    });
  };
  $('rep-close').onclick = function () { $('rep').hidden = true; };

  // ---------- 受け取る ----------
  // 受け取った写真を携帯に入れる（ファイルからでも、ドライブからでも同じ）。もう入っている写真（同じ id）は飛ばす
  // have：もう入っている写真の id（まとめて受け取るとき、同じ回のファイル同士でも二重にしない）
  function takeIn(items, notesIn, from, sentAt, have) {
    var fresh = items.filter(function (x) {
      if (!x || !x.id || !x.photo || have[x.id]) return false;
      have[x.id] = 1; return true;
    });
    var got = now();
    return Promise.all(fresh.map(function (x) { return thumbOf(x.photo); })).then(function (thumbs) {
      var list = fresh.map(function (x, i) {
        return { data: x.photo, rec: { id: String(x.id), site: String(x.site || '現場名なし'), siteAt: Number(x.siteAt) || 0, employee: String(x.employee || ''), shot: String(x.shot || ''), created: String(x.created || ''), comment: String(x.comment || '').slice(0, 2000), thumb: thumbs[i], size: Math.round(x.photo.length * 0.75), sentAt: sentAt || '', from: String(from || ''), receivedAt: got } };
      });
      return list.length ? idb.addAll(list).then(function () { if (!sentAt) scheduleSync(); }) : null;
    }).then(function () {
      // 現場のコメント：こちらになければそのまま入れる。違うコメントがあれば、下に足す
      Object.keys(notesIn || {}).forEach(function (s) {
        var v = String(notesIn[s] || '').trim(), mine = noteOf(s);
        if (!v || mine.indexOf(v) >= 0) return;
        setNote(s, mine ? mine + '\n（' + (from || 'ほかの人') + ' さんから）' + v : v);
      });
      if (fresh.length) {
        var ss = []; fresh.forEach(function (x) { if (ss.indexOf(x.site) < 0) ss.push(x.site); });
        ss.reverse().forEach(rememberSite); // 受け取った現場を、現場リストにも入れる
        askPersist();
      }
      return { fresh: fresh.length, dup: items.length - fresh.length };
    });
  }
  function afterTakeIn(msg, good) {
    return loadRecords().then(function () {
      if (curSite) $('site-note').value = noteOf(curSite);
      openSite = ''; filter = 'all'; $('q').value = '';
      Array.prototype.forEach.call(document.querySelectorAll('.filters button'), function (x) { x.className = x.dataset.f === 'all' ? 'on' : ''; });
      // 最初の画面（現場リスト）で受け取ったときは、受け取った写真が見えるように「過去の写真」へ（版24）
      if (good && !$('v-shoot').hidden && !$('shoot-sites').hidden) showView('past');
      renderPast(); $('past-list').scrollTop = 0;
      show(msg, good ? 'good' : 'info');
    });
  }
  // 📥 受け取る：届いたファイルを、いくつでもまとめて選べる（版21）
  $('recv-file').onchange = function () {
    var files = Array.prototype.slice.call(this.files || []); this.value = '';
    if (!files.length) return;
    show('読み込んでいます…', 'info');
    var tot = 0, dup = 0, bad = 0, who = [], have = {}, js = [];
    recs.forEach(function (r) { have[r.id] = 1; });
    files.reduce(function (p, f) {
      return p.then(function () {
        return (f.text ? f.text() : new Promise(function (ok, ng) { var fr = new FileReader(); fr.onload = function () { ok(fr.result); }; fr.onerror = ng; fr.readAsText(f); }))
          .then(function (t) {
            var j; try { j = JSON.parse(t); } catch (e) { j = null; }
            if (!j || j.app !== SHARE_MARK || !Array.isArray(j.items)) { bad++; return; }
            if (j.from && who.indexOf(j.from) < 0) who.push(j.from);
            js.push(j);
          }).catch(function () { bad++; });
      });
    }, Promise.resolve()).then(function () {
      // 現場名が自分の現場とぶつかるか聞いてから入れる（版32）
      var all = []; js.forEach(function (j) { j.items.forEach(function (x) { if (x && x.id && !have[x.id]) { x.from = j.from || ''; all.push(x); } }); });
      return resolveSites(all).then(function (mapSite) {
        return seq(js, function (j) {
          var nt = {}, src = j.notes && typeof j.notes === 'object' ? j.notes : {};
          Object.keys(src).forEach(function (s) { nt[mapSite(j.from, s)] = src[s]; });
          return takeIn(j.items, nt, j.from, '', have).then(function (r) { tot += r.fresh; dup += r.dup; });
        });
      });
    }).then(function () {
      if (!tot && !dup && bad) return show(bad === 1 ? 'このファイルは、現場クンアプリで渡したファイルではありません。' : '選んだファイルは、現場クンアプリで渡したファイルではありませんでした。', 'err');
      return afterTakeIn((who.length ? who.join('・') + ' さんから ' : '') + tot + ' 枚を受け取りました。' + (dup ? '（' + dup + ' 枚は、もう入っていたので飛ばしました）' : '') + (bad ? '（読めないファイルが ' + bad + ' つありました）' : ''), tot > 0);
    });
  };

  // 最初の画面（現場リスト）の受け取るボタン（版24）：過去の写真の画面と同じ動き
  // 受け取るファイルを選んだら、登録の画面を閉じて読み込みの様子を見せる（版42）
  $("recv-file").addEventListener("change", function () { $("settings").hidden = true; });
  $("recv-drive2").onclick = function () { $("recv-drive").click(); };

  // ☁ ドライブから受け取る（版21）：このアプリが自分の Google ドライブに送った写真のうち、
  // この携帯・iPad にまだない写真を全部取り込む。同じ Google アカウントの携帯と iPad の間で使う
  function driveList(tk, page) {
    var q = encodeURIComponent("appProperties has { key='genba' and value='v1' } and trashed=false");
    return api('https://www.googleapis.com/drive/v3/files?q=' + q + '&pageSize=200&fields=nextPageToken,files(id,name,description,appProperties)' + (page ? '&pageToken=' + page : ''), { headers: { 'Authorization': 'Bearer ' + tk } })
      .then(function (j) { var l = j.files || []; return j.nextPageToken ? driveList(tk, j.nextPageToken).then(function (m) { return l.concat(m); }) : l; });
  }
  function b64of(buf) { var u = new Uint8Array(buf), s = '', k = 0x8000; for (var i = 0; i < u.length; i += k) s += String.fromCharCode.apply(null, u.subarray(i, i + k)); return btoa(s); }
  $('recv-drive').onclick = function () {
    if (sendingNow) return;
    if (!store.get('employee')) { openSettings(); show('先に撮影者（社員名）を登録してください。', 'err'); return; }
    if (navigator.onLine === false) { show('電波がないため、ドライブから受け取れません。', 'err'); return; }
    var btn = $('recv-drive'); btn.disabled = true;
    show('ドライブを調べています…', 'info');
    var tk;
    getToken().then(function (t) { tk = t; return driveList(tk); }).then(function (files) {
      var have = {}; recs.forEach(function (r) { have[r.id] = 1; });
      var todo = files.map(function (f) { var d = {}; try { d = JSON.parse(f.description || '{}'); } catch (e) {} d.fileId = f.id; d.id = d.id || (f.appProperties && f.appProperties.rid); return d; })
        .filter(function (d) { return d.id && !have[d.id]; });
      if (!todo.length) { btn.disabled = false; return show('ドライブにある写真は、全部この' + (ios && /iPad|Macintosh/.test(navigator.userAgent) ? ' iPad' : '携帯') + 'に入っています。', 'good'); }
      // 聞かずに全部取り込む（版21）
      var items = [], nts = {};
      return todo.reduce(function (p, d, i) {
        return p.then(function () {
          $('msg').textContent = 'ドライブから受け取っています…（' + (i + 1) + ' / ' + todo.length + '枚）';
          return fetch('https://www.googleapis.com/drive/v3/files/' + d.fileId + '?alt=media', { headers: { 'Authorization': 'Bearer ' + tk } })
            .then(function (res) { if (!res.ok) throw new Error(res.status); return res.arrayBuffer(); })
            .then(function (buf) { d.photo = b64of(buf); items.push(d); if (d.note && !nts[d.site]) nts[d.site] = d.note; }, function () {});
        });
      }, Promise.resolve()).then(function () {
        // ドライブから来た写真は、もうドライブにあるので「送信済」にしておく（二重に送らない）
        return takeIn(items, nts, '', now(), have);
      }).then(function (r) {
        btn.disabled = false;
        var miss = todo.length - items.length;
        return afterTakeIn('ドライブから ' + r.fresh + ' 枚を受け取りました。' + (miss ? '（' + miss + ' 枚は受け取れませんでした。もう一度押してください）' : ''), r.fresh > 0);
      });
    }).catch(function (e) { btn.disabled = false; show((e && e.message ? e.message.replace('送れ', '受け取れ').replace('送って', '押して') : '') || 'ドライブから受け取れませんでした。', 'err'); });
  };

  // ---------- 🎤 話す（版25） ----------
  // iPhone・iPad のホーム画面アプリでは、音声認識は開くたびに1回しか聞き取らない（版5〜10で確認）。
  // そこで iPhone・iPad では、聞き取りが終わったらコメントを保存してから画面を読み直す。読み直すと次の 🎤 もまた聞き取れる（はず。実機で確認する）。
  // 読み直したあとは、同じ現場（cur_site）・同じスクロール位置（mic_scroll）に戻す
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition, micNow = null;
  function micButton(ta, save) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'mic'; b.innerHTML = '🎤<br>話す';
    if (!SR) { b.hidden = true; return b; }
    b.onclick = function () {
      if (micNow) { try { micNow.stop(); } catch (e) {} return; } // 聞いているときに押したら止める
      var rec, done = false, saving = Promise.resolve();
      var at = (document.activeElement === ta && ta.selectionEnd != null) ? ta.selectionEnd : ta.value.length;
      try { rec = new SR(); } catch (e) { show('この端末では、アプリの中の音声入力が使えません。欄を押して、キーボードの 🎤 で話してください。', 'err'); return; }
      micNow = rec; rec.lang = 'ja-JP'; rec.interimResults = false; rec.continuous = false; rec.maxAlternatives = 1;
      b.classList.add('on'); b.innerHTML = '●<br>止める';
      function finish() {
        if (done) return; done = true; clearTimeout(rec._t); micNow = null;
        b.classList.remove('on'); b.innerHTML = '🎤<br>話す';
        if (ios) saving.then(function () { // 保存してから読み直す
          try { sessionStorage.setItem('mic_scroll', String($('list').scrollTop)); } catch (e) {}
          location.reload();
        });
      }
      rec.onresult = function (e) {
        var s = ''; for (var i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) s += e.results[i][0].transcript;
        if (!s) return;
        ta.value = ta.value.slice(0, at) + s + ta.value.slice(at); at += s.length;
        saving = Promise.resolve(save(ta.value));
        setTimeout(function () { try { rec.stop(); } catch (x) {} finish(); }, 400); // 止めた合図 onend が来ないことがあるので
      };
      rec.onerror = function (e) {
        var er = e && e.error;
        if (er === 'not-allowed' || er === 'service-not-allowed') show('マイクが使えません。設定 → 一般 → キーボード →「音声入力」をオンにし、マイクの使用を「許可」してください。', 'err');
        else if (er === 'no-speech') show('声が聞き取れませんでした。もう一度 🎤 を押して話してください。', 'info');
        else if (er !== 'aborted') show('音声入力がうまくいきませんでした（' + er + '）。欄を押して、キーボードでも入力できます。', 'err');
      };
      rec.onend = finish;
      rec._t = setTimeout(function () { try { rec.abort(); } catch (x) {} finish(); }, 30000); // 30秒で打ち切る
      try { rec.start(); } catch (x) { finish(); show('音声入力を始められませんでした。もう一度押してください。', 'err'); }
    };
    return b;
  }

  migrateOutbox().then(migrateDrafts).then(loadRecords).catch(function () {}).then(function () {
    if (curSite) openShootSite(curSite); else showShoot(); // 最初は現場リスト（カメラから戻って読み直したときは、その現場の続き）
    // 🎤 のあとで読み直したときは、同じスクロール位置に戻す（版25）
    try { var ms = sessionStorage.getItem('mic_scroll'); if (ms !== null) { sessionStorage.removeItem('mic_scroll'); if (curSite) $('list').scrollTop = Number(ms) || 0; } } catch (e) {}
    relayPull(true); // 自分あての写真があれば、自動で受け取る（版23）
    applyMode(); scheduleSync(800); // ドライブと同期（版30）。携帯だけのときは同期しない（版45）
  });

  // ---------- ホーム画面に追加 ----------
  var standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var android = /Android/.test(navigator.userAgent);
  var deferred = null;
  function showInstall(force) {
    if (!force && (standalone || store.get('install_closed') || !$('settings').hidden || !$('mode').hidden)) return;
    $('settings').hidden = true; $('install').hidden = false;
    var unknown = !ios && !android;
    $('install-ios').hidden = !(ios || unknown);
    $('install-android').hidden = !(android || unknown) || !!deferred;
    $('install-btn').hidden = !deferred;
    $('install-done').hidden = !standalone;
  }
  $('open-install').onclick = function () { showInstall(true); };
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; showInstall(); });
  $('install-btn').onclick = function () { if (!deferred) return; deferred.prompt(); deferred.userChoice.then(function () { deferred = null; $('install').hidden = true; }); };
  $('install-close').onclick = function () {
    store.set('install_closed', '1'); $('install').hidden = true;
    if (!store.get('employee')) openSettings();
  };
  if (!store.get('employee')) openSettings();
  else if (!store.get('drive_mode')) openMode(true); // 起動時に、保存のしかたを選んでもらう（版45）
  else if (location.hash === '#install') showInstall(true);
  else if (ios || android) showInstall();

  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(function () {});
})();
