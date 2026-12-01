// 電波がないときでもアプリを開けるようにする（https で公開したときに働く）
const CACHE = "genba-v32";
const FILES = ["./", "index.html", "app.js", "config.js", "manifest.webmanifest", "icons/icon-192-v32.png", "icons/icon-512-v32.png", "icons/apple-touch-icon-v32.png", "office.html", "office.js", "pc.html", "pc.js", "lib/qrcode.js", "lib/jsQR.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
