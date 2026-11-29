// Network-only service worker. It exists so Chrome/Edge/Samsung treat the hosted (https) controller
// as installable and fire beforeinstallprompt; it stores nothing (docs/03 §2). Never registered on
// the plain-http LAN origin (docs/11 Addendum A).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => event.respondWith(fetch(event.request)));
