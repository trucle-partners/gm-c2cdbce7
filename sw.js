// Giữ vỏ ứng dụng trong máy để mở được khi mất mạng. Ưu tiên bản mới từ mạng, không có mạng thì dùng bản lưu.
var V = 'gm-shell-3';
var SHELL = ['./', 'index.html', 'style.css?v=3', 'spec.js?v=3', 'qr.js?v=3', 'app.js?v=3', 'icon-192.png', 'manifest.webmanifest'];
self.addEventListener('install', function (e) { e.waitUntil(caches.open(V).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); })); });
self.addEventListener('activate', function (e) { e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); })); });
self.addEventListener('fetch', function (e) {
  var r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(fetch(r).then(function (res) { var cp = res.clone(); caches.open(V).then(function (c) { c.put(r, cp); }); return res; }).catch(function () { return caches.match(r, { ignoreSearch: false }).then(function (m) { return m || caches.match('index.html'); }); }));
});
