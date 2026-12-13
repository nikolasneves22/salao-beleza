/* Studio Essência — service worker com allowlist (13/12/2026)
   - Cache SOMENTE de arquivos estáticos da lista abaixo (casco do app)
   - Navegação: rede primeiro, cache só como reserva offline
   - NUNCA guarda dados pessoais, agendamentos ou respostas de API
   - Ao publicar versão nova, troque o número da versão abaixo. */
const VERSION = "studio-essencia-v3";
const SHELL = ["/", "/manifest.webmanifest", "/favicon.png",
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png"];
// Só estes caminhos/extensões podem entrar no cache:
const cacheable = (url) =>
  SHELL.includes(url.pathname) ||
  (url.pathname.startsWith("/assets/") &&
    /\.(js|css|png|jpg|jpeg|webp|svg|woff2?)$/.test(url.pathname)) ||
  url.pathname.startsWith("/icons/");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Supabase/WhatsApp: rede
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put("/", copy));
          return res;
        })
        .catch(() => caches.match("/"))
    );
    return;
  }

  if (!cacheable(url)) return; // fora da allowlist: rede, sem cache

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
