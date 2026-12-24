"use strict";
/* Chess Engine service worker: caches only this app's own files, so the
   installed web app works fully offline. */
const CACHE = "chess-engine-v1";
const ASSETS = [
  ".", "index.html", "styles.css", "app.js", "engine.js",
  "manifest.webmanifest", "icon-192.png", "icon-512.png",
  "icon-maskable-512.png", "apple-touch-icon.png",
];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE)
      .map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return;
  event.respondWith(caches.match(event.request, {ignoreSearch: true})
    .then((hit) => hit || fetch(event.request)));
});
