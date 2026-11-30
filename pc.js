/* 現場写真 パソコン版（版26）
   - Google ドライブの「現場写真（アプリ）」フォルダの中に、現場ごとのフォルダを作って写真を分ける（携帯は今までどおり、この親フォルダに送る）
   - 携帯の「ドライブ受取」は appProperties（genba=v1）で探すので、フォルダを分けても受け取れる
   - 現場の一覧・写真・コメントの直し・現場のコメント・選ぶ・保存・消す・新しい現場・パソコンから写真を追加
   - 書類：工事写真台帳・提案書・作業指示書（印刷の画面から、印刷か PDF 保存）。入力した内容は、現場のフォルダの「現場の情報.json」に保存
   許可は drive.file（このアプリが作ったファイルだけ）。携帯と同じクライアント ID なので、携帯が送った写真も扱える */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var DRIVE = 'https://www.googleapis.com/auth/drive.file';
  var SCOPE = DRIVE + ' email';
  var ROOT_NAME = '現場写真（アプリ）';
  var FOLDER_MIME = 'application/vnd.google-apps.folder';
  var INFO_NAME = '現場の情報.json';
  var COMPANY = '髙嶋電気工事株式会社';
  var G = 'https://www.googleapis.com/drive/v3/files';
  var store = {
    get: function (k) { try { return JSON.parse(localStorage.getItem('pc_' + k)); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('pc_' + k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('pc_' + k); } catch (e) {} }
  };

  // ---------- 小さな道具 ----------
  var msgTimer;
  function show(text, kind) {
    var m = $('msg'); m.textContent = text; m.className = 'msg ' + (kind || 'info'); m.hidden = false;
    clearTimeout(msgTimer); if (kind !== 'err' && kind !== 'stay') msgTimer = setTimeout(function () { m.hidden = true; }, 5000);
  }
  function hideMsg() { $('msg').hidden = true; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function br(s) { return esc(s).replace(/\n/g, '<br>'); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmt(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function now() { return fmt(new Date()); }
  function today() { var d = new Date(); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'; }
  function jpDate(s) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日' : (s || ''); }
  function shortDate(s) { var m = /^\d{4}-(\d{2})-(\d{2}) (\d{2}:\d{2})/.exec(s || ''); return m ? Number(m[1]) + '/' + Number(m[2]) + ' ' + m[3] : (s || ''); }
  function newKey() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function safeName(s) { return String(s || '').replace(/[\\\/:*?"<>|\s]/g, '').slice(0, 30); }
  function q(s) { return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); } // ドライブの検索の文字列

  // ---------- Google ログイン ----------
  var token = null, tokenExp = 0, tokenClient = null;
  try { var t0 = store.get('token'); if (t0 && t0.exp > Date.now()) { token = t0.token; tokenExp = t0.exp; } } catch (e) {}
  function hasToken() { return token && tokenExp - 60000 > Date.now(); }
  function getToken(interactive) {
    if (hasToken()) return Promise.resolve(token);
    if (!interactive) return Promise.reject(new Error('login'));
    return new Promise(function (resolve, reject) {
      if (!window.GOOGLE_CLIENT_ID) return reject(new Error('Google の設定（クライアント ID）がまだです。'));
      if (!window.google || !google.accounts || !google.accounts.oauth2) return reject(new Error('Google のログイン画面を読み込めませんでした。インターネットを確かめてください。'));
      tokenClient = tokenClient || google.accounts.oauth2.initTokenClient({ client_id: window.GOOGLE_CLIENT_ID, scope: SCOPE, callback: function () {} });
      tokenClient.callback = function (r) {
        if (r.error || !r.access_token) return reject(new Error('Google のログイン・許可ができませんでした（' + (r.error || '不明') + '）。'));
        if (google.accounts.oauth2.hasGrantedAllScopes && !google.accounts.oauth2.hasGrantedAllScopes(r, DRIVE)) return reject(new Error('「Google ドライブ」の許可にチェックを入れてください。'));
        token = r.access_token; tokenExp = Date.now() + Number(r.expires_in || 3600) * 1000;
        store.set('token', { token: token, exp: tokenExp });
        resolve(token);
      };
      tokenClient.error_callback = function (e) { reject(new Error(e && e.type === 'popup_closed' ? 'ログインの画面が閉じられました。もう一度「Google でログイン」を押してください。' : 'ログインの画面を開けませんでした。')); };
      var opt = { prompt: store.get('ok') ? '' : 'consent' };
      if (store.get('email')) opt.login_hint = store.get('email');
      tokenClient.requestAccessToken(opt);
    });
  }
  function api(url, opt) {
    opt = opt || {}; opt.headers = opt.headers || {};
    return getToken(false).catch(function () { return getToken(true); }).then(function (tk) {
      opt.headers.Authorization = 'Bearer ' + tk;
      return fetch(url, opt);
    }).then(function (res) {
      if (res.ok) return res.status === 204 ? {} : (opt.raw ? res : res.json());
      if (res.status === 401) { token = null; tokenExp = 0; store.del('token'); }
      return res.json().catch(function () { return {}; }).then(function (j) {
        var e = new Error(res.status === 401 ? 'Google の許可が切れました。「Google でログイン」を押してください。' : 'ドライブとのやりとりに失敗しました（' + res.status + (j.error && j.error.message ? '：' + j.error.message : '') + '）。');
        e.status = res.status; throw e;
      });
    }, function (e) { if (e && e.message && e.message !== 'Failed to fetch') throw e; throw new Error('インターネットにつながっていないため、ドライブを読めませんでした。'); });
  }
  function jsonOpt(method, body) { return { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }; }

  // ---------- ドライブの中身 ----------
  var root = '', folders = {}, photos = [], infos = {}; // folders：現場名 → { id, infoId }、photos：写真、infos：現場名 → 現場の情報
  function listAll(query, fields) {
    var out = [];
    function page(tok) {
      return api(G + '?q=' + encodeURIComponent(query) + '&pageSize=1000&fields=nextPageToken,files(' + fields + ')' + (tok ? '&pageToken=' + tok : ''))
        .then(function (j) { out = out.concat(j.files || []); return j.nextPageToken ? page(j.nextPageToken) : out; });
    }
    return page('');
  }
  function findRoot() {
    return listAll("mimeType='" + FOLDER_MIME + "' and name='" + q(ROOT_NAME) + "' and trashed=false", 'id').then(function (l) {
      if (l.length) return l[0].id;
      return api(G + '?fields=id', jsonOpt('POST', { name: ROOT_NAME, mimeType: FOLDER_MIME, appProperties: { genbaFolder: '1' } })).then(function (f) { return f.id; });
    });
  }
  function parseDesc(f) {
    var d = {}; try { d = JSON.parse(f.description || '{}'); } catch (e) {}
    return { fileId: f.id, id: d.id || (f.appProperties && f.appProperties.rid) || f.id, site: d.site || '現場名なし', employee: d.employee || '', shot: d.shot || '', created: d.created || '', comment: d.comment || '', note: d.note || '', from: d.from || '', thumb: f.thumbnailLink || '', parents: f.parents || [], desc: d };
  }
  function siteFolder(site) {
    if (folders[site]) return Promise.resolve(folders[site].id);
    return api(G + '?fields=id', jsonOpt('POST', { name: safeName(site) || '現場名なし', mimeType: FOLDER_MIME, parents: [root], description: site, appProperties: { genbaSite: '1' } }))
      .then(function (f) { folders[site] = { id: f.id, infoId: '' }; return f.id; });
  }
  // 現場の情報（現場のコメント・書類の入力）を読む
  function loadInfos() {
    return listAll("appProperties has { key='genbaInfo' and value='1' } and trashed=false", 'id,parents').then(function (l) {
      var bySite = {}; Object.keys(folders).forEach(function (s) { bySite[folders[s].id] = s; });
      return Promise.all(l.map(function (f) {
        var s = bySite[(f.parents || [])[0]]; if (!s) return null;
        folders[s].infoId = f.id;
        return api(G + '/' + f.id + '?alt=media').then(function (j) { infos[s] = j || {}; }, function () {});
      }));
    });
  }
  function saveInfo(site) {
    var body = JSON.stringify(infos[site] || {});
    return siteFolder(site).then(function (fid) {
      var f = folders[site];
      if (f.infoId) return api('https://www.googleapis.com/upload/drive/v3/files/' + f.infoId + '?uploadType=media', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: body });
      var bd = 'genbainfo' + newKey(), meta = { name: INFO_NAME, parents: [fid], mimeType: 'application/json', appProperties: { genbaInfo: '1' } };
      return api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
        method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + bd },
        body: '--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + bd + '\r\nContent-Type: application/json\r\n\r\n' + body + '\r\n--' + bd + '--\r\n'
      }).then(function (r) { f.infoId = r.id; });
    });
  }

  // 読み込み：親フォルダ → 現場のフォルダ → 写真。親フォルダに直接ある写真は、現場のフォルダへ移す（整理）
  var loading = false;
  function loadAll() {
    if (loading) return Promise.resolve(); loading = true;
    show('ドライブを読んでいます…', 'stay');
    return findRoot().then(function (id) {
      root = id;
      return listAll("appProperties has { key='genbaSite' and value='1' } and trashed=false", 'id,name,description');
    }).then(function (fl) {
      folders = {};
      fl.forEach(function (f) { var s = f.description || f.name; if (!folders[s]) folders[s] = { id: f.id, infoId: '' }; });
      return listAll("appProperties has { key='genba' and value='v1' } and trashed=false", 'id,description,appProperties,parents,thumbnailLink');
    }).then(function (fl) {
      photos = fl.map(parseDesc);
      // 同じ写真（同じ id）が2つあれば1つにする（携帯から2回送ったときなど）
      var seen = {}; photos = photos.filter(function (p) { if (seen[p.id]) return false; seen[p.id] = 1; return true; });
      var loose = photos.filter(function (p) { var f = folders[p.site]; return !f || p.parents.indexOf(f.id) < 0; });
      if (!loose.length) return;
      show('新しい写真 ' + loose.length + '枚を、現場ごとのフォルダに分けています…', 'stay');
      return loose.reduce(function (pr, p, i) {
        return pr.then(function () {
          return siteFolder(p.site).then(function (fid) {
            return api(G + '/' + p.fileId + '?addParents=' + fid + (p.parents.length ? '&removeParents=' + p.parents.join(',') : '') + '&fields=id,parents', { method: 'PATCH' })
              .then(function (r) { p.parents = r.parents || [fid]; });
          }).catch(function () {}); // 移せなかった写真は、次に読み直したときにもう一度
        });
      }, Promise.resolve()).then(function () { show(loose.length + '枚を現場ごとのフォルダに分けました。', 'good'); });
    }).then(loadInfos).then(function () {
      loading = false;
      if (!$('msg').className.match(/good|err/)) hideMsg();
      store.set('ok', 1);
      renderSites();
      if (cur && !siteNames().length) cur = '';
      if (cur) openSite(cur);
    }).catch(function (e) { loading = false; show(e.message || 'ドライブを読めませんでした。', 'err'); });
  }

  // ---------- 現場の一覧 ----------
  var cur = store.get('cur') || '';
  function siteNames() {
    var s = {}; Object.keys(folders).forEach(function (k) { s[k] = 1; }); photos.forEach(function (p) { s[p.site] = 1; });
    return Object.keys(s);
  }
  function sitePhotos(site) { return photos.filter(function (p) { return p.site === site; }).sort(function (a, b) { return (a.shot + a.id).localeCompare(b.shot + b.id); }); }
  function lastOf(site) { return sitePhotos(site).reduce(function (m, p) { var c = p.created || p.shot; return c > m ? c : m; }, (infos[site] && infos[site].made) || ''); }
  function noteOf(site) {
    if (infos[site] && infos[site].note != null) return infos[site].note;
    var l = sitePhotos(site).filter(function (p) { return p.note; }); return l.length ? l[l.length - 1].note : '';
  }
  function renderSites() {
    var box = $('sites'); box.innerHTML = '';
    var words = $('q').value.trim().toLowerCase().split(/[\s　]+/).filter(Boolean);
    var names = siteNames().sort(function (a, b) { return lastOf(b).localeCompare(lastOf(a)); }).filter(function (s) {
      if (!words.length) return true;
      var text = (s + ' ' + noteOf(s) + ' ' + sitePhotos(s).map(function (p) { return p.comment + ' ' + p.employee; }).join(' ')).toLowerCase();
      return words.every(function (w) { return text.indexOf(w) >= 0; });
    });
    if (!names.length) { box.appendChild(el('div', 'empty', siteNames().length ? '見つかりませんでした。' : 'まだ現場がありません。携帯から写真を送るか、上で新しい現場を作ってください。')); return; }
    names.forEach(function (s) {
      var l = sitePhotos(s), b = el('button', 'site' + (s === cur ? ' on' : '')); b.type = 'button';
      if (l.length && l[l.length - 1].thumb) { var im = el('img'); im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; im.src = l[l.length - 1].thumb; im.onerror = function () { this.replaceWith(el('div', 'noimg')); }; b.appendChild(im); }
      else b.appendChild(el('div', 'noimg'));
      var sb = el('div', 'sb'); sb.appendChild(el('b', '', s));
      sb.appendChild(el('small', '', l.length + '枚' + (lastOf(s) ? '・' + shortDate(lastOf(s)).split(' ')[0] : '')));
      b.appendChild(sb);
      b.onclick = function () { openSite(s); };
      box.appendChild(b);
    });
  }
  $('q').addEventListener('input', renderSites);
  $('new-site-go').onclick = function () {
    var s = $('new-site').value.trim();
    if (!s) { show('新しい現場名を入れてください。', 'err'); $('new-site').focus(); return; }
    if (!root) { show('先に「Google でログイン」を押してください。', 'err'); return; }
    if (folders[s] || siteNames().indexOf(s) >= 0) { openSite(s); show('「' + s + '」はもうあります。', 'info'); return; }
    siteFolder(s).then(function () {
      infos[s] = { made: now() };
      return saveInfo(s);
    }).then(function () { $('new-site').value = ''; renderSites(); openSite(s); show('現場「' + s + '」のフォルダを作りました。', 'good'); }, function (e) { show(e.message, 'err'); });
  };
  $('new-site').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('new-site-go').click(); });

  // ---------- 現場の写真 ----------
  var sel = {}, shown = [];
  function openSite(s) {
    if (cur !== s) sel = {};
    cur = s; store.set('cur', s);
    $('welcome').hidden = true; $('site-view').hidden = false;
    $('s-name').textContent = s;
    var f = folders[s]; $('s-open').hidden = !f; if (f) $('s-open').href = 'https://drive.google.com/drive/folders/' + f.id;
    if (document.activeElement !== $('site-note')) $('site-note').value = noteOf(s);
    renderSites(); renderGrid();
  }
  function renderGrid() {
    var l = sitePhotos(cur), g = $('grid'); g.innerHTML = ''; shown = l;
    $('s-info').textContent = l.length + '枚' + (l.length ? '（' + shortDate(l[0].shot).split(' ')[0] + '〜' + shortDate(l[l.length - 1].shot).split(' ')[0] + '）' : '');
    if (!l.length) g.appendChild(el('div', 'empty', 'この現場の写真はまだありません。携帯から送るか、「📷 写真を追加」でパソコンの写真を入れてください。'));
    l.forEach(function (p, i) {
      var c = el('div', 'ph' + (sel[p.id] ? ' sel' : ''));
      var pic = el('div', 'pic'), im = el('img'); im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer';
      setThumb(im, p); pic.appendChild(im); c.appendChild(pic);
      var chk = el('button', 'chk', sel[p.id] ? '✓' : ''); chk.type = 'button'; chk.title = '選ぶ';
      chk.onclick = function (e) { e.stopPropagation(); if (sel[p.id]) delete sel[p.id]; else sel[p.id] = 1; renderGrid(); };
      c.appendChild(chk);
      var cap = el('div', 'cap'); cap.appendChild(el('div', 'd', (i + 1) + '．' + shortDate(p.shot) + (p.employee ? '　' + p.employee : '')));
      if (p.comment) cap.appendChild(el('div', 'c', p.comment));
      c.appendChild(cap);
      c.onclick = function () { openViewer(i); };
      g.appendChild(c);
    });
    var n = Object.keys(sel).filter(function (k) { return l.some(function (p) { return p.id === k; }); }).length;
    $('sel-info').textContent = n ? n + '枚を選んでいます。書類には選んだ写真を使います。' : '写真の ○ を押すと選べます。書類には、選んだ写真（選ばなければ全部）を使います。';
    $('sel-all').textContent = n && n === l.length ? '選ぶのをやめる' : '全部選ぶ';
    $('sel-save').hidden = $('sel-del').hidden = !n;
  }
  // 小さい写真：ドライブの thumbnailLink。読めなければ写真そのものを読む
  var blobCache = {};
  function photoUrl(p) {
    if (blobCache[p.fileId]) return Promise.resolve(blobCache[p.fileId]);
    return api(G + '/' + p.fileId + '?alt=media', { raw: true }).then(function (res) { return res.blob(); }).then(function (b) { return (blobCache[p.fileId] = URL.createObjectURL(b)); });
  }
  function setThumb(im, p) {
    if (p.thumb && !blobCache[p.fileId]) { im.src = p.thumb; im.onerror = function () { im.onerror = null; photoUrl(p).then(function (u) { im.src = u; }, function () {}); }; }
    else photoUrl(p).then(function (u) { im.src = u; }, function () {});
  }
  function chosen() { var l = sitePhotos(cur), s = l.filter(function (p) { return sel[p.id]; }); return s.length ? s : l; }
  $('sel-all').onclick = function () {
    var l = sitePhotos(cur), all = l.every(function (p) { return sel[p.id]; });
    l.forEach(function (p) { if (all) delete sel[p.id]; else sel[p.id] = 1; }); renderGrid();
  };
  $('sel-save').onclick = function () {
    var l = sitePhotos(cur).filter(function (p) { return sel[p.id]; });
    show(l.length + '枚を保存しています…', 'stay');
    l.reduce(function (pr, p, i) {
      return pr.then(function () {
        return photoUrl(p).then(function (u) {
          var a = document.createElement('a'); a.href = u; a.download = (p.shot || '').replace(/[-:]/g, '').replace(' ', '_') + '_' + safeName(cur) + '_' + (i + 1) + '.jpg';
          document.body.appendChild(a); a.click(); a.remove();
          return new Promise(function (ok) { setTimeout(ok, 300); });
        });
      });
    }, Promise.resolve()).then(function () { show(l.length + '枚をパソコンの「ダウンロード」に保存しました。', 'good'); }, function (e) { show(e.message, 'err'); });
  };
  $('sel-del').onclick = function () {
    var l = sitePhotos(cur).filter(function (p) { return sel[p.id]; });
    if (!confirm(l.length + '枚の写真をドライブから消しますか？\nドライブのゴミ箱に入り、30日たつと完全に消えます（それまでは戻せます）。\n携帯の中の写真は消えません。')) return;
    Promise.all(l.map(function (p) { return api(G + '/' + p.fileId + '?fields=id', jsonOpt('PATCH', { trashed: true })); })).then(function () {
      var ids = {}; l.forEach(function (p) { ids[p.fileId] = 1; });
      photos = photos.filter(function (p) { return !ids[p.fileId]; }); sel = {};
      renderSites(); renderGrid(); show(l.length + '枚をドライブのゴミ箱に入れました。', 'good');
    }, function (e) { show(e.message, 'err'); });
  };
  // 現場のコメント：書くと少し待って保存
  var noteTimer;
  $('site-note').addEventListener('input', function () {
    clearTimeout(noteTimer); var s = cur, v = $('site-note').value;
    noteTimer = setTimeout(function () { infos[s] = infos[s] || {}; infos[s].note = v; saveInfo(s).then(function () { show('現場のコメントを保存しました。', 'good'); }, function (e) { show(e.message, 'err'); }); }, 1200);
  });

  // パソコンの写真を追加（携帯と同じ形でドライブに入れる。携帯の「ドライブ受取」でも受け取れる）
  function loadImage(file) { return new Promise(function (ok, ng) { var u = URL.createObjectURL(file), im = new Image(); im.onload = function () { ok(im); }; im.onerror = ng; im.src = u; }); }
  function shrink(im, max, qual) {
    var w = im.naturalWidth, h = im.naturalHeight, k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', qual); });
  }
  $('add-file').onchange = function () {
    var files = Array.prototype.slice.call(this.files || []); this.value = '';
    if (!files.length || !cur) return;
    var site = cur, who = store.get('email') || 'パソコン', done = 0;
    show(files.length + '枚をドライブに入れています…', 'stay');
    siteFolder(site).then(function (fid) {
      return files.reduce(function (pr, file) {
        return pr.then(function () {
          return loadImage(file).then(function (im) { return shrink(im, 1600, 0.85); }).then(function (blob) {
            var shot = file.lastModified ? fmt(new Date(file.lastModified)) : now(), id = newKey();
            var d = { id: id, site: site, employee: who, shot: shot, created: now(), comment: '', note: noteOf(site) };
            var meta = { name: shot.replace(/[-:]/g, '').replace(' ', '_') + '_' + safeName(site) + '.jpg', parents: [fid], mimeType: 'image/jpeg', description: JSON.stringify(d), appProperties: { genba: 'v1', rid: id } };
            var bd = 'genba' + id;
            return api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,parents,thumbnailLink,description,appProperties', {
              method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + bd },
              body: new Blob(['--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + bd + '\r\nContent-Type: image/jpeg\r\n\r\n', blob, '\r\n--' + bd + '--\r\n'])
            }).then(function (f) { var p = parseDesc(f); blobCache[p.fileId] = URL.createObjectURL(blob); photos.push(p); done++; });
          });
        });
      }, Promise.resolve());
    }).then(function () { renderSites(); renderGrid(); show(done + '枚を「' + site + '」に入れました。', 'good'); }, function (e) { renderGrid(); show((done ? done + '枚は入りました。' : '') + (e.message || '写真を入れられませんでした。'), 'err'); });
  };

  // ---------- 写真を大きく見る ----------
  var vIdx = -1, vTimer;
  function openViewer(i) { vIdx = i; $('viewer').hidden = false; showViewer(); }
  function showViewer() {
    var p = shown[vIdx]; if (!p) return closeViewer();
    $('v-pos').textContent = (vIdx + 1) + ' / ' + shown.length;
    $('v-prev').disabled = vIdx <= 0; $('v-next').disabled = vIdx >= shown.length - 1;
    var im = $('v-img'); im.src = p.thumb || ''; photoUrl(p).then(function (u) { if (shown[vIdx] === p) im.src = u; }, function () {});
    $('v-meta').innerHTML = '<b>' + esc(p.site) + '</b><br>撮影日時：' + esc(p.shot) + '<br>撮影者：' + esc(p.employee) + (p.from ? '<br>' + esc(p.from) + ' さんから受け取り' : '');
    $('v-comment').value = p.comment;
  }
  function saveViewerComment() {
    clearTimeout(vTimer);
    var p = shown[vIdx]; if (!p) return Promise.resolve();
    var v = $('v-comment').value.slice(0, 2000); if (v === p.comment) return Promise.resolve();
    p.comment = v; p.desc.comment = v;
    return api(G + '/' + p.fileId + '?fields=id', jsonOpt('PATCH', { description: JSON.stringify(p.desc) })).then(function () { show('コメントを保存しました。', 'good'); }, function (e) { show(e.message, 'err'); });
  }
  function closeViewer() { saveViewerComment(); $('viewer').hidden = true; vIdx = -1; renderGrid(); }
  $('v-comment').addEventListener('input', function () { clearTimeout(vTimer); vTimer = setTimeout(saveViewerComment, 1000); });
  $('v-close').onclick = closeViewer;
  $('v-prev').onclick = function () { saveViewerComment(); if (vIdx > 0) { vIdx--; showViewer(); } };
  $('v-next').onclick = function () { saveViewerComment(); if (vIdx < shown.length - 1) { vIdx++; showViewer(); } };
  document.addEventListener('keydown', function (e) {
    if ($('viewer').hidden || e.target === $('v-comment')) { if (e.key === 'Escape') { if (!$('viewer').hidden) closeViewer(); else if (!$('docform').hidden) $('docform').hidden = true; } return; }
    if (e.key === 'ArrowLeft') $('v-prev').click(); else if (e.key === 'ArrowRight') $('v-next').click(); else if (e.key === 'Escape') closeViewer();
  });

  // ---------- 書類 ----------
  // 入力欄：[キー, 見出し, 種類（text / area / date）, 初めの値を作る関数]
  var DOCS = {
    daicho: { title: '工事写真台帳', fields: [
      ['koji', '工事名', 'text', function (s) { return s; }],
      ['basho', '工事場所', 'text'],
      ['hacchu', '発注者', 'text'],
      ['kikan', '工期', 'text'],
      ['sakusei', '作成者', 'text', function () { return store.get('tanto') || ''; }]
    ], note: '1ページに写真3枚。写真ごとに撮影日・撮影者・コメント（説明）を載せます。' },
    teian: { title: '提案書', fields: [
      ['atena', 'お客様名', 'text', function (s) { return s.replace(/様?邸.*$/, '').replace(/[\s　].*$/, '').replace(/様$/, ''); }],
      ['kenmei', '件名', 'text', function (s) { return s + ' のご提案'; }],
      ['genjo', '現在の状況', 'area'],
      ['naiyo', 'ご提案の内容', 'area'],
      ['kingaku', '概算金額', 'text'],
      ['kikan', '工事の期間', 'text'],
      ['yuko', '有効期限', 'text'],
      ['biko', '備考', 'area'],
      ['tanto', '担当者', 'text', function () { return store.get('tanto') || ''; }]
    ], note: '1ページ目に提案の内容、写真（最大4枚）とコメントを載せます。空欄の項目は書類に出しません。' },
    shiji: { title: '作業指示書', fields: [
      ['koji', '工事名', 'text', function (s) { return s; }],
      ['kyaku', 'お客様名', 'text'],
      ['basho', '現場の住所', 'text'],
      ['bi', '作業日・時間', 'text'],
      ['sagyosha', '作業者', 'text'],
      ['shijisha', '指示者', 'text', function () { return store.get('tanto') || ''; }],
      ['naiyo', '作業の内容', 'area'],
      ['chui', '注意事項', 'area'],
      ['zairyo', '材料・持ち物', 'area'],
      ['renraku', '連絡先・その他', 'area']
    ], note: '写真（最大4枚）とコメントを載せます。下に指示者・作業者の確認欄と完了日の欄が付きます。' }
  };
  var curDoc = '';
  function openDoc(kind) {
    if (!cur) return;
    curDoc = kind; var d = DOCS[kind], saved = ((infos[cur] || {}).docs || {})[kind] || {};
    $('d-title').textContent = d.title + '　―　' + cur;
    var box = $('d-fields'); box.innerHTML = '';
    var p = el('p', 'note', d.note + '　書いた内容は現場のフォルダに保存し、次に開いたときも残ります。'); box.appendChild(p);
    d.fields.forEach(function (f) {
      var lb = el('label', '', f[1]); lb.htmlFor = 'df-' + f[0]; box.appendChild(lb);
      var inp = f[2] === 'area' ? el('textarea') : el('input'); inp.id = 'df-' + f[0];
      inp.value = saved[f[0]] != null ? saved[f[0]] : (f[3] ? f[3](cur) : '');
      box.appendChild(inp);
    });
    var n = chosen().length, all = sitePhotos(cur).length;
    $('d-info').textContent = '使う写真：' + (n === all ? '全部 ' : '選んだ ') + n + '枚' + (kind !== 'daicho' && n > 4 ? '（書類には最初の4枚）' : '');
    $('docform').hidden = false;
    var first = box.querySelector('input,textarea'); if (first) first.focus();
  }
  Array.prototype.forEach.call(document.querySelectorAll('.doc'), function (b) { b.onclick = function () { openDoc(b.dataset.doc); }; });
  $('d-close').onclick = function () { $('docform').hidden = true; };
  $('d-print').onclick = function () {
    var d = DOCS[curDoc], v = {};
    d.fields.forEach(function (f) { v[f[0]] = $('df-' + f[0]).value.trim(); });
    if (v.sakusei || v.tanto || v.shijisha) store.set('tanto', v.sakusei || v.tanto || v.shijisha);
    infos[cur] = infos[cur] || {}; infos[cur].docs = infos[cur].docs || {}; infos[cur].docs[curDoc] = v;
    var site = cur, kind = curDoc, list = chosen();
    if (kind !== 'daicho') list = list.slice(0, 4);
    if (kind === 'daicho' && !list.length) { show('この現場には写真がありません。', 'err'); return; }
    // ポップアップを止められないよう、押したその場で新しい画面を開く
    var w = window.open('', '_blank');
    if (!w) { show('新しい画面を開けませんでした。ブラウザのポップアップを許可してください。', 'err'); return; }
    w.document.write('<p style="font-family:sans-serif;padding:20px">書類を作っています…</p>');
    saveInfo(site).catch(function () {});
    show('写真を読んでいます…', 'stay');
    Promise.all(list.map(function (p) { return photoUrl(p).then(toDataUrl).catch(function () { return ''; }); })).then(function (imgs) {
      var html = DOC_HTML[kind](site, v, list, imgs);
      w.document.open(); w.document.write(html); w.document.close();
      hideMsg(); $('docform').hidden = true;
    }, function (e) { show(e.message, 'err'); });
  };
  function toDataUrl(u) { return fetch(u).then(function (r) { return r.blob(); }).then(function (b) { return new Promise(function (ok, ng) { var fr = new FileReader(); fr.onload = function () { ok(fr.result); }; fr.onerror = ng; fr.readAsDataURL(b); }); }); }

  // 書類の HTML（A4 縦。印刷の画面で「PDF に保存」も選べる）
  var DOC_CSS = '@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{margin:0;font-family:"Yu Gothic","Meiryo",sans-serif;color:#111;font-size:10.5pt}' +
    'h1{font-size:18pt;text-align:center;letter-spacing:.3em;margin:0 0 4mm}table{border-collapse:collapse;width:100%}th,td{border:1px solid #555;padding:2mm 2.5mm;vertical-align:top;text-align:left}' +
    'th{background:#eef2f7;font-weight:700;white-space:nowrap;width:28mm}.page{page-break-after:always;break-after:page}.page:last-child{page-break-after:auto;break-after:auto}' +
    '.co{text-align:right;margin-top:2mm}.small{font-size:9pt;color:#444}.bar{display:flex;gap:10px;justify-content:center;padding:10px;background:#f3f6fa;border-bottom:1px solid #ccd}' +
    '.bar button{font:inherit;font-size:12pt;padding:6px 18px;cursor:pointer}@media print{.bar{display:none}}' +
    '.photos{display:grid;grid-template-columns:1fr 1fr;gap:4mm;margin-top:4mm}.photos figure{margin:0;border:1px solid #888}.photos img{width:100%;height:58mm;object-fit:contain;background:#f4f4f4;display:block}' +
    '.photos figcaption{padding:1.5mm 2mm;font-size:9pt;min-height:8mm;white-space:pre-wrap}@media screen{.page{max-width:186mm;margin:0 auto;padding:6mm 0 10mm}}.sign td{height:18mm;text-align:center;vertical-align:bottom;font-size:9pt;color:#555}';
  function docPage(title, body) {
    return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + DOC_CSS + '</style></head><body>' +
      '<div class="bar"><button onclick="print()">🖨 印刷する・PDF に保存する</button><span style="align-self:center;color:#555">印刷の画面で「送信先」を「PDF に保存」にすると PDF になります</span></div>' + body + '</body></html>';
  }
  function rows(v, keys) { return keys.filter(function (k) { return v[k[0]]; }).map(function (k) { return '<tr><th>' + esc(k[1]) + '</th><td>' + br(v[k[0]]) + '</td></tr>'; }).join(''); }
  function photoGrid(list, imgs) {
    if (!list.length) return '';
    return '<div class="photos">' + list.map(function (p, i) { return '<figure>' + (imgs[i] ? '<img src="' + imgs[i] + '">' : '<div style="height:58mm"></div>') + '<figcaption>' + esc(jpDate(p.shot)) + (p.comment ? '　' + br(p.comment) : '') + '</figcaption></figure>'; }).join('') + '</div>';
  }
  var DOC_HTML = {
    daicho: function (site, v, list, imgs) {
      var pages = [], per = 3, total = Math.ceil(list.length / per);
      for (var pg = 0; pg < total; pg++) {
        var head = '<h1>工事写真台帳</h1><table style="margin-bottom:3mm"><tr><th>工事名</th><td>' + esc(v.koji || site) + '</td><th>頁</th><td style="width:22mm;text-align:center">' + (pg + 1) + ' / ' + total + '</td></tr>' +
          (v.basho || v.hacchu ? '<tr><th>工事場所</th><td>' + esc(v.basho) + '</td><th>発注者</th><td>' + esc(v.hacchu) + '</td></tr>' : '') +
          (v.kikan || v.sakusei ? '<tr><th>工期</th><td>' + esc(v.kikan) + '</td><th>作成者</th><td>' + esc(v.sakusei) + '</td></tr>' : '') + '</table>';
        var body = list.slice(pg * per, pg * per + per).map(function (p, k) {
          var i = pg * per + k;
          return '<table style="margin-bottom:3mm"><tr><td style="width:62%;height:74mm;padding:1.5mm;text-align:center;vertical-align:middle">' + (imgs[i] ? '<img src="' + imgs[i] + '" style="max-width:100%;max-height:71mm">' : '') + '</td>' +
            '<td style="padding:0"><table style="height:100%"><tr><th style="width:18mm">番号</th><td>' + (i + 1) + '</td></tr><tr><th>撮影日</th><td>' + esc(jpDate(p.shot)) + '</td></tr><tr><th>撮影者</th><td>' + esc(p.employee) + '</td></tr>' +
            '<tr><th>説明</th><td style="height:44mm;white-space:pre-wrap">' + esc(p.comment) + '</td></tr></table></td></tr></table>';
        }).join('');
        pages.push('<div class="page">' + head + body + '<div class="co small">' + COMPANY + '</div></div>');
      }
      return docPage('工事写真台帳_' + site, pages.join(''));
    },
    teian: function (site, v, list, imgs) {
      var b = '<div class="page"><div style="text-align:right">' + today() + '</div>' +
        '<div style="font-size:14pt;border-bottom:1px solid #333;display:inline-block;min-width:80mm;margin:2mm 0 6mm">' + esc(v.atena) + '　様</div>' +
        '<h1>ご　提　案　書</h1><div class="co"><b>' + COMPANY + '</b>' + (v.tanto ? '<br>担当：' + esc(v.tanto) : '') + '</div>' +
        '<p>平素より格別のお引き立てを賜り、誠にありがとうございます。下記のとおりご提案申し上げます。</p>' +
        '<table>' + rows(v, [['kenmei', '件名'], ['genjo', '現在の状況'], ['naiyo', 'ご提案の内容'], ['kingaku', '概算金額'], ['kikan', '工事の期間'], ['yuko', '有効期限'], ['biko', '備考']]) + '</table>' +
        (list.length ? '<div style="margin-top:4mm;font-weight:700">現場の写真</div>' + photoGrid(list, imgs) : '') + '</div>';
      return docPage('提案書_' + site, b);
    },
    shiji: function (site, v, list, imgs) {
      var b = '<div class="page"><div style="display:flex;justify-content:space-between"><span>発行日：' + today() + '</span><span>' + COMPANY + '</span></div>' +
        '<h1 style="margin-top:3mm">作業指示書</h1>' +
        '<table>' + rows(v, [['koji', '工事名'], ['kyaku', 'お客様名'], ['basho', '現場の住所'], ['bi', '作業日・時間'], ['sagyosha', '作業者'], ['shijisha', '指示者'], ['naiyo', '作業の内容'], ['chui', '注意事項'], ['zairyo', '材料・持ち物'], ['renraku', '連絡先・その他']]) + '</table>' +
        photoGrid(list, imgs) +
        '<table class="sign" style="margin-top:4mm"><tr><th style="text-align:center;width:auto">指示者 確認</th><th style="text-align:center;width:auto">作業者 確認</th><th style="text-align:center;width:auto">完了日</th></tr><tr><td></td><td></td><td>　　年　　月　　日</td></tr></table></div>';
      return docPage('作業指示書_' + site, b);
    }
  };

  // ---------- 起動 ----------
  function whoAmI() {
    return api('https://www.googleapis.com/oauth2/v3/userinfo').then(function (u) { if (u.email) { store.set('email', u.email); $('who').textContent = u.email; } }, function () {});
  }
  function afterLogin() {
    $('login').textContent = '別のアカウント'; $('reload').hidden = false;
    $('who').textContent = store.get('email') || 'ログイン済み';
    whoAmI(); return loadAll();
  }
  $('login').onclick = function () {
    if (hasToken() && $('login').textContent === '別のアカウント') { token = null; tokenExp = 0; store.del('token'); store.del('email'); store.del('ok'); }
    getToken(true).then(afterLogin, function (e) { show(e.message, 'err'); });
  };
  $('reload').onclick = function () { loadAll(); };
  if (hasToken()) afterLogin();
})();
