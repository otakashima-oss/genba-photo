/* 現場クン パソコン版（版40：写真をコピーして Excel・Word に貼り付け。版39：写真をつかんでほかのアプリへ持っていくとコピー、現場のコメント・写真のコメントの欄を全部の行が見える高さに。版38：アプリのデータをパソコンのフォルダにコピー・移動、台帳の用紙・枚数の欄を見やすく。版37：現場名の変更・台帳の用紙と枚数）
   - Google ドライブの「現場クン（アプリ）」フォルダの中に、現場ごとのフォルダを作って写真を分ける（携帯は今までどおり、この親フォルダに送る）
   - 携帯の「ドライブ受取」は appProperties（genba=v1）で探すので、フォルダを分けても受け取れる
   - 現場の一覧・写真・コメントの直し・現場のコメント・選ぶ・保存・消す・新しい現場・パソコンから写真を追加
   - 書類：工事写真台帳・提案書・作業指示書（印刷の画面から、印刷か PDF 保存）。入力した内容は、現場のフォルダの「現場の情報.json」に保存
   許可は drive.file（このアプリが作ったファイルだけ）。携帯と同じクライアント ID なので、携帯が送った写真も扱える */
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var DRIVE = 'https://www.googleapis.com/auth/drive.file';
  var SCOPE = DRIVE + ' email';
  var ROOT_NAME = '現場クン（アプリ）';
  var FOLDER_MIME = 'application/vnd.google-apps.folder';
  var INFO_NAME = '現場の情報.json';
  var COMPANY = '髙嶋電気工事株式会社';
  var G = 'https://www.googleapis.com/drive/v3/files';
  var store = {
    get: function (k) { try { return JSON.parse(localStorage.getItem('pc_' + k)); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('pc_' + k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('pc_' + k); } catch (e) {} }
  };
  // Google Cloud のプロジェクト（クライアント ID）が変わったら、前のログイン（前のプロジェクトの許可）を捨てる（版36）
  (function () {
    var cid = window.GOOGLE_CLIENT_ID || '', prev = store.get('cid') || (store.get('ok') || store.get('token') ? '363839598685-k1f388ic9e3m2e4u53vtr3edsdpmmrmt.apps.googleusercontent.com' : '');
    if (!cid) return;
    store.set('cid', cid);
    if (prev && prev !== cid) { store.del('token'); store.del('ok'); }
  })();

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
    return { fileId: f.id, name: f.name || '', id: d.id || (f.appProperties && f.appProperties.rid) || f.id, site: d.site || '現場名なし', employee: d.employee || '', shot: d.shot || '', created: d.created || '', comment: d.comment || '', note: d.note || '', from: d.from || '', thumb: f.thumbnailLink || '', parents: f.parents || [], desc: d };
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
    var body;
    return siteFolder(site).then(function (fid) {
      var f = folders[site];
      return (f.infoId ? api(G + '/' + f.infoId + '?alt=media').catch(function () { return {}; }) : Promise.resolve({})).then(function (rj) {
        var cur = infos[site] = infos[site] || {};
        if (rj && (Number(rj.noteAt) || 0) > (Number(cur.noteAt) || 0)) { cur.note = rj.note; cur.noteAt = rj.noteAt; }
        body = JSON.stringify(cur); return fid;
      });
    }).then(function (fid) {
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
  function loadAll(quiet) {
    if (loading) return Promise.resolve(); loading = true;
    if (!quiet) show('ドライブを読んでいます…', 'stay');
    return findRoot().then(function (id) {
      root = id;
      return listAll("appProperties has { key='genbaSite' and value='1' } and trashed=false", 'id,name,description');
    }).then(function (fl) {
      folders = {};
      fl.forEach(function (f) { var s = f.description || f.name; if (!folders[s]) folders[s] = { id: f.id, infoId: '' }; });
      return listAll("appProperties has { key='genba' and value='v1' } and trashed=false", 'id,name,description,appProperties,parents,thumbnailLink');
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

  // ---------- 現場名を変える（版37） ----------
  // 写真の説明（description の site と siteAt）・ファイル名・現場のフォルダの名前を直す。携帯は次の同期で新しい名前を取り込む。
  // 新しい名前の現場がもうあれば1つにまとめる：写真と書類をそちらのフォルダへ移し、現場のコメントは両方を残す
  function renameFile(name, from, to) {
    var a = '_' + safeName(from) + '.jpg';
    return name && name.slice(-a.length) === a ? name.slice(0, -a.length) + '_' + safeName(to) + '.jpg' : name;
  }
  function renameSite(from) {
    var to = prompt('「' + from + '」の新しい現場名を入れてください。\n（この現場の写真・現場のコメント・ドライブの現場のフォルダも、新しい名前になります。携帯には次の同期で入ります）', from);
    if (to == null) return;
    to = to.trim().replace(/\s+/g, ' ');
    if (!to) { show('現場名が空です。名前は変えていません。', 'err'); return; }
    if (to === from) return;
    var exists = siteNames().indexOf(to) >= 0;
    if (exists && !confirm('「' + to + '」という現場は、もうあります。\n「' + from + '」の写真と書類を「' + to + '」に入れて、1つの現場にまとめますか？\n（現場のコメントは両方を残します）')) return;
    var at = Date.now(), list = sitePhotos(from), f = folders[from], t = folders[to];
    show('現場名を変えています…', 'stay');
    var p = Promise.resolve();
    if (f && !t) {
      p = api(G + '/' + f.id + '?fields=id', jsonOpt('PATCH', { name: safeName(to) || '現場名なし', description: to })).then(function () {
        folders[to] = f; delete folders[from];
        if (infos[from]) { infos[to] = infos[from]; delete infos[from]; }
      });
    } else if (f && t) {
      // 中身を新しい名前のフォルダへ（現場の情報.json は、コメントをまとめてから前のほうを消す）
      p = listAll("'" + f.id + "' in parents and trashed=false", 'id,appProperties').then(function (kids) {
        return kids.reduce(function (pr, k) {
          return pr.then(function () {
            if (k.appProperties && k.appProperties.genbaInfo) return api(G + '/' + k.id + '?fields=id', jsonOpt('PATCH', { trashed: true }));
            return api(G + '/' + k.id + '?addParents=' + t.id + '&removeParents=' + f.id + '&fields=id', { method: 'PATCH' });
          });
        }, Promise.resolve());
      }).then(function () {
        var a = infos[from] || {}, b = infos[to] = infos[to] || {};
        if (a.note) { b.note = !b.note ? a.note : (b.note.indexOf(a.note) < 0 ? b.note + '\n' + a.note : b.note); b.noteAt = at; }
        if (a.docs) { b.docs = b.docs || {}; Object.keys(a.docs).forEach(function (k) { if (!b.docs[k]) b.docs[k] = a.docs[k]; }); }
        delete infos[from];
        return api(G + '/' + f.id + '?fields=id', jsonOpt('PATCH', { trashed: true }));
      }).then(function () { delete folders[from]; return saveInfo(to); });
    }
    p.then(function () {
      return list.reduce(function (pr, ph) {
        return pr.then(function () {
          ph.desc.site = to; ph.desc.siteAt = at;
          var body = { description: JSON.stringify(ph.desc) }, nn = renameFile(ph.name, from, to); if (nn && nn !== ph.name) body.name = nn;
          return api(G + '/' + ph.fileId + '?fields=id', jsonOpt('PATCH', body)).then(function () { ph.site = to; if (body.name) ph.name = body.name; });
        });
      }, Promise.resolve());
    }).then(function () {
      if (cur === from) cur = to;
      renderSites(); openSite(to);
      show('現場名を「' + to + '」に変えました' + (exists ? '（「' + to + '」にまとめました）' : '') + '。携帯には次の同期で入ります。', 'good');
    }, function (e) { show((e && e.message) || '現場名を変えられませんでした。', 'err'); loadAll(true); });
  }
  $('s-rename').onclick = function () { if (cur) renameSite(cur); };

  // ---------- 現場の写真 ----------
  var sel = {}, shown = [];
  // コメント欄は、書いた行がすべて見える高さに広げる（スクロールさせない。版39）
  function fitText(t) { t.style.height = 'auto'; t.style.height = (t.scrollHeight + 2) + 'px'; }
  ['site-note', 'v-comment'].forEach(function (id) { $(id).addEventListener('input', function () { fitText(this); }); });
  window.addEventListener('resize', function () { fitText($('site-note')); if (!$('viewer').hidden) fitText($('v-comment')); });
  function openSite(s) {
    if (cur !== s) sel = {};
    cur = s; store.set('cur', s);
    $('welcome').hidden = true; $('site-view').hidden = false;
    $('s-name').textContent = s;
    var f = folders[s]; $('s-open').hidden = !f; if (f) $('s-open').href = 'https://drive.google.com/drive/folders/' + f.id;
    if (document.activeElement !== $('site-note')) $('site-note').value = noteOf(s);
    fitText($('site-note'));
    renderSites(); renderGrid();
  }
  function renderGrid() {
    var l = sitePhotos(cur), g = $('grid'); g.innerHTML = ''; shown = l;
    $('s-info').textContent = l.length + '枚' + (l.length ? '（' + shortDate(l[0].shot).split(' ')[0] + '〜' + shortDate(l[l.length - 1].shot).split(' ')[0] + '）' : '');
    if (!l.length) g.appendChild(el('div', 'empty', 'この現場の写真はまだありません。携帯から送るか、「📷 写真を追加」でパソコンの写真を入れてください。'));
    l.forEach(function (p, i) {
      var c = el('div', 'ph' + (sel[p.id] ? ' sel' : ''));
      var pic = el('div', 'pic'), im = el('img'); im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; im.draggable = false;
      setThumb(im, p); pic.appendChild(im); c.appendChild(pic);
      var chk = el('button', 'chk', sel[p.id] ? '✓' : ''); chk.type = 'button'; chk.title = '選ぶ';
      chk.onclick = function (e) { e.stopPropagation(); if (sel[p.id]) delete sel[p.id]; else sel[p.id] = 1; renderGrid(); };
      c.appendChild(chk);
      var cp = el('button', 'cpy', '📋 コピー'); cp.type = 'button'; cp.title = '写真をコピー（Excel・Word などで Ctrl+V で貼り付け）';
      cp.onclick = function (e) { e.stopPropagation(); copyPhoto(p); };
      c.appendChild(cp);
      var cap = el('div', 'cap'); cap.appendChild(el('div', 'd', (i + 1) + '．' + shortDate(p.shot) + (p.employee ? '　' + p.employee : '')));
      if (p.comment) cap.appendChild(el('div', 'c', p.comment));
      c.appendChild(cap);
      c.onclick = function () { openViewer(i); };
      dragOut(c, function () { return p; });
      g.appendChild(c);
    });
    var n = Object.keys(sel).filter(function (k) { return l.some(function (p) { return p.id === k; }); }).length;
    $('sel-info').textContent = n ? n + '枚を選んでいます。書類には選んだ写真を使います。' : '写真の ○ を押すと選べます。書類には、選んだ写真（選ばなければ全部）を使います。「📋 コピー」→ Excel・Word で Ctrl+V で写真を貼り付け。写真をつかんでエクスプローラーやデスクトップへ持っていくと、ファイルとしてコピーされます。';
    $('sel-all').textContent = n && n === l.length ? '選ぶのをやめる' : '全部選ぶ';
    $('sel-save').hidden = $('sel-del').hidden = !n;
  }
  // 写真をつかんで、ほかのアプリ（エクスプローラー・デスクトップ・Word・Excel など）へ持っていくと、写真のファイルが写る（版39）
  // Edge・Chrome の DownloadURL を使う。つかむ瞬間に写真がそろっている必要があるので、マウスを乗せたときに先に読んでおく
  function dragOut(elm, getP) {
    elm.draggable = true;
    elm.addEventListener('mouseenter', function () { var p = getP(); if (p) photoUrl(p).catch(function () {}); });
    elm.addEventListener('dragstart', function (e) {
      var p = getP(), u = p && blobCache[p.fileId];
      if (!u) { e.preventDefault(); show('写真を読み込んでいます。少し待ってから、もう一度つかんでください。'); if (p) photoUrl(p).catch(function () {}); return; }
      var name = photoFileName(p, p.site);
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData('DownloadURL', 'image/jpeg:' + name + ':' + u);
    });
  }
  // 写真をクリップボードへ（版40）。Excel・Word などには、引っぱるのではなく Ctrl+V で写真そのものを貼り付ける
  // クリップボードに入れられる画像は PNG だけなので、写真を PNG に直してから入れる
  function toPng(u) {
    return fetch(u).then(function (r) { return r.blob(); }).then(function (b) { return createImageBitmap(b); }).then(function (bm) {
      var c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; c.getContext('2d').drawImage(bm, 0, 0);
      return new Promise(function (ok, ng) { c.toBlob(function (x) { if (x) ok(x); else ng(new Error('写真を直せませんでした。')); }, 'image/png'); });
    });
  }
  function copyPhoto(p) {
    if (!p) return;
    if (!navigator.clipboard || !window.ClipboardItem) { show('このブラウザでは写真をコピーできません。Microsoft Edge か Google Chrome で開いてください。', 'err'); return; }
    show('写真をコピーしています…', 'stay');
    // 押した直後に書き込みを始める（写真の読み込みを待ってからだと、ブラウザに断られるため）
    navigator.clipboard.write([new ClipboardItem({ 'image/png': photoUrl(p).then(toPng) })]).then(function () {
      show('写真をコピーしました。Excel・Word などで、貼り付けたい場所を選んで Ctrl+V を押してください。', 'good');
    }, function (e) { show('写真をコピーできませんでした。' + ((e && e.message) ? '（' + e.message + '）' : ''), 'err'); });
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
  // ---------- パソコンにコピー・移動（版38） ----------
  // 選んだフォルダの中に「現場名」のフォルダを作り、写真・写真の一覧.csv・現場のコメント.txt・ドライブに保存した書類（PDF）を入れる。
  // 移動：パソコンに入れ終わった写真をドライブのゴミ箱へ（携帯も次の同期で消える）。現場の写真を全部移したら、現場のフォルダもゴミ箱へ
  function dirName(s) { return String(s || '現場名なし').replace(/[\\\/:*?"<>|\r\n\t]/g, '_').replace(/[\s.]+$/, '').trim().slice(0, 80) || '現場名なし'; }
  function photoFileName(p, site) { return ((p.shot || '').replace(/[-:]/g, '').replace(' ', '_') || 'nodate') + '_' + safeName(site) + '_' + String(p.id).slice(-6) + '.jpg'; }
  function hasFile(dir, name) { return dir.getFileHandle(name).then(function () { return true; }, function () { return false; }); }
  function writeFile(dir, name, data) {
    return dir.getFileHandle(name, { create: true }).then(function (h) { return h.createWritable(); })
      .then(function (w) { return w.write(data).then(function () { return w.close(); }); });
  }
  function driveBlob(fileId) { return api(G + '/' + fileId + '?alt=media', { raw: true }).then(function (r) { return r.blob(); }); }
  function csvCell(s) { s = String(s == null ? '' : s); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function csvParse(t) {
    var rows = [], row = [], f = '', i = 0, inq = false;
    for (; i < t.length; i++) {
      var c = t[i];
      if (inq) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else inq = false; } else f += c; }
      else if (c === '"') inq = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows;
  }
  var CSV_NAME = '写真の一覧.csv', CSV_HEAD = ['ファイル名', '撮影日時', '撮影者', 'コメント'];
  // 一覧は、前に入れた分を残して、今回の写真を足す（同じファイル名は今回の内容で）
  function writeCsv(dir, rows) {
    return dir.getFileHandle(CSV_NAME).then(function (h) { return h.getFile(); }).then(function (f) { return f.text(); }, function () { return ''; }).then(function (t) {
      var old = csvParse(t.replace(/^﻿/, '')).slice(1).filter(function (r) { return r[0]; }), mine = {};
      rows.forEach(function (r) { mine[r[0]] = 1; });
      var all = old.filter(function (r) { return !mine[r[0]]; }).concat(rows).sort(function (a, b) { return (a[1] + a[0]).localeCompare(b[1] + b[0]); });
      var text = '﻿' + [CSV_HEAD].concat(all).map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
      return writeFile(dir, CSV_NAME, new Blob([text], { type: 'text/csv' }));
    });
  }
  function expTargets() {
    var what = (document.querySelector('input[name="x-what"]:checked') || {}).value;
    if (what === 'all') return siteNames().map(function (s) { return { site: s, list: sitePhotos(s), whole: true }; });
    if (what === 'sel') return [{ site: cur, list: sitePhotos(cur).filter(function (p) { return sel[p.id]; }), whole: false }];
    return [{ site: cur, list: sitePhotos(cur), whole: true }];
  }
  function openExport() {
    if (!cur) return;
    var l = sitePhotos(cur), n = l.filter(function (p) { return sel[p.id]; }).length, sites = siteNames();
    $('x-sel').disabled = !n; $('x-sel-t').textContent = n ? 'この現場の選んだ写真（' + n + '枚）' : 'この現場の選んだ写真（写真の ○ で選んでから）';
    $('x-site-t').textContent = 'この現場の写真を全部（「' + cur + '」' + l.length + '枚）';
    $('x-all-t').textContent = '全部の現場（' + sites.length + '現場・' + photos.length + '枚）';
    (n ? $('x-sel') : document.querySelector('input[name="x-what"][value="site"]')).checked = true;
    document.querySelector('input[name="x-how"][value="copy"]').checked = true;
    $('x-go').disabled = false; $('x-close').disabled = false;
    $('exp').hidden = false;
  }
  $('s-export').onclick = openExport;
  $('x-close').onclick = function () { $('exp').hidden = true; };
  $('x-go').onclick = function () {
    if (!window.showDirectoryPicker) { show('このブラウザではパソコンのフォルダを選べません。Microsoft Edge か Google Chrome で開いてください。', 'err'); return; }
    var targets = expTargets().filter(function (t) { return t.list.length || t.whole; }), move = (document.querySelector('input[name="x-how"]:checked') || {}).value === 'move';
    var total = targets.reduce(function (a, t) { return a + t.list.length; }, 0);
    if (!total && !targets.length) { show('写真がありません。', 'err'); return; }
    if (move && !confirm(total + '枚の写真をパソコンに移します。\n\nパソコンに入れ終わった写真は、ドライブのゴミ箱に入れます（30日のあいだは戻せます）。\n携帯の「現場クン」からも、次の同期で消えます。\n' + (targets.some(function (t) { return t.whole; }) ? '現場の写真を全部移したときは、現場のフォルダ（現場のコメント・保存した書類）もゴミ箱に入れます。\n' : '') + '\nよろしいですか？')) return;
    window.showDirectoryPicker({ id: 'genba-export', mode: 'readwrite', startIn: 'documents' }).then(function (rootDir) {
      $('x-go').disabled = true; $('x-close').disabled = true;
      var done = 0, skip = 0, fail = 0, moved = 0, docs = 0, goneSites = [];
      function step() { show((move ? '移しています' : 'コピーしています') + '…　' + (done + skip + fail) + ' / ' + total + '枚', 'stay'); }
      step();
      return targets.reduce(function (pr, t) {
        return pr.then(function () {
          var dir, ok = [], rows = [];
          return rootDir.getDirectoryHandle(dirName(t.site), { create: true }).then(function (d) {
            dir = d;
            return t.list.reduce(function (pp, p) {
              return pp.then(function () {
                var name = photoFileName(p, t.site);
                return hasFile(dir, name).then(function (has) {
                  if (has) { skip++; return; }
                  return driveBlob(p.fileId).then(function (b) { return writeFile(dir, name, b); }).then(function () { done++; });
                }).then(function () { ok.push(p); rows.push([name, p.shot, p.employee, p.comment]); }, function () { fail++; }).then(step);
              });
            }, Promise.resolve());
          }).then(function () {
            if (rows.length) return writeCsv(dir, rows);
          }).then(function () {
            var note = noteOf(t.site);
            if (note) return writeFile(dir, '現場のコメント.txt', new Blob(['﻿' + note.replace(/\r?\n/g, '\r\n')], { type: 'text/plain' }));
          }).then(function () {
            // ドライブの現場のフォルダに保存した書類（PDF など）
            var f = folders[t.site]; if (!t.whole || !f) return;
            return listAll("'" + f.id + "' in parents and trashed=false", 'id,name,mimeType,appProperties').then(function (kids) {
              return kids.filter(function (k) { var ap = k.appProperties || {}; return !ap.genba && !ap.genbaInfo && k.mimeType.indexOf('application/vnd.google-apps') !== 0; }).reduce(function (pp, k) {
                return pp.then(function () {
                  var nm = dirName(k.name);
                  return hasFile(dir, nm).then(function (has) { if (!has) return driveBlob(k.id).then(function (b) { return writeFile(dir, nm, b); }).then(function () { docs++; }); });
                });
              }, Promise.resolve());
            });
          }).then(function () {
            if (!move) return;
            // パソコンに入った写真だけをゴミ箱へ
            return ok.reduce(function (pp, p) {
              return pp.then(function () { return api(G + '/' + p.fileId + '?fields=id', jsonOpt('PATCH', { trashed: true })).then(function () { moved++; photos = photos.filter(function (x) { return x !== p; }); delete sel[p.id]; }); });
            }, Promise.resolve()).then(function () {
              var f = folders[t.site];
              if (!t.whole || ok.length !== t.list.length || sitePhotos(t.site).length || !f) return;
              return api(G + '/' + f.id + '?fields=id', jsonOpt('PATCH', { trashed: true })).then(function () { delete folders[t.site]; delete infos[t.site]; goneSites.push(t.site); });
            });
          });
        });
      }, Promise.resolve()).then(function () {
        $('exp').hidden = true;
        if (goneSites.indexOf(cur) >= 0 || (cur && !siteNames().some(function (s) { return s === cur; }))) { cur = ''; store.del('cur'); $('site-view').hidden = true; $('welcome').hidden = false; }
        renderSites(); if (cur) renderGrid();
        var msg = '選んだフォルダ「' + rootDir.name + '」に' + (move ? '移しました' : 'コピーしました') + '：写真 ' + done + '枚' + (skip ? '（' + skip + '枚はもう入っていたので、そのまま）' : '') + (docs ? '・書類 ' + docs + '件' : '') + '。';
        if (move) msg += 'ドライブのゴミ箱に入れた写真 ' + moved + '枚' + (goneSites.length ? '・現場 ' + goneSites.length + 'か所' : '') + '。';
        if (fail) msg += fail + '枚は読めなかったので、ドライブに残しています。もう一度お試しください。';
        show(msg, fail ? 'err' : 'stay');
      });
    }, function (e) {
      if (e && e.name === 'AbortError') return; // フォルダを選ぶのをやめた
      throw e;
    }).catch(function (e) {
      $('x-go').disabled = false; $('x-close').disabled = false;
      show(e && e.name === 'NotAllowedError' ? 'そのフォルダには書き込めません。「ドキュメント」の中などに新しいフォルダを作って、それを選んでください。' : ((e && e.message) || 'パソコンに保存できませんでした。'), 'err');
      renderSites(); if (cur) renderGrid();
    });
  };

  // 現場のコメント：書くと少し待って保存
  var noteTimer;
  $('site-note').addEventListener('input', function () {
    clearTimeout(noteTimer); var s = cur, v = $('site-note').value;
    noteTimer = setTimeout(function () { infos[s] = infos[s] || {}; infos[s].note = v; infos[s].noteAt = Date.now(); saveInfo(s).then(function () { show('現場のコメントを保存しました。', 'good'); }, function (e) { show(e.message, 'err'); }); }, 1200);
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
    $('v-comment').value = p.comment; fitText($('v-comment'));
  }
  function saveViewerComment() {
    clearTimeout(vTimer);
    var p = shown[vIdx]; if (!p) return Promise.resolve();
    var v = $('v-comment').value.slice(0, 2000); if (v === p.comment) return Promise.resolve();
    p.comment = v; p.desc.comment = v; p.desc.commentAt = Date.now(); // 後から直したほうを残す（版31）
    return api(G + '/' + p.fileId + '?fields=id', jsonOpt('PATCH', { description: JSON.stringify(p.desc) })).then(function () { show('コメントを保存しました。', 'good'); }, function (e) { show(e.message, 'err'); });
  }
  function closeViewer() { saveViewerComment(); $('viewer').hidden = true; vIdx = -1; renderGrid(); }
  $('v-comment').addEventListener('input', function () { clearTimeout(vTimer); vTimer = setTimeout(saveViewerComment, 1000); });
  $('v-close').onclick = closeViewer;
  $('v-copy').onclick = function () { copyPhoto(shown[vIdx]); };
  $('v-img').draggable = false; dragOut(document.querySelector('#viewer .big'), function () { return shown[vIdx]; });
  $('v-prev').onclick = function () { saveViewerComment(); if (vIdx > 0) { vIdx--; showViewer(); } };
  $('v-next').onclick = function () { saveViewerComment(); if (vIdx < shown.length - 1) { vIdx++; showViewer(); } };
  document.addEventListener('keydown', function (e) {
    if ($('viewer').hidden || e.target === $('v-comment')) { if (e.key === 'Escape') { if (!$('viewer').hidden) closeViewer(); else if (!$('doced').hidden) $('d-close').click(); } return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C') && !String(window.getSelection())) { e.preventDefault(); copyPhoto(shown[vIdx]); return; }
    if (e.key === 'ArrowLeft') $('v-prev').click(); else if (e.key === 'ArrowRight') $('v-next').click(); else if (e.key === 'Escape') closeViewer();
  });

  // ---------- 書類（版27：書類をそのまま表示して、欄をクリックして直す → 印刷・保存） ----------
  // 書き直した内容は infos[現場].docs[種類] に { 欄のキー: 文字 } で残す（写真の説明は c_<写真id>）
  var DOC_TITLE = { daicho: '工事写真台帳', teian: '提案書', shiji: '作業指示書' };
  var PDF_LIB = 'https://cdn.jsdelivr.net/npm/html2pdf.js@0.10.2/dist/html2pdf.bundle.min.js';
  var curDoc = '', docSite = '', docList = [], docV = {}, docImgs = [], optDirty = false;
  // 工事写真台帳の用紙と1ページの枚数（版37）。提案書・作業指示書は A4 縦のまま
  var PAPERS = {
    a4p: { w: 210, h: 297, css: 'A4 portrait', fmt: 'a4', o: 'portrait' },
    a4l: { w: 297, h: 210, css: 'A4 landscape', fmt: 'a4', o: 'landscape' },
    a3p: { w: 297, h: 420, css: 'A3 portrait', fmt: 'a3', o: 'portrait' },
    a3l: { w: 420, h: 297, css: 'A3 landscape', fmt: 'a3', o: 'landscape' }
  };
  var PERS = [1, 2, 3, 4, 6, 8];
  var docPaper = 'a4p', docPer = 4;
  // 初めの値（保存したものがなければ使う）
  function docDefaults(kind, site) {
    var tanto = store.get('tanto') || '';
    if (kind === 'daicho') return { koji: site, sakusei: tanto };
    if (kind === 'teian') return { atena: site.replace(/様?邸.*$/, '').replace(/[\s　].*$/, '').replace(/様$/, ''), kenmei: site + ' のご提案', tanto: tanto, hi: today(), aisatsu: '平素より格別のお引き立てを賜り、誠にありがとうございます。下記のとおりご提案申し上げます。' };
    return { koji: site, shijisha: tanto, hi: today() };
  }
  function openDoc(kind) {
    if (!cur) return;
    var site = cur, list = chosen();
    if (kind !== 'daicho') list = list.slice(0, 4);
    if (kind === 'daicho' && !list.length) { show('この現場には写真がありません。「📷 写真を追加」で入れてから作ってください。', 'err'); return; }
    curDoc = kind; docSite = site; docList = list; docImgs = []; optDirty = false;
    var saved = ((infos[site] || {}).docs || {})[kind] || {}, v = docDefaults(kind, site);
    Object.keys(saved).forEach(function (k) { v[k] = saved[k]; });
    docV = v;
    // 台帳：前にこの現場で選んだ用紙・枚数（なければ、このパソコンで最後に選んだもの）
    docPaper = 'a4p'; docPer = 4;
    if (kind === 'daicho') {
      docPaper = PAPERS[saved._paper] ? saved._paper : (PAPERS[store.get('daicho_paper')] ? store.get('daicho_paper') : 'a4p');
      docPer = PERS.indexOf(Number(saved._per)) >= 0 ? Number(saved._per) : (PERS.indexOf(Number(store.get('daicho_per'))) >= 0 ? Number(store.get('daicho_per')) : 4);
      $('d-paper').value = docPaper; $('d-per').value = String(docPer);
    }
    $('d-opts').hidden = kind !== 'daicho';
    $('d-title').textContent = DOC_TITLE[kind] + '　―　' + site;
    var all = sitePhotos(site).length, n = chosen().length;
    $('d-info').textContent = '　写真：' + (n === all ? '全部 ' : '選んだ ') + n + '枚' + (kind !== 'daicho' && n > 4 ? '（書類には最初の4枚）' : '');
    $('doced').hidden = false;
    var fr = $('d-frame'); fr.srcdoc = '<p style="font-family:sans-serif;color:#fff;padding:20px">書類を作っています…</p>';
    Promise.all(list.map(function (p) { return photoUrl(p).then(toDataUrl).catch(function () { return ''; }); })).then(function (imgs) {
      if (curDoc !== kind || docSite !== site) return;
      docImgs = imgs; drawDoc();
    });
  }
  function drawDoc() {
    $('d-frame').srcdoc = docPage(DOC_TITLE[curDoc] + '_' + docSite, DOC_HTML[curDoc](docSite, docV, docList, docImgs), curDoc === 'daicho' ? docPaper : 'a4p');
  }
  // 用紙・枚数を変えたら、書き直した文字を残したまま作り直す
  function changeOpt() {
    if (curDoc !== 'daicho') return;
    var d = frameDoc();
    if (d && d.querySelector('.ed')) { var cv = docValues(); Object.keys(cv).forEach(function (k) { docV[k] = cv[k]; }); }
    docPaper = $('d-paper').value; docPer = Number($('d-per').value) || 4; optDirty = true;
    if (docImgs.length) drawDoc(); // 写真を読んでいる途中なら、読み終わったときに選んだ形で作る
  }
  $('d-paper').onchange = changeOpt; $('d-per').onchange = changeOpt;
  Array.prototype.forEach.call(document.querySelectorAll('.doc'), function (b) { b.onclick = function () { openDoc(b.dataset.doc); }; });
  function closeDoc() { $('doced').hidden = true; curDoc = ''; optDirty = false; $('d-frame').srcdoc = ''; }
  $('d-close').onclick = function () {
    if (docDirty() && !confirm('書き直した内容を保存していません。閉じますか？\n（保存するには「💾 保存」か「🖨 印刷」を押してください）')) return;
    closeDoc();
  };
  function frameDoc() { var f = $('d-frame'); return f.contentDocument; }
  // 書類の欄の文字を集める
  function docValues() {
    var d = frameDoc(), v = {};
    Array.prototype.forEach.call(d.querySelectorAll('.ed[data-k]'), function (e) { v[e.dataset.k] = e.innerText.replace(/ /g, ' ').replace(/\n+$/, '').trim(); });
    return v;
  }
  function docDirty() { var d = frameDoc(); return optDirty || !!(d && d.body && d.body.dataset.dirty); }
  // 書き直した内容を現場のフォルダ（現場の情報.json）に記録
  function keepDoc() {
    var v = docValues(), site = docSite;
    if (v.sakusei || v.tanto || v.shijisha) store.set('tanto', v.sakusei || v.tanto || v.shijisha);
    if (curDoc === 'daicho') { v._paper = docPaper; v._per = docPer; store.set('daicho_paper', docPaper); store.set('daicho_per', docPer); }
    optDirty = false;
    infos[site] = infos[site] || {}; infos[site].docs = infos[site].docs || {}; infos[site].docs[curDoc] = v;
    delete frameDoc().body.dataset.dirty;
    return saveInfo(site);
  }
  $('d-print').onclick = function () {
    keepDoc().catch(function (e) { show(e.message, 'err'); });
    $('d-frame').contentWindow.focus(); $('d-frame').contentWindow.print();
  };
  // PDF を作る（書類の画面の中で html2pdf を使う。印刷と同じ見た目になるよう、空の欄は隠し、黄色を消してから）
  function makePdf() {
    var w = $('d-frame').contentWindow, d = frameDoc();
    var ready = w.html2pdf ? Promise.resolve() : new Promise(function (ok, ng) { var s = d.createElement('script'); s.src = PDF_LIB; s.onload = ok; s.onerror = function () { ng(new Error('PDF を作る部品を読み込めませんでした。インターネットを確かめてください。')); }; d.head.appendChild(s); });
    var P = PAPERS[curDoc === 'daicho' ? docPaper : 'a4p'];
    return ready.then(function () {
      d.body.classList.add('pdf');
      return w.html2pdf().set({ margin: 0, image: { type: 'jpeg', quality: 0.92 }, html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' }, jsPDF: { unit: 'mm', format: P.fmt, orientation: P.o }, pagebreak: { mode: ['css'] } })
        .from(d.getElementById('doc')).outputPdf('blob');
    }).then(function (blob) { d.body.classList.remove('pdf'); return blob; }, function (e) { d.body.classList.remove('pdf'); throw e; });
  }
  function pdfName() { var t = new Date(); return DOC_TITLE[curDoc] + '_' + safeName(docSite) + '_' + t.getFullYear() + pad(t.getMonth() + 1) + pad(t.getDate()) + '_' + pad(t.getHours()) + pad(t.getMinutes()) + '.pdf'; }
  function busyDoc(on) { ['d-print', 'd-save', 'd-pdf', 'd-close'].forEach(function (id) { $(id).disabled = on; }); }
  $('d-save').onclick = function () {
    var site = docSite, name = pdfName();
    busyDoc(true); show('保存しています…', 'stay');
    keepDoc().then(makePdf).then(function (blob) {
      return siteFolder(site).then(function (fid) {
        var bd = 'genbadoc' + newKey(), meta = { name: name, parents: [fid], mimeType: 'application/pdf', appProperties: { genbaDoc: curDoc } };
        return api('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
          method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + bd },
          body: new Blob(['--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + bd + '\r\nContent-Type: application/pdf\r\n\r\n', blob, '\r\n--' + bd + '--\r\n'])
        });
      });
    }).then(function () { busyDoc(false); show('「' + name + '」を、ドライブの現場のフォルダ「' + site + '」に保存しました。', 'good'); }, function (e) { busyDoc(false); show(e.message || '保存できませんでした。', 'err'); });
  };
  $('d-pdf').onclick = function () {
    var name = pdfName();
    busyDoc(true); show('PDF を作っています…', 'stay');
    keepDoc().catch(function () {});
    makePdf().then(function (blob) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
      busyDoc(false); show('「' + name + '」をパソコンの「ダウンロード」に保存しました。', 'good');
    }, function (e) { busyDoc(false); show(e.message || 'PDF を作れませんでした。', 'err'); });
  };
  function toDataUrl(u) { return fetch(u).then(function (r) { return r.blob(); }).then(function (b) { return new Promise(function (ok, ng) { var fr = new FileReader(); fr.onload = function () { ok(fr.result); }; fr.onerror = ng; fr.readAsDataURL(b); }); }); }

  // 書類の HTML（A4 縦）。.ed が書き直せる欄（data-k がキー、data-ph が空のときの案内）
  var DOC_CSS = '@page{size:A4 portrait;margin:0}*{box-sizing:border-box}html{background:#8a96a5}body{margin:0;font-family:"Yu Gothic","Meiryo",sans-serif;color:#111;font-size:10.5pt}' +
    '#doc{padding:8mm 0}.page{width:210mm;min-height:297mm;padding:12mm;margin:0 auto 8mm;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.3);break-after:page;page-break-after:always}.page:last-child{break-after:auto;page-break-after:auto}' +
    'h1{font-size:18pt;text-align:center;letter-spacing:.3em;margin:0 0 4mm}table{border-collapse:collapse;width:100%}th,td{border:1px solid #555;padding:2mm 2.5mm;vertical-align:top;text-align:left}' +
    'th{background:#eef2f7;font-weight:700;white-space:nowrap;width:28mm}.co{text-align:right;margin-top:2mm}.small{font-size:9pt;color:#444}' +
    '.ed{min-height:1.4em;outline:none;white-space:pre-wrap;word-break:break-all}.ed:hover{background:#fff6c8}.ed:focus{background:#fff1a6;box-shadow:0 0 0 2px #e0b400}' +
    '.ed{background:#fffbe0}.ed:empty::before{content:attr(data-ph);color:#b39b4a}' +
    '.photos{display:grid;grid-template-columns:1fr 1fr;gap:4mm;margin-top:4mm}.photos figure{margin:0;border:1px solid #888;break-inside:avoid}.photos img{width:100%;height:58mm;object-fit:contain;background:#f4f4f4;display:block}' +
    '.d4{display:grid;grid-template-columns:1fr 1fr;gap:4mm}.d4c{break-inside:avoid}.d4p{height:62mm;padding:1.5mm;text-align:center;vertical-align:middle}.d4p img{max-width:100%;max-height:59mm}.d4i th{width:13mm;font-size:9pt;padding:1.2mm 1.5mm}.d4i td{font-size:9pt;padding:1.2mm 1.5mm}' +
    '.photos figcaption{padding:1.5mm 2mm;font-size:9pt;min-height:8mm}.sign td{height:18mm;text-align:center;vertical-align:bottom;font-size:9pt;color:#555}' +
    // 印刷・PDF：背景・影・黄色をなくし、空の欄（とその行）を出さない
    '@media print{html{background:#fff}#doc{padding:0}.page{margin:0;box-shadow:none;min-height:0;height:296.5mm;overflow:hidden}}' +
    '@media print{.ed{background:none!important;box-shadow:none!important}.ed:empty::before{content:none}.opt:has(.ed:empty),.opt:has(.sync:empty){display:none}}' +
    'body.pdf,body.pdf html{background:#fff}body.pdf #doc{padding:0}body.pdf .page{margin:0;box-shadow:none;min-height:0;height:296.5mm;overflow:hidden}body.pdf .ed{background:none}body.pdf .ed:empty::before{content:none}body.pdf .opt:has(.ed:empty),body.pdf .opt:has(.sync:empty){display:none}';
  // 用紙に合わせて、@page の大きさ・ページの幅と高さを入れかえる（版37）
  function docCss(paper) {
    var P = PAPERS[paper] || PAPERS.a4p;
    return DOC_CSS.replace('size:A4 portrait', 'size:' + P.css).replace('width:210mm;min-height:297mm', 'width:' + P.w + 'mm;min-height:' + P.h + 'mm').split('height:296.5mm').join('height:' + (P.h - 0.5) + 'mm');
  }
  function docPage(title, body, paper) {
    return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>' + docCss(paper) + '</style></head>' +
      // 書き直したら印を付ける。欄を空にしたら中身（残った改行）も消して、印刷・PDF で行ごと隠れるようにする
      '<body oninput="document.body.dataset.dirty=1;var t=event.target;if(t.classList&amp;&amp;t.classList.contains(&quot;ed&quot;)&amp;&amp;!t.innerText.trim())t.innerHTML=&quot;&quot;"><div id="doc">' + body + '</div></body></html>';
  }
  function ed(v, k, ph, tag) { return '<' + (tag || 'div') + ' class="ed" contenteditable="true" data-k="' + k + '" data-ph="' + esc(ph || '（クリックして入力）') + '">' + esc(v[k] == null ? '' : v[k]) + '</' + (tag || 'div') + '>'; }
  // 見出しと欄の行。opt：空なら印刷・PDF で行ごと隠す
  function row(v, k, label, ph) { return '<tr class="opt"><th>' + esc(label) + '</th><td>' + ed(v, k, ph) + '</td></tr>'; }
  function photoGrid(v, list, imgs) {
    if (!list.length) return '';
    return '<div class="photos">' + list.map(function (p, i) {
      var key = 'c_' + p.id; if (v[key] == null) v[key] = p.comment;
      return '<figure>' + (imgs[i] ? '<img src="' + imgs[i] + '">' : '<div style="height:58mm"></div>') + '<figcaption><span class="small">' + esc(jpDate(p.shot)) + '</span>' + ed(v, key, '写真の説明') + '</figcaption></figure>';
    }).join('') + '</div>';
  }
  // 台帳の並べ方（版37）：用紙の向きで列×段を決め、1枚分の枠の高さから写真と説明の高さを出す（単位 mm）
  // ページの中身の高さ ＝ 用紙 − 上下の余白 24 − 見出し（題・工事名など）44 − 会社名 7 − ゆとり 4
  function daichoLayout(paper, per) {
    var P = PAPERS[paper] || PAPERS.a4p, land = P.w > P.h;
    var map = land ? { 1: [1, 1], 2: [2, 1], 3: [3, 1], 4: [2, 2], 6: [3, 2], 8: [4, 2] } : { 1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [2, 2], 6: [2, 3], 8: [2, 4] };
    var cr = map[per] || [2, 2], cols = cr[0], rows = cr[1];
    var cellH = (P.h - 24 - 44 - 7 - 4 - (rows - 1) * 4) / rows;
    var side = cols === 1 && per > 1;
    var descH = side ? Math.max(12, cellH - 3 * 5.6 - 1) : (cellH >= 80 ? 17 : cellH >= 55 ? 10 : 7);
    var photoH = side ? cellH : Math.max(20, cellH - 2 * 5.6 - descH - 2);
    return { cols: cols, rows: rows, cellH: cellH, side: side, descH: descH, photoH: photoH };
  }
  var DOC_HTML = {
    daicho: function (site, v, list, imgs) {
      var per = docPer, L = daichoLayout(docPaper, per), pages = [], total = Math.ceil(list.length / per);
      for (var pg = 0; pg < total; pg++) {
        // 工事名などは1ページ目の欄を直す（2ページ目以降は同じ文字を出す）
        var top = pg === 0;
        var cell = function (k, ph) { return top ? ed(v, k, ph) : '<div class="sync" data-of="' + k + '">' + esc(v[k] || '') + '</div>'; };
        var head = '<h1>工事写真台帳</h1><table style="margin-bottom:3mm"><tr><th>工事名</th><td>' + cell('koji', '工事名') + '</td><th style="width:12mm">頁</th><td style="width:20mm;text-align:center">' + (pg + 1) + ' / ' + total + '</td></tr>' +
          '<tr class="opt"><th>工事場所</th><td colspan="3">' + cell('basho', '工事場所（住所）') + '</td></tr>' +
          '<tr class="opt"><th>発注者</th><td colspan="3">' + cell('hacchu', '発注者（お客様名）') + '</td></tr>' +
          '<tr class="opt"><th>工期・作成者</th><td colspan="3">' + cell('kikan', '工期・作成者') + '</td></tr></table>';
        // 選んだ枚数を、用紙に合わせた列×段に並べる（版37）。1列に2〜3枚のときは、写真を左・説明を右に（よくある台帳の形）
        var body = '<div class="d4" style="grid-template-columns:repeat(' + L.cols + ',minmax(0,1fr))">' + list.slice(pg * per, pg * per + per).map(function (p, k) {
          var i = pg * per + k, key = 'c_' + p.id; if (v[key] == null) v[key] = p.comment;
          var img = imgs[i] ? '<img src="' + imgs[i] + '" style="max-height:' + (L.photoH - 3).toFixed(1) + 'mm">' : '';
          var say = ed(v, key, '説明（工種・部位・状況など）');
          if (L.side) {
            return '<table class="d4c"><tr><td class="d4p" style="width:62%;height:' + L.cellH.toFixed(1) + 'mm">' + img + '</td>' +
              '<td style="padding:0;vertical-align:top"><table class="d4i"><tr><th>番号</th><td>' + (i + 1) + '</td></tr><tr><th>撮影日</th><td>' + esc(jpDate(p.shot)) + '</td></tr><tr><th>撮影者</th><td>' + esc(p.employee) + '</td></tr>' +
              '<tr><th>説明</th><td style="height:' + L.descH.toFixed(1) + 'mm">' + say + '</td></tr></table></td></tr></table>';
          }
          return '<table class="d4c"><tr><td class="d4p" style="height:' + L.photoH.toFixed(1) + 'mm">' + img + '</td></tr>' +
            '<tr><td style="padding:0"><table class="d4i"><tr><th>番号</th><td style="width:9mm">' + (i + 1) + '</td><th>撮影日</th><td>' + esc(jpDate(p.shot)) + '</td></tr><tr><th>撮影者</th><td colspan="3">' + esc(p.employee) + '</td></tr>' +
            '<tr><th>説明</th><td colspan="3" style="height:' + L.descH.toFixed(1) + 'mm">' + say + '</td></tr></table></td></tr></table>';
        }).join('') + '</div>';
        pages.push('<div class="page">' + head + body + '<div class="co small">' + COMPANY + '</div></div>');
      }
      // 1ページ目の欄を直したら、2ページ目以降にも同じ文字を出す
      var sync = '<script>document.addEventListener("input",function(e){var k=e.target.dataset&&e.target.dataset.k;if(!k)return;document.querySelectorAll(\'.sync[data-of="\'+k+\'"]\').forEach(function(s){s.textContent=e.target.innerText.trim();});});<\/script>';
      return pages.join('') + sync;
    },
    teian: function (site, v, list, imgs) {
      return '<div class="page"><div style="text-align:right">' + ed(v, 'hi', '日付', 'span') + '</div>' +
        '<div style="font-size:14pt;border-bottom:1px solid #333;display:flex;gap:6px;width:90mm;margin:2mm 0 6mm"><div style="flex:1">' + ed(v, 'atena', 'お客様名') + '</div><div>様</div></div>' +
        '<h1>ご　提　案　書</h1><div class="co"><b>' + COMPANY + '</b><div class="opt" style="display:flex;justify-content:flex-end;gap:4px">担当：' + ed(v, 'tanto', '担当者', 'span') + '</div></div>' +
        '<div style="margin:3mm 0">' + ed(v, 'aisatsu', 'あいさつ文') + '</div>' +
        '<table>' + row(v, 'kenmei', '件名') + row(v, 'genjo', '現在の状況') + row(v, 'naiyo', 'ご提案の内容') + row(v, 'kingaku', '概算金額') + row(v, 'kikan', '工事の期間') + row(v, 'yuko', '有効期限') + row(v, 'biko', '備考') + '</table>' +
        (list.length ? '<div style="margin-top:4mm;font-weight:700">現場の写真</div>' + photoGrid(v, list, imgs) : '') + '</div>';
    },
    shiji: function (site, v, list, imgs) {
      return '<div class="page"><div style="display:flex;justify-content:space-between"><span>発行日：' + ed(v, 'hi', '発行日', 'span') + '</span><span>' + COMPANY + '</span></div>' +
        '<h1 style="margin-top:3mm">作業指示書</h1>' +
        '<table>' + row(v, 'koji', '工事名') + row(v, 'kyaku', 'お客様名') + row(v, 'basho', '現場の住所') + row(v, 'bi', '作業日・時間') + row(v, 'sagyosha', '作業者') + row(v, 'shijisha', '指示者') +
        row(v, 'naiyo', '作業の内容') + row(v, 'chui', '注意事項') + row(v, 'zairyo', '材料・持ち物') + row(v, 'renraku', '連絡先・その他') + '</table>' +
        photoGrid(v, list, imgs) +
        '<table class="sign" style="margin-top:4mm"><tr><th style="text-align:center;width:auto">指示者 確認</th><th style="text-align:center;width:auto">作業者 確認</th><th style="text-align:center;width:auto">完了日</th></tr><tr><td></td><td></td><td>　　年　　月　　日</td></tr></table></div>';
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
  // 開いている間、3分ごとに読み直す（携帯で撮った・直した・消したものを出す。版31）。写真を見ている・書類を直している・入力中は待つ
  function autoReload() {
    if (!hasToken() || loading || document.visibilityState !== 'visible' || !$('viewer').hidden || !$('doced').hidden) return;
    var a = document.activeElement; if (a && /INPUT|TEXTAREA/.test(a.tagName)) return;
    loadAll(true);
  }
  setInterval(autoReload, 180000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') autoReload(); });
  if (hasToken()) afterLogin();
})();
