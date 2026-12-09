const CACHE_NAME = "goschool-shell-v9";
const APP_SHELL = [
  "/",
  "/perfis/compartilhado/inicio.html",
  "/perfis/compartilhado/login.html",
  "/perfis/compartilhado/escolher-escola.html",
  "/manifest.json",
  "/icons/goschool.svg",
  "/icons/pwa.svg",
  "/logo-simplificada.png",
  "/assets/css/design-system.css",
  "/assets/css/global-theme.css",
  "/assets/js/auth.js",
  "/assets/js/school-selector.js",
  "/assets/js/theme.js",
  "/assets/js/preferences.js"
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
      fetch(request).catch(async () => {
        const cachedPage = await caches.match("/perfis/compartilhado/inicio.html");
        return cachedPage || new Response("GoSchool está indisponível offline.", {
          status: 503,
          statusText: "Service Unavailable",
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      })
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
    }).catch(async () => {
      const cachedResource = await caches.match(request);
      return cachedResource || new Response("", {
        status: 504,
        statusText: "Gateway Timeout"
      });
    })
  );
});


self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) {}
  const title = data.title || "GoSchool";
  const options = {
    body: data.body || "Você tem um novo aviso.",
    icon: data.icon || "/logo-simplificada.png",
    badge: data.badge || "/logo-simplificada.png",
    tag: data.tag || "goschool-notification",
    data: { url: data.url || "/perfis/aluno/aluno.html" },
    renotify: true
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/perfis/aluno/aluno.html", self.location.origin).href;
  event.waitUntil((async () => {
    const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of clientsList) {
      if (client.url === target && "focus" in client) return client.focus();
    }
    if (self.clients.openWindow) return self.clients.openWindow(target);
  })());
});
