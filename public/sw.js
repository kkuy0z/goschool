const CACHE_NAME = "goschool-shell-v2";
const APP_SHELL = [
  "/",
  "/inicio.html",
  "/login.html",
  "/manifest.webmanifest",
  "/icons/goschool.svg",
  "/design-system.css",
  "/global-theme.css",
  "/auth.js",
  "/theme.js",
  "/preferences.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith("goschool-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // API e autenticação sempre consultam a rede; não armazenar dados escolares offline.
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("/inicio.html"))
    );
    return;
  }

  // CSS, JavaScript e demais recursos: priorizar sempre a versão publicada.
  // O cache é usado apenas quando a rede estiver indisponível.
  event.respondWith(
    fetch(request).then((response) => {
      if (response.ok && response.type === "basic") {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
      }
      return response;
    }).catch(() => caches.match(request))
  );
});
