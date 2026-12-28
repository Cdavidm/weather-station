/* Offline support: app shell cache-first; data and APIs network-first with cached fallback. */
const VERSION = "ws-v8";
const SHELL = [
  "./", "index.html", "css/app.css", "js/icons.js", "js/weather.js", "js/moon.js", "js/maps.js", "js/app.js", "js/kiosk.js", "css/kiosk.css",
  "vendor/leaflet/leaflet.js", "vendor/leaflet/leaflet.css", "vendor/suncalc.js",
  "vendor/fonts/inter-latin-400-normal.woff2", "vendor/fonts/inter-latin-600-normal.woff2",
  "vendor/fonts/playfair-display-latin-700-normal.woff2",
  "data/countries.geojson", "data/states.geojson", "data/us-states.geojson", "manifest.webmanifest", "icons/icon-192.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== "ws-data").map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  const isShell = url.origin === location.origin && !url.pathname.includes("/data/") || /\.geojson$/.test(url.pathname);
  if (isShell) {
    // Network first (bypassing the HTTP cache) so code updates show on the next open;
    // cached copy only when offline.
    e.respondWith(caches.open(VERSION).then(async (c) => {
      try {
        const r = await fetch(e.request, { cache: "no-cache" });
        if (r.ok) c.put(e.request, r.clone());
        return r;
      } catch (err) {
        const hit = await c.match(e.request, { ignoreSearch: true });
        if (hit) return hit;
        throw err;
      }
    }));
    return;
  }
  // Data files and APIs: network first, fall back to the last good copy.
  e.respondWith(caches.open("ws-data").then(async (c) => {
    const key = url.origin + url.pathname + (url.origin === location.origin ? "" : url.search);
    try {
      const r = await fetch(e.request);
      if (r.ok) c.put(key, r.clone());
      return r;
    } catch (err) {
      const hit = await c.match(key);
      if (hit) return hit;
      throw err;
    }
  }));
});
