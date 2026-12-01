(function () {
'use strict';
var G = window.GM, API = G.api, LSK = 'gm_v1';
var $ = function (s, r) { return (r || document).querySelector(s); };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function pad(n) { return n < 10 ? '0' + n : '' + n; }
function rnd(n) { var s = '', c = 'abcdefghjkmnpqrstuvwxyz23456789'; while (n--) s += c.charAt(Math.floor(Math.random() * c.length)); return s; }
function ymd(t) { var d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function hm(t) { var d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function hms(t) { return hm(t) + ':' + pad(new Date(t).getSeconds()); }
function dur(s) { if (s == null || isNaN(s)) return '–'; var m = Math.floor(s / 60); return m ? m + ' phút ' + pad(s % 60) + ' giây' : s + ' giây'; }
function ven(id) { for (var i = 0; i < G.venues.length; i++) if (G.venues[i].id === id) return G.venues[i]; return G.venues[0]; }
function slotLabel(c) { for (var i = 0; i < G.slots.length; i++) if (G.slots[i][0] === c) return G.slots[i][1]; return ''; }

// ---------- trạng thái lưu trên máy ----------
var MEMSTORE = null;
function load() {
  var s; try { s = JSON.parse(localStorage.getItem(LSK) || '{}'); } catch (e) { s = MEMSTORE || {}; }
  s.name = s.name || ''; s.k = s.k || ''; s.visits = s.visits || {}; s.cur = s.cur || ''; s.dels = s.dels || [];
  return s;
}
var S = load();
function save() { try { localStorage.setItem(LSK, JSON.stringify(S)); } catch (e) { MEMSTORE = S; } }
(function () { var m = /[#&]k=([A-Za-z0-9_-]+)/.exec(location.hash); if (m) { S.k = m[1]; save(); try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} } })();
function cur() { return S.visits[S.cur]; }
function allFields() { var o = []; G.steps.forEach(function (s, i) { s.f.forEach(function (f) { o.push({ f: f, s: i }); }); }); return o; }
var FM = {}; allFields().forEach(function (x) { FM[x.f.k] = x.f; });

// ---------- ảnh lưu tạm (IndexedDB, dự phòng bộ nhớ) ----------
var MEM = {}, DB = null;
function db() { return DB || (DB = new Promise(function (res, rej) { try { var r = indexedDB.open('gm', 1); r.onupgradeneeded = function () { r.result.createObjectStore('ph'); }; r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; } catch (e) { rej(e); } })); }
function idb(mode, fn) { return db().then(function (d) { return new Promise(function (res, rej) { var tx = d.transaction('ph', mode), rq = fn(tx.objectStore('ph')); tx.oncomplete = function () { res(rq && rq.result); }; tx.onerror = function () { rej(tx.error); }; }); }); }
function putBlob(id, b) { return idb('readwrite', function (st) { return st.put(b, id); }).catch(function () { MEM[id] = b; }); }
function getBlob(id) { if (MEM[id]) return Promise.resolve(MEM[id]); return idb('readonly', function (st) { return st.get(id); }); }
function delBlob(id) { delete MEM[id]; return idb('readwrite', function (st) { return st.delete(id); }).catch(function () {}); }
function toB64(b) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(',')[1]); }; r.onerror = rej; r.readAsDataURL(b); }); }
function compress(file) {
  return new Promise(function (res, rej) {
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      var W = img.naturalWidth, H = img.naturalHeight, s = Math.min(1, 1280 / Math.max(W, H));
      var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(W * s)); c.height = Math.max(1, Math.round(H * s));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      var t = document.createElement('canvas'), ts = 96 / Math.max(c.width, c.height); t.width = Math.max(1, Math.round(c.width * ts)); t.height = Math.max(1, Math.round(c.height * ts));
      t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
      c.toBlob(function (b) { URL.revokeObjectURL(url); if (!b) return rej(new Error('blob')); res({ blob: b, thumb: t.toDataURL('image/jpeg', 0.6) }); }, 'image/jpeg', 0.72);
    };
    img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('img')); };
    img.src = url;
  });
}

// ---------- gửi lên Google Sheet ----------
var pumping = false, backoff = 0, ptimer = null, failed = false, authBad = false;
function post(o) {
  if (API === 'mock') { (window.__posts = window.__posts || []).push(o); return new Promise(function (r) { setTimeout(function () { r({ ok: true, url: 'mock://' + o.id }); }, 120); }); }
  o.k = S.k; var ac = new AbortController(), to = setTimeout(function () { ac.abort(); }, 70000);
  return fetch(API, { method: 'POST', body: JSON.stringify(o), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: ac.signal, redirect: 'follow' })
    .then(function (r) { clearTimeout(to); return r.json(); })
    .then(function (j) { if (!j.ok) { if (j.err === 'auth') authBad = true; throw new Error(j.err || 'fail'); } return j; });
}
function phCount(v, sec) { return v.ph.filter(function (p) { return p.sec === sec; }).length; }
function pendingCounts() {
  var pv = 0, pp = 0;
  Object.keys(S.visits).forEach(function (id) { var v = S.visits[id]; if (v.sent !== v.rev) pv++; v.ph.forEach(function (p) { if (p.st === 'q') pp++; }); });
  return { v: pv, p: pp, d: S.dels.length };
}
function nextJob() {
  var ids = Object.keys(S.visits).sort(function (a, b) { return (S.visits[b].upd || 0) - (S.visits[a].upd || 0); }), i, v, j;
  for (i = 0; i < ids.length; i++) { v = S.visits[ids[i]]; if (v.sent !== v.rev) return function () { return sendVisit(v); }; }
  for (i = 0; i < ids.length; i++) { v = S.visits[ids[i]]; for (j = 0; j < v.ph.length; j++) if (v.ph[j].st === 'q') return (function (vv, pp) { return function () { return sendPhoto(vv, pp); }; })(v, v.ph[j]); }
  if (S.dels.length) return function () { return sendDel(S.dels[0]); };
  return null;
}
function sendVisit(v) { var rev = v.rev; return post({ a: 'u', id: v.id, f: row(v) }).then(function () { v.sent = rev; if (v.st === 'Đã hủy' && v.sent === v.rev) delete S.visits[v.id]; save(); }); }
function sendPhoto(v, p) {
  return getBlob(p.id).then(function (b) {
    if (!b) { p.st = 'lost'; save(); return; }
    return toB64(b).then(function (data) {
      var f = FM[p.sec] || {}, n = v.ph.filter(function (x) { return x.sec === p.sec; }).indexOf(p) + 1;
      return post({ a: 'photo', id: p.id, v: v.id, q: ven(v.venue).n, m: f.l || p.sec, n: n, data: data });
    }).then(function (r) { p.st = 'ok'; p.url = r.url; save(); return delBlob(p.id); });
  });
}
function sendDel(d) { return post({ a: 'del', id: d.id }).then(function () { S.dels.shift(); save(); }); }
function schedulePump(ms) { clearTimeout(ptimer); ptimer = setTimeout(pump, ms == null ? 1500 : ms); }
function pump() {
  if (pumping || !S.k || authBad) { updPill(); return; }
  if (!navigator.onLine) { updPill(); return; }
  pumping = true; failed = false;
  (function loop() {
    var job = nextJob(); updPill();
    if (!job) { pumping = false; backoff = 0; updPill(); return; }
    job().then(loop).catch(function () { pumping = false; failed = true; updPill(); clearTimeout(ptimer); ptimer = setTimeout(pump, Math.min(60000, 4000 * Math.pow(2, backoff++))); });
  })();
}
function updPill() {
  var p = $('#pill'), c = pendingCounts(), n = c.v + c.p + c.d;
  if (p) {
    p.className = 'pill'; var t;
    if (!S.k || authBad) { t = '✗ Link sai'; p.className += ' er'; }
    else if (!navigator.onLine) { t = '⚠ Chưa có mạng' + (n ? ' · ' + n : ''); p.className += ' wn'; }
    else if (failed) { t = '✗ Lỗi, chạm để gửi lại'; p.className += ' er'; }
    else if (n) { t = '⟳ Đang gửi · ' + n; p.className += ' wn'; }
    else t = '✓ Đã lưu';
    p.textContent = t;
  }
  var d = $('#done'); if (d) d.innerHTML = doneStatus();
}

// ---------- phiếu ----------
function guessSlot(d) { var h = d.getHours(), w = d.getDay(); if (w === 0 || w === 6) return 'dong'; if (h >= 8 && h < 11) return 'dong'; if (h >= 14 && h < 17) return 'vang'; if (h >= 18) return 'toi'; return 'khac'; }
function newVisit(vid) {
  var now = new Date(), id = 'GM-' + vid + '-' + pad(now.getMonth() + 1) + pad(now.getDate()) + '-' + pad(now.getHours()) + pad(now.getMinutes()) + '-' + rnd(3);
  var v = { id: id, venue: vid, d: { slot: guessSlot(now) }, ph: [], step: 0, st: 'Đang điền', rev: 1, sent: 0, t0: now.getTime(), name: S.name, upd: now.getTime() };
  S.visits[id] = v; S.cur = id; save(); return v;
}
function touch(v) { v.rev++; v.upd = Date.now(); save(); schedulePump(); updPill(); }
function setD(k, val) { var v = cur(), d = v.d; if (val === undefined || val === null || val === '' || (typeof val === 'number' && isNaN(val)) || (Array.isArray(val) && !val.length)) delete d[k]; else d[k] = val; touch(v); }
function isDraft(v) { return v && v.st === 'Đang điền'; }
function answeredPrices(v) { return G.priceKeys.filter(function (k) { return v.d[k] != null; }).length; }
function needs(v) {
  var out = [];
  G.steps.forEach(function (s, i) {
    s.f.forEach(function (f) {
      if (!f.req) return; var ok, lab = f.l;
      if (f.t === 'photo') { ok = phCount(v, f.k) >= (f.min || 1); lab = f.h || f.l; }
      else if (f.t === 'prices') { ok = answeredPrices(v) >= f.need; lab = 'Giá: ít nhất ' + f.need + ' món (hoặc "Không bán")'; }
      else if (f.t === 'timers') { ok = !!(v.d.t_tra && v.d.t_nhan); lab = 'Bấm giờ: trả tiền xong và nhận ly'; }
      else { var x = v.d[f.k]; ok = x != null && x !== '' && !(Array.isArray(x) && !x.length); }
      out.push({ s: i, l: lab, ok: ok });
    });
  });
  return out;
}
function stepDone(v, i) {
  var n = needs(v).filter(function (x) { return x.s === i; });
  if (n.length) return n.every(function (x) { return x.ok; });
  return G.steps[i].f.some(function (f) { return f.t !== 'photo' && v.d[f.k] != null; });
}
function row(v) {
  var d = v.d, o = {}, vn = ven(v.venue), ms = function (k) { return d[k] ? Math.round((d[k]) / 1000) : null; };
  o.id = v.id; o.st = v.st; o.qid = v.venue; o.quan = vn.n; o.quan_khac = d.quan_khac || ''; o.nguoi = v.name; o.slot = slotLabel(d.slot);
  o.ngay = ymd(v.t0); o.gio = hm(v.t0); o.gio_ra = v.t1 ? hm(v.t1) : ''; o.phut = v.t1 ? Math.round((v.t1 - v.t0) / 60000) : '';
  allFields().forEach(function (x) {
    var f = x.f, val;
    if (f.t === 'photo') return;
    if (f.t === 'prices') { f.keys.forEach(function (k) { if (d[k] != null) o[k] = d[k] === 'x' ? 'không bán' : d[k]; }); return; }
    if (f.t === 'timers') { f.keys.forEach(function (kv) { if (d[kv[0]]) o[kv[0]] = hms(d[kv[0]]); }); return; }
    val = d[f.k]; if (Array.isArray(val)) val = val.join(' | '); if (val != null) o[f.k] = val;
  });
  if (d.t_hang && d.t_tra && d.t_tra >= d.t_hang) o.hang_s = Math.round((d.t_tra - d.t_hang) / 1000);
  if (d.t_tra && d.t_nhan && d.t_nhan >= d.t_tra) o.cho_s = Math.round((d.t_nhan - d.t_tra) / 1000);
  if (d.d_khach != null && d.d_trong != null && d.d_khach + d.d_trong > 0) o.kin = Math.round(100 * d.d_khach / (d.d_khach + d.d_trong));
  var ps = G.priceKeys.slice(0, 6).map(function (k) { return d[k]; }).filter(function (x) { return typeof x === 'number'; });
  if (ps.length) o.gia6 = Math.round(10 * ps.reduce(function (a, b) { return a + b; }, 0) / ps.length) / 10;
  o.n_anh = v.ph.length; o.thieu = needs(v).filter(function (x) { return !x.ok; }).map(function (x) { return x.l; }).join('; ');
  o.upd = ymd(Date.now()) + ' ' + hms(Date.now()); o.ver = G.ver;
  return o;
}
function parseNum(s, m) {
  s = String(s).trim().toLowerCase().replace(/\s/g, ''); if (!s) return null;
  var k = /k$/.test(s); s = s.replace(/k$/, '');
  if (m !== 'd' && /^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); else s = s.replace(',', '.');
  var n = parseFloat(s); if (isNaN(n) || n < 0) return null;
  if (m === 'p' && !k && n >= 1000) n = n / 1000;
  return Math.round(n * 100) / 100;
}

// ---------- điều hướng ----------
var V = { t: 'home' }, tickT = null;
function go(v, replace) { V = v; try { if (replace) history.replaceState(v, ''); else history.pushState(v, ''); } catch (e) {} render(true); }
window.addEventListener('popstate', function (e) { closeDlg(); V = e.state || { t: 'home' }; if (V.t === 'step' && cur()) cur().step = V.i; render(true); });
function goStep(i) { var v = cur(); v.step = i; save(); go({ t: 'step', i: i }); }

// ---------- hộp thoại, thông báo ----------
var toastT = null;
function toast(m) { var t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 3200); }
function dlg(html, btns, cancelable) {
  var o = $('#ov'); o.innerHTML = '<div class="sheet">' + html + '<div class="row">' + (btns || []).map(function (b, i) { return '<button type="button" class="bt ' + (b.c || '') + '" data-dlg="' + i + '">' + esc(b.t) + '</button>'; }).join('') + '</div></div>';
  o.hidden = false; o._b = btns || []; o._c = cancelable !== false;
}
function closeDlg() { var o = $('#ov'); o.hidden = true; o.innerHTML = ''; }
$('#ov').addEventListener('click', function (e) {
  var b = e.target.closest('[data-dlg]'), o = $('#ov');
  if (b) { var f = o._b[+b.dataset.dlg].fn; closeDlg(); if (f) f(); return; }
  if (e.target === o && o._c) closeDlg();
});

// ---------- hiển thị ----------
function renderTop() {
  var v = cur(), t = '', sub = '', dots = '', help = '';
  if (V.t === 'step' || V.t === 'review') {
    var vn = ven(v.venue); t = esc(vn.n); sub = V.t === 'step' ? 'Bước ' + (V.i + 1) + '/' + G.steps.length + ' · ' + esc(G.steps[V.i].t) : 'Xem lại và nộp phiếu';
    dots = '<div class="dots">' + G.steps.map(function (s, i) { return '<button type="button" class="dot' + (stepDone(v, i) ? ' ok' : '') + (V.t === 'step' && V.i === i ? ' on' : '') + '" data-a="dot" data-i="' + i + '" aria-label="Bước ' + (i + 1) + ': ' + esc(s.t) + '">' + (i + 1) + '</button>'; }).join('') + '</div>';
    help = '<button type="button" class="hb" data-a="help" aria-label="Giải thích">?</button>';
  } else if (V.t === 'brief') { t = esc(ven(V.id).n); sub = 'Trước khi đi'; }
  else if (V.t === 'guide') { t = 'Hướng dẫn 1 phút'; }
  else if (V.t === 'qr') { t = 'Chia sẻ công cụ'; }
  else { t = 'Đề-Pô · Đi trinh sát'; sub = 'Gemba đối thủ'; }
  var back = (V.t === 'home') ? '<img class="logo" src="logo.png" alt="">' : '<button type="button" class="hb" data-a="back" aria-label="Quay lại">←</button>';
  $('#top').innerHTML = '<div class="tr">' + back + '<div class="tt">' + t + (sub ? '<small>' + sub + '</small>' : '') + '</div><button type="button" class="pill" id="pill" data-a="sync"></button>' + help + '</div>' + dots;
  updPill();
}
function renderBar() {
  var b = $('#bar'), v = cur();
  if (V.t === 'step') {
    var i = V.i, last = i === G.steps.length - 1;
    b.innerHTML = (i > 0 ? '<button type="button" class="bt g" data-a="prev">← Lại</button>' : '') + '<button type="button" class="bt p" data-a="next">' + (last ? 'Xem lại và nộp →' : 'Tiếp: ' + esc(G.steps[i + 1].t) + ' →') + '</button>'; b.hidden = false;
  } else if (V.t === 'review') {
    b.innerHTML = '<button type="button" class="bt g" data-a="prev">← Sửa</button><button type="button" class="bt ok" data-a="submit">Nộp phiếu</button>'; b.hidden = false;
  } else b.hidden = true;
}
function render(top) {
  var h = '';
  if (V.t === 'step' && !cur()) V = { t: 'home' };
  if (V.t === 'brief') h = vBrief(); else if (V.t === 'step') h = vStep(V.i); else if (V.t === 'review') h = vReview(); else if (V.t === 'done') h = vDone();
  else if (V.t === 'guide') h = vGuide(); else if (V.t === 'qr') h = vQr(); else h = vHome();
  $('#app').innerHTML = h; renderTop(); renderBar(); applyShow();
  if (top) window.scrollTo(0, 0);
  if (V.t === 'home') loadStatus();
}

function vHome() {
  if (!S.name) return '<div class="card"><h1>Chào bạn!</h1><p>Nhập tên để phiếu ghi đúng người đi.</p><div class="fld"><input type="text" id="nm" placeholder="Tên của bạn" autocomplete="name" maxlength="40"></div></div><button type="button" class="big" data-a="savename">Bắt đầu</button>';
  var h = '<h1>Xin chào ' + esc(S.name) + '</h1><p class="small" style="margin-bottom:12px">Chọn quán bạn sắp đi. Mỗi lượt khoảng 1 tiếng, làm theo 8 bước.</p>', c = cur();
  if (!S.k) h += '<div class="card" style="border-color:var(--er)"><b>Link chưa có mã.</b> Hãy mở lại bằng link hoặc mã QR Tuấn gửi, nếu không phiếu sẽ không lên được Google Sheet.</div>';
  if (c && isDraft(c)) h += '<div class="card hl"><b>Phiếu đang làm</b><div style="margin:4px 0 10px">' + esc(ven(c.venue).n) + ' · bước ' + (c.step + 1) + '/' + G.steps.length + '</div><button type="button" class="big" data-a="resume">Tiếp tục phiếu này</button><button type="button" class="big o" data-a="drop">Bỏ phiếu này</button></div>';
  h += '<button type="button" class="big ' + (S.read ? 'o' : '') + '" data-a="guide">📖 Hướng dẫn 1 phút' + (S.read ? '' : ' (đọc trước khi đi)') + '</button>';
  [['A', 'Ưu tiên A: đi trước'], ['B', 'Ưu tiên B'], ['C', 'Tùy chọn']].forEach(function (g) {
    h += '<h3>' + g[1] + '</h3>';
    G.venues.filter(function (x) { return x.p === g[0]; }).forEach(function (x) {
      h += '<button type="button" class="vc" data-a="venue" data-id="' + x.id + '"><div class="vn"><span class="pa ' + g[0].toLowerCase() + '">' + g[0] + '</span>' + esc(x.n) + '</div><div class="vm">' + esc(x.a) + '</div><div class="vs" data-st="' + x.id + '"></div></button>';
    });
  });
  var rec = Object.keys(S.visits).map(function (i) { return S.visits[i]; }).filter(function (x) { return x.st === 'Đã nộp'; }).sort(function (a, b) { return b.t0 - a.t0; }).slice(0, 5);
  if (rec.length) { h += '<h3>Phiếu đã nộp gần đây</h3>'; rec.forEach(function (x) { h += '<button type="button" class="vc" data-a="open" data-id="' + esc(x.id) + '"><div class="vn">' + esc(ven(x.venue).n) + '</div><div class="vm">' + ymd(x.t0) + ' ' + hm(x.t0) + ' · ' + x.ph.length + ' ảnh · chạm để mở lại và sửa</div></button>'; }); }
  h += '<h3>Khác</h3><button type="button" class="big o" data-a="qr">Chia sẻ công cụ (mã QR)</button><button type="button" class="big o" data-a="rename">Đổi tên người đi</button><p class="small">Phiên bản ' + esc(G.ver) + '</p>';
  return h;
}
var ST = null, STt = 0;
function loadStatus() {
  if (API === 'mock') { ST = { tan: 1, ch: 2 }; fillStatus(); return; }
  if (!S.k || !API) return;
  if (ST && Date.now() - STt < 45000) { fillStatus(); return; }
  STt = Date.now();
  fetch(API + '?a=status&k=' + encodeURIComponent(S.k)).then(function (r) { return r.json(); }).then(function (j) { if (j && j.ok) { ST = j.v; fillStatus(); } }).catch(function () {});
}
function fillStatus() {
  if (!ST) return;
  G.venues.forEach(function (x) {
    var el = $('[data-st="' + x.id + '"]'); if (!el) return; var n = ST[x.id] || 0;
    if (x.target) { el.className = 'vs ' + (n >= x.target ? 'ok' : 'wn'); el.textContent = (n >= x.target ? '✓ ' : '') + 'Đã nộp ' + n + '/' + x.target + ' phiếu'; }
    else { el.className = 'vs'; el.textContent = n ? 'Đã nộp ' + n + ' phiếu' : ''; }
  });
}
function vBrief() {
  var x = ven(V.id), v = cur(), h = '<h1>' + esc(x.n) + '</h1><p class="small">' + esc(x.a) + '</p>';
  if (v && isDraft(v) && v.venue !== x.id) h += '<div class="card" style="border-color:var(--wn)">Bạn còn phiếu đang làm ở <b>' + esc(ven(v.venue).n) + '</b>. Bắt đầu phiếu mới sẽ bỏ phiếu đó.</div>';
  h += '<div class="card"><b>Vì sao đi quán này</b><p style="margin:6px 0 0">' + esc(x.why) + '</p></div>';
  h += '<div class="card"><b>3 việc riêng của quán này</b><ul class="t" style="margin-top:6px">' + x.tasks.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>';
  h += '<div class="card"><b>Ly cần nếm</b><div class="chips" style="margin-top:8px">' + x.ly.map(function (l) { return '<span class="chip s" style="min-height:0;padding:6px 12px;font-size:15px">' + esc(l) + '</span>'; }).join('') + '</div><p class="small" style="margin:8px 0 0">Gọi ít nhất ly đầu tiên. Gọi thêm ly nữa nếu được.</p></div>';
  h += '<div class="card"><b>Khi nào đi:</b> ' + esc(x.when) + '</div>';
  if (x.id === 'kh') h += '<div class="fld"><label for="qk">Tên quán</label><input type="text" id="qk" placeholder="Tên quán bạn đang ghé" maxlength="80"></div>';
  h += '<div class="fld"><div class="lbl">Bạn đi vào lượt nào?</div><div class="chips">' + G.slots.map(function (s) { return '<button type="button" class="chip' + (guessSlot(new Date()) === s[0] ? ' s' : '') + '" data-a="bslot" data-v="' + s[0] + '">' + esc(s[1]) + '</button>'; }).join('') + '</div></div>';
  h += '<button type="button" class="big" data-a="start" data-id="' + x.id + '">Bắt đầu lượt đi →</button>';
  return h;
}
function doBlock(s) { return '<div class="do"><b class="lb">Làm gì</b><ol>' + s.do.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol></div>'; }
function chipsH(f, v, multi) {
  var o = f.o === 'ly' ? ven(v.venue).ly.concat(['Ly khác']) : f.o, val = v.d[f.k];
  return '<div class="chips">' + o.map(function (t) {
    var s = multi ? (val || []).indexOf(t) >= 0 : val === t;
    return '<button type="button" class="chip' + (s ? ' s' : '') + '" data-a="' + (multi ? 'multi' : 'chip') + '" data-k="' + f.k + '" data-v="' + esc(t) + '">' + esc(t) + '</button>';
  }).join('') + '</div>';
}
function photoH(f, v) {
  var ps = v.ph.filter(function (p) { return p.sec === f.k; }), need = f.min || 0, ok = ps.length >= need;
  return '<div class="fld ph" data-ph="' + f.k + '"><div class="lbl">📷 ' + esc(f.l) + (f.opt ? '<span class="opt">tùy chọn</span>' : (need ? '<span class="need' + (ok ? ' ok' : '') + '">' + ps.length + ' ảnh' + (ok ? ' ✓' : ' (cần ≥ ' + need + ')') + '</span>' : '<span class="need ok">' + ps.length + ' ảnh</span>')) + '</div><div class="pb"><button type="button" class="pc" data-a="cam" data-k="' + f.k + '">📷 Chụp ảnh</button><button type="button" data-a="pick" data-k="' + f.k + '">🖼 Chọn từ máy</button></div><div class="ths">' + ps.map(thumbH).join('') + '</div></div>';
}
function thumbH(p) { return '<div class="th ' + (p.st === 'ok' ? 'ok' : p.st === 'lost' ? 'er' : '') + '"><img src="' + p.th + '" alt="Ảnh"><span class="tg">' + (p.st === 'ok' ? '✓ đã gửi' : p.st === 'lost' ? 'lỗi' : '⏳ chờ gửi') + '</span><button type="button" class="x" data-a="phx" data-id="' + p.id + '" aria-label="Xóa ảnh">✕</button></div>'; }
function priceH(f, v) {
  var vn = ven(v.venue), h = '<div class="fld"><div class="lbl">Giá cỡ thường <span class="sub">(nghìn đồng)</span><span class="need' + (answeredPrices(v) >= f.need ? ' ok' : '') + '" id="pcnt">' + answeredPrices(v) + '/' + G.priceKeys.length + '</span></div>';
  G.priceItems.forEach(function (it, i) {
    var k = it[0], val = v.d[k], ref = vn.ref ? vn.ref[i] : null, no = val === 'x';
    h += '<div class="pr"><div class="pn">' + esc(it[1]) + (it[2] ? '<small>' + esc(it[2]) + '</small>' : '') + '</div><div class="prow">' +
      (ref != null ? '<button type="button" class="pref' + (val === ref ? ' s' : '') + '" data-a="pref" data-k="' + k + '" data-v="' + ref + '">= ' + ref + '</button>' : '') +
      '<input type="text" class="pin" inputmode="decimal" data-a="in" data-m="p" data-k="' + k + '" placeholder="giá" value="' + (typeof val === 'number' ? val : '') + '"' + (no ? ' disabled' : '') + '>' +
      '<button type="button" class="pno' + (no ? ' s' : '') + '" data-a="pno" data-k="' + k + '">Không bán</button></div></div>';
  });
  return h + (vn.ref ? '<p class="small">Nút "= 45" là giá báo cáo đã ghi ngày 28/11. Giá khác thì gõ giá mới.</p>' : '<p class="small">Quán này chưa có giá tham chiếu trong báo cáo. Ghi giá bạn thấy.</p>') + '</div>';
}
function timersH(f, v) {
  var h = '<div class="fld"><div class="lbl">Bấm giờ <span class="need' + (v.d.t_tra && v.d.t_nhan ? ' ok' : '') + '"></span></div>';
  f.keys.forEach(function (kv) {
    var t = v.d[kv[0]];
    h += '<div class="tm"><div class="tl">' + esc(kv[1]) + '<small>' + (t ? 'Đã bấm lúc ' + hms(t) : 'Chưa bấm') + '</small></div><button type="button" class="' + (t ? 'd' : '') + '" data-a="stamp" data-k="' + kv[0] + '">' + (t ? '✓ Xong' : 'BẤM') + '</button></div>';
  });
  return h + '<div class="tsum" id="tsum">' + tsum(v) + '</div></div>';
}
function tsum(v) {
  var d = v.d, n = Date.now();
  var a = d.t_hang ? (d.t_tra ? (d.t_tra >= d.t_hang ? Math.round((d.t_tra - d.t_hang) / 1000) : null) : Math.round((n - d.t_hang) / 1000)) : null;
  var b = d.t_tra ? (d.t_nhan ? Math.round((d.t_nhan - d.t_tra) / 1000) : Math.round((n - d.t_tra) / 1000)) : null;
  return 'Xếp hàng: ' + (a == null ? '–' : dur(a) + (d.t_tra ? '' : ' (đang chạy)')) + '<br>Chờ món: ' + (b == null ? '–' : dur(b) + (d.t_nhan ? '' : ' (đang chạy)'));
}
function fieldH(f, v) {
  var req = '', lab = '<label>' + esc(f.l) + (f.opt ? '<span class="opt">tùy chọn</span>' : '') + '</label>', val = v.d[f.k], h = '';
  var wrap = function (inner, extra) { return '<div class="fld"' + (f.show ? ' data-show="' + esc(f.show) + '"' : '') + '>' + inner + '</div>'; };
  if (f.t === 'photo') return photoH(f, v);
  if (f.t === 'prices') return priceH(f, v);
  if (f.t === 'timers') return timersH(f, v);
  if (f.t === 'chips') return wrap(lab + chipsH(f, v, false));
  if (f.t === 'multi') return wrap(lab + chipsH(f, v, true));
  if (f.t === 'yn') return wrap(lab + chipsH({ k: f.k, o: ['Có', 'Không', 'Không rõ'] }, v, false));
  if (f.t === 'score') {
    h = '<div class="sc">' + [1, 2, 3, 4, 5].map(function (n) { return '<button type="button" data-a="score" data-k="' + f.k + '" data-v="' + n + '" class="' + (val === n ? 's' : '') + '">' + n + '</button>'; }).join('') + '</div>';
    if (f.na) h += '<div class="sc na"><button type="button" data-a="score" data-k="' + f.k + '" data-v="' + esc(f.na) + '" class="' + (val === f.na ? 's' : '') + '" style="font-size:16px">' + esc(f.na) + '</button></div>';
    return wrap(lab + h + '<div class="anc"><span>1 = ' + esc(f.lo) + '</span><span>5 = ' + esc(f.hi) + '</span></div>');
  }
  if (f.t === 'num') return wrap(lab + '<input type="text" inputmode="decimal" data-a="in" data-m="' + (f.m || 'n') + '" data-k="' + f.k + '" value="' + esc(val == null ? '' : val) + '">');
  if (f.t === 'text') return wrap(lab + '<textarea data-a="in" data-k="' + f.k + '" rows="2">' + esc(val == null ? '' : val) + '</textarea>');
  return '';
}
function vStep(i) {
  var s = G.steps[i], v = cur(), h = '<h2>' + s.ic + ' ' + esc(s.t) + ' <span class="small" style="font-weight:400">· khoảng ' + s.m + ' phút</span></h2>' + doBlock(s), cnt = [];
  var flush = function () { if (cnt.length) { h += '<div class="cg">' + cnt.join('') + '</div><div style="height:12px"></div>'; cnt = []; } };
  s.f.forEach(function (f) {
    if (f.grp) { flush(); h += '<h3>' + esc(f.grp) + '</h3>'; }
    if (f.t === 'count') { var val = v.d[f.k]; cnt.push('<div class="cn"><div class="cl">' + esc(f.l) + '</div><div class="cr"><button type="button" data-a="cnt" data-k="' + f.k + '" data-d="-1" aria-label="Bớt">−</button><button type="button" class="nv' + (val == null ? ' e' : '') + '" data-a="cnt0" data-k="' + f.k + '" id="c_' + f.k + '">' + (val == null ? '–' : val) + '</button><button type="button" data-a="cnt" data-k="' + f.k + '" data-d="1" aria-label="Thêm">+</button></div></div>'); return; }
    flush(); h += fieldH(f, v);
  });
  flush();
  if (i === 7) { var x = ven(v.venue); h += '<div class="card"><b>Nhắc: 3 việc riêng của ' + esc(x.n) + '</b><ul class="t" style="margin-top:6px">' + x.tasks.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>'; }
  return h + '<p class="why">🎯 ' + esc(s.why) + '</p>';
}
function applyShow() {
  var v = cur(); if (!v) return;
  [].forEach.call(document.querySelectorAll('[data-show]'), function (el) { var p = el.dataset.show.split('='); el.hidden = v.d[p[0]] !== p[1]; });
}
function vReview() {
  var v = cur(), n = needs(v), miss = n.filter(function (x) { return !x.ok; });
  var h = '<h2>Xem lại trước khi nộp</h2>' + (miss.length ? '<p>Còn <b>' + miss.length + '</b> mục cần bổ sung. Bạn vẫn nộp được, nhưng phiếu đủ thì dữ liệu mới dùng được.</p>' : '<div class="tsum">✓ Đã đủ mọi mục cần thiết. Bấm "Nộp phiếu".</div>');
  h += '<div class="card" style="margin-top:12px">' + n.map(function (x) { return '<div class="chk ' + (x.ok ? 'ok' : 'no') + '"><div class="ci">' + (x.ok ? '✓' : '✗') + '</div><div class="cg2">' + esc(x.l) + '<div class="small">Bước ' + (x.s + 1) + ': ' + esc(G.steps[x.s].t) + '</div></div>' + (x.ok ? '' : '<button type="button" data-a="dot" data-i="' + x.s + '">Sửa</button>') + '</div>'; }).join('') + '</div>';
  var pp = pendingCounts(); h += '<p class="small">Ảnh đã chụp: ' + v.ph.length + '. Ảnh chưa gửi: ' + pp.p + '.</p>';
  return h;
}
function doneStatus() {
  var c = pendingCounts(), n = c.v + c.p + c.d;
  if (!S.k || authBad) return '<div class="card" style="border-color:var(--er)"><b>Chưa gửi được:</b> link thiếu mã hoặc sai mã. Mở lại bằng link/QR Tuấn gửi.</div>';
  if (!navigator.onLine) return '<div class="card" style="border-color:var(--wn)"><b>Chưa có mạng.</b> Phiếu và ' + c.p + ' ảnh đang nằm trong máy bạn. Có mạng sẽ tự gửi. Đừng xóa dữ liệu trình duyệt.</div>';
  if (n) return '<div class="card" style="border-color:var(--wn)"><b>Đang gửi lên Google Sheet…</b> còn ' + c.v + ' phiếu và ' + c.p + ' ảnh. Giữ trang mở và có mạng.</div>';
  return '<div class="tsum">✓ Phiếu và toàn bộ ảnh đã lên Google Sheet.</div>';
}
function vDone() { var v = cur(); return '<h1>Cảm ơn ' + esc(S.name) + '!</h1><p>Phiếu <b>' + esc(ven(v.venue).n) + '</b> đã được nộp.</p><div id="done">' + doneStatus() + '</div><button type="button" class="big" data-a="home">Về trang chính</button><button type="button" class="big o" data-a="reopen">Mở lại để sửa phiếu</button><p class="small">Mã phiếu: ' + esc(v.id) + '</p>'; }
function vGuide() {
  var h = '<h1>Đi trinh sát trong 1 giờ</h1><p>Bạn đi như khách thật, ghi lại điều mình <b>thấy</b> và <b>đo được</b>. Công cụ này thay giấy bút: mọi thứ tự lưu và gửi lên Google Sheet.</p><h3>6 quy tắc</h3><div class="card">';
  G.rules.forEach(function (r) { h += '<div class="rl"><div class="ri">' + r[0] + '</div><div><b>' + esc(r[1]) + '</b>' + esc(r[2]) + '</div></div>'; });
  h += '</div><h3>8 bước (khoảng ' + G.steps.reduce(function (a, s) { return a + s.m; }, 0) + ' phút, chưa kể chờ món)</h3><div class="card tl2">';
  G.steps.forEach(function (s, i) { h += '<div class="tk"><b>' + (i + 1) + '. ' + s.ic + ' ' + esc(s.t) + '</b> · ' + s.m + ' phút<br><span class="small">' + esc(s.do[0]) + '</span></div>'; });
  h += '</div><h3>Mẹo dùng trên điện thoại</h3><div class="card"><ul class="t"><li><b>Thêm vào màn hình chính:</b> iPhone: Safari → nút Chia sẻ → "Thêm vào MH chính". Android: Chrome → ⋮ → "Thêm vào màn hình chính".</li><li><b>Mất mạng:</b> vẫn ghi bình thường. Góc trên có chữ "⚠ Chưa có mạng". Có mạng lại sẽ tự gửi.</li><li><b>Nhập giá:</b> gõ "45" hoặc "45k" đều được.</li><li><b>Sai thì sửa:</b> chạm vào số bước ở thanh trên để quay lại.</li></ul></div>';
  h += '<h3>Các từ hay gặp</h3><div class="card">' + G.help.map(function (x) { return '<p><b>' + esc(x[0]) + ':</b> ' + esc(x[1]) + '</p>'; }).join('') + '</div><button type="button" class="big" data-a="readok">Đã hiểu, về trang chính</button>';
  return h;
}
function vQr() {
  var url = location.origin + location.pathname + '#k=' + S.k, svg = '';
  try { var q = qrcode(0, 'M'); q.addData(url); q.make(); svg = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); } catch (e) { svg = '<p>Không tạo được mã QR.</p>'; }
  return '<h2>Gửi cho bạn đi cùng</h2><p>Bạn kia quét mã này bằng camera điện thoại là dùng được ngay.</p><div class="qr">' + svg + '</div><div class="kn" style="margin:12px 0">' + esc(url) + '</div><button type="button" class="big" data-a="copy">Sao chép link</button><p class="small">Ai có link này đều gửi được phiếu. Chỉ gửi cho người đi trinh sát.</p>';
}

// ---------- sự kiện ----------
var actions = {
  savename: function () { var n = $('#nm').value.trim(); if (n.length < 2) { toast('Nhập tên của bạn nhé'); return; } S.name = n; save(); render(); },
  rename: function () { dlg('<h2>Đổi tên</h2><input type="text" id="nm2" maxlength="40" value="' + esc(S.name) + '">', [{ t: 'Hủy' }, { t: 'Lưu', c: 'p', fn: function () { var n = $('#nm2') ? $('#nm2').value.trim() : ''; if (n.length >= 2) { S.name = n; save(); render(); } } }]); },
  guide: function () { go({ t: 'guide' }); },
  readok: function () { S.read = 1; save(); go({ t: 'home' }); },
  qr: function () { go({ t: 'qr' }); },
  copy: function () { var u = location.origin + location.pathname + '#k=' + S.k; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(function () { toast('Đã sao chép link'); }).catch(function () { toast('Giữ vào dòng link để sao chép'); }); },
  venue: function (t) { go({ t: 'brief', id: t.dataset.id }); },
  bslot: function (t) { [].forEach.call(document.querySelectorAll('[data-a=bslot]'), function (b) { b.classList.toggle('s', b === t); }); V.slot = t.dataset.v; },
  start: function (t) {
    var id = t.dataset.id, x = ven(id), name = '';
    if (id === 'kh') { name = ($('#qk').value || '').trim(); if (name.length < 2) { toast('Nhập tên quán trước nhé'); return; } }
    var begin = function () { var v = newVisit(id); if (V.slot) v.d.slot = V.slot; else { var s = document.querySelector('[data-a=bslot].s'); if (s) v.d.slot = s.dataset.v; } if (name) v.d.quan_khac = name; touch(v); goStep(0); };
    var c = cur(); if (c && isDraft(c)) { dlg('<h2>Bỏ phiếu đang làm?</h2><p>Phiếu ' + esc(ven(c.venue).n) + ' chưa nộp sẽ bị bỏ.</p>', [{ t: 'Giữ phiếu cũ' }, { t: 'Bỏ và bắt đầu mới', c: 'p', fn: function () { dropVisit(c); begin(); } }]); return; }
    begin();
  },
  resume: function () { goStep(cur().step || 0); },
  drop: function () { var c = cur(); dlg('<h2>Bỏ phiếu này?</h2><p>Dữ liệu đã nhập sẽ mất.</p>', [{ t: 'Giữ lại' }, { t: 'Bỏ phiếu', c: 'p', fn: function () { dropVisit(c); render(); } }]); },
  open: function (t) { S.cur = t.dataset.id; save(); goStep(0); },
  reopen: function () { var v = cur(); v.st = 'Đang điền'; delete v.t1; touch(v); goStep(0); },
  home: function () { go({ t: 'home' }); },
  back: function () { history.length > 1 ? history.back() : go({ t: 'home' }, true); },
  prev: function () { if (V.t === 'review') goStep(G.steps.length - 1); else goStep(V.i - 1); },
  next: function () { if (V.i === G.steps.length - 1) go({ t: 'review' }); else goStep(V.i + 1); },
  dot: function (t) { goStep(+t.dataset.i); },
  help: function () { var s = V.t === 'step' ? G.steps[V.i] : null, h = '<h2>Giải thích</h2>'; if (s) { h += '<p><b>' + esc(s.t) + ':</b> ' + esc(s.why) + '</p>' + s.help.map(function (x) { return '<p><b>' + esc(x[0]) + ':</b> ' + esc(x[1]) + '</p>'; }).join('') + '<hr style="border:0;border-top:1px solid var(--line)">'; } h += G.help.map(function (x) { return '<p><b>' + esc(x[0]) + ':</b> ' + esc(x[1]) + '</p>'; }).join(''); dlg(h, [{ t: 'Đóng', c: 'p' }]); },
  sync: function () { authBad = false; failed = false; backoff = 0; var c = pendingCounts(); if (!navigator.onLine) toast('Chưa có mạng. Phiếu vẫn nằm trong máy.'); else if (!(c.v + c.p + c.d)) toast('Mọi thứ đã lên Google Sheet.'); else toast('Đang gửi…'); pump(); },
  chip: function (t) { var k = t.dataset.k, v = t.dataset.v, cv = cur().d[k]; setD(k, cv === v ? null : v); [].forEach.call(document.querySelectorAll('[data-a=chip][data-k="' + k + '"]'), function (b) { b.classList.toggle('s', b.dataset.v === cur().d[k]); }); applyShow(); },
  multi: function (t) { var k = t.dataset.k, v = t.dataset.v, a = (cur().d[k] || []).slice(), i = a.indexOf(v), f = FM[k]; if (i >= 0) a.splice(i, 1); else { if (f.max && a.length >= f.max) { toast('Chọn tối đa ' + f.max); return; } a.push(v); } setD(k, a); t.classList.toggle('s', i < 0); },
  score: function (t) { var k = t.dataset.k, raw = t.dataset.v, v = isNaN(raw) ? raw : +raw; setD(k, cur().d[k] === v ? null : v); [].forEach.call(document.querySelectorAll('[data-a=score][data-k="' + k + '"]'), function (b) { var bv = isNaN(b.dataset.v) ? b.dataset.v : +b.dataset.v; b.classList.toggle('s', bv === cur().d[k]); }); },
  cnt: function (t) { var k = t.dataset.k, d = +t.dataset.d, c = cur().d[k], n = c == null ? (d > 0 ? 1 : 0) : Math.max(0, c + d); setD(k, n); showCnt(k); },
  cnt0: function (t) { var k = t.dataset.k; if (cur().d[k] == null) { setD(k, 0); showCnt(k); } },
  pref: function (t) { var k = t.dataset.k; setD(k, +t.dataset.v); refreshPrice(k); },
  pno: function (t) { var k = t.dataset.k; setD(k, cur().d[k] === 'x' ? null : 'x'); refreshPrice(k); },
  stamp: function (t) { var k = t.dataset.k, v = cur(), set = function () { v.d[k] = Date.now(); touch(v); refreshTimers(); if (k === 't_tra' && !v.d.t_hang) toast('Bạn chưa bấm nút 1, nên xếp hàng sẽ để trống.'); if (k === 't_nhan' && !v.d.t_tra) toast('Bạn chưa bấm nút 2, nên chờ món sẽ để trống.'); }; if (v.d[k]) dlg('<h2>Bấm lại?</h2><p>Giờ đã bấm lúc ' + hms(v.d[k]) + ' sẽ bị thay bằng giờ bây giờ.</p>', [{ t: 'Giữ giờ cũ' }, { t: 'Bấm lại', c: 'p', fn: set }]); else set(); },
  cam: function (t) { openFile(t.dataset.k, true); },
  pick: function (t) { openFile(t.dataset.k, false); },
  phx: function (t) { removePhoto(t.dataset.id); },
  submit: function () {
    var v = cur(), miss = needs(v).filter(function (x) { return !x.ok; }), fin = function () { v.t1 = Date.now(); v.st = 'Đã nộp'; touch(v); schedulePump(0); go({ t: 'done' }); };
    if (miss.length) dlg('<h2>Còn thiếu ' + miss.length + ' mục</h2><ul class="t">' + miss.slice(0, 6).map(function (x) { return '<li>' + esc(x.l) + '</li>'; }).join('') + '</ul>', [{ t: 'Quay lại bổ sung' }, { t: 'Vẫn nộp', c: 'p', fn: fin }]); else fin();
  }
};
function dropVisit(v) { v.ph.forEach(function (p) { delBlob(p.id); if (p.st === 'ok') S.dels.push({ id: p.id }); }); v.ph = []; v.st = 'Đã hủy'; if (S.cur === v.id) S.cur = ''; touch(v); schedulePump(0); }
function showCnt(k) { var e = $('#c_' + k), val = cur().d[k]; if (e) { e.textContent = val == null ? '–' : val; e.classList.toggle('e', val == null); } }
function refreshPrice(k) {
  var v = cur(), val = v.d[k], card = $('[data-k="' + k + '"][data-a=in]'); if (!card) return; var row = card.closest('.prow'), ref = row.querySelector('.pref'), no = row.querySelector('.pno');
  card.disabled = val === 'x'; card.value = typeof val === 'number' ? val : ''; if (ref) ref.classList.toggle('s', val === +ref.dataset.v); no.classList.toggle('s', val === 'x'); pcnt();
}
function pcnt() { var e = $('#pcnt'), v = cur(); if (e) { e.textContent = answeredPrices(v) + '/' + G.priceKeys.length; e.classList.toggle('ok', answeredPrices(v) >= FM.prices.need); } renderTop(); }
function refreshTimers() { var f = FM.timers, v = cur(), box = $('.tm'); if (!box) return; var wrap = box.parentNode; var tmp = document.createElement('div'); tmp.innerHTML = timersH(f, v); wrap.parentNode.replaceChild(tmp.firstChild, wrap); renderTop(); }
function onInput(t, final) {
  var k = t.dataset.k, f = FM[k] || {}, isNum = t.tagName === 'INPUT';
  if (isNum) { var m = t.dataset.m || f.m || 'n', n = parseNum(t.value, m); if (n != null && f.max && n > f.max) { if (final) toast('Số này lớn quá (tối đa ' + f.max + '). Kiểm tra lại nhé.'); return; } if (t.value.trim() === '') setD(k, null); else if (n != null) { setD(k, n); if (final) { t.value = n; if (m === 'p' && (n < 10 || n > 150)) toast('Giá ' + n + ' nghìn có vẻ lạ. Nhập theo nghìn đồng, ví dụ 45 hoặc 45k.'); } } else if (final) { toast('Chưa hiểu số này. Gõ số, ví dụ 45.'); } if (m === 'p') { var rf = t.closest('.prow').querySelector('.pref'); if (rf) rf.classList.toggle('s', cur().d[k] === +rf.dataset.v); pcnt(); } }
  else setD(k, t.value.trim().slice(0, 500));
}
$('#app').addEventListener('click', function (e) { var t = e.target.closest('[data-a]'); if (!t || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return; var a = actions[t.dataset.a]; if (a) a(t, e); });
$('#top').addEventListener('click', function (e) { var t = e.target.closest('[data-a]'); if (t && actions[t.dataset.a]) actions[t.dataset.a](t, e); });
$('#bar').addEventListener('click', function (e) { var t = e.target.closest('[data-a]'); if (t && actions[t.dataset.a]) actions[t.dataset.a](t, e); });
$('#app').addEventListener('input', function (e) { var t = e.target; if (t.dataset && t.dataset.a === 'in') onInput(t, false); });
$('#app').addEventListener('change', function (e) { var t = e.target; if (t.dataset && t.dataset.a === 'in') onInput(t, true); });

// ---------- ảnh ----------
var FILE = $('#file'), photoSec = null;
function openFile(sec, cam) { photoSec = sec; if (cam) { FILE.setAttribute('capture', 'environment'); FILE.multiple = false; } else { FILE.removeAttribute('capture'); FILE.multiple = true; } FILE.value = ''; FILE.click(); }
FILE.addEventListener('change', function () { var sec = photoSec; [].slice.call(FILE.files || []).forEach(function (f) { addPhoto(sec, f); }); });
function refreshPhotos(sec) { var el = document.querySelector('[data-ph="' + sec + '"]'); if (!el) return; var tmp = document.createElement('div'); tmp.innerHTML = photoH(FM[sec], cur()); el.parentNode.replaceChild(tmp.firstChild, el); renderTop(); }
function addPhoto(sec, file) {
  var v = cur(); if (!v) return;
  compress(file).then(function (r) {
    var id = v.id + '-' + sec + '-' + rnd(4);
    return putBlob(id, r.blob).then(function () { v.ph.push({ id: id, sec: sec, th: r.thumb, st: 'q' }); touch(v); refreshPhotos(sec); schedulePump(300); });
  }).catch(function () { toast('Không đọc được ảnh này. Thử chụp lại.'); });
}
function removePhoto(id) {
  var v = cur(), p = v.ph.filter(function (x) { return x.id === id; })[0]; if (!p) return;
  dlg('<h2>Xóa ảnh này?</h2><div class="th" style="width:120px;height:120px"><img src="' + p.th + '" alt=""></div>', [{ t: 'Giữ' }, { t: 'Xóa', c: 'p', fn: function () { v.ph.splice(v.ph.indexOf(p), 1); delBlob(id); if (p.st === 'ok') S.dels.push({ id: id }); touch(v); refreshPhotos(p.sec); } }]);
}

// ---------- chạy ----------
setInterval(function () { var e = $('#tsum'); if (e && V.t === 'step' && cur()) e.innerHTML = tsum(cur()); }, 1000);
document.addEventListener('focusin', function (e) { if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== 'file') document.body.classList.add('kb'); });
document.addEventListener('focusout', function () { setTimeout(function () { var a = document.activeElement; if (!a || !/^(INPUT|TEXTAREA)$/.test(a.tagName)) document.body.classList.remove('kb'); }, 80); });
window.addEventListener('online', function () { backoff = 0; updPill(); pump(); });
window.addEventListener('offline', updPill);
document.addEventListener('visibilitychange', function () { if (!document.hidden) { updPill(); pump(); } });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
try { history.replaceState({ t: 'home' }, ''); } catch (e) {}
render(true); schedulePump(800);
window.GMDBG = { S: function () { return S; }, row: row, needs: needs, pump: pump };
})();
