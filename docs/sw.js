/* オフラインでも最後に開いた予想と収支を見られるようにする（常にネット優先）
   サッカー予想ブックと同じドメインなので、キャッシュ名は "nba-" で始めて自分のものだけ消す */
const CACHE = "nba-yosou-v1";
const SHELL = ["./", "./index.html", "./js/app.js", "./js/handicap.js", "./manifest.webmanifest", "./icons/icon-192.png"];
const key = (url) => { const u = new URL(url); u.search = ""; return u.toString(); };

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((p) => fetch(p).then((r) => r.ok && c.put(key(new URL(p, self.location).toString()), r)).catch(() => {})))));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.indexOf("nba-yosou-") === 0 && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  if (!req.url.startsWith(self.registration.scope)) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key(req.url), copy)); }
      return res;
    }).catch(() => caches.match(key(req.url), { cacheName: CACHE }).then((r) => r || caches.match(key(new URL("./index.html", self.location).toString()), { cacheName: CACHE })))
  );
});
