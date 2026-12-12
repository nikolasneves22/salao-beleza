/* Studio Essência — service worker seguro
   - Cache só do "casco" do app (HTML/JS/CSS/ícones do próprio site)
   - Navegação: rede primeiro (atualização chega na hora), cache só offline
   - NUNCA guarda dados pessoais, agendamentos ou respostas do Supabase/API
   - Ao publicar versão nova, troque o número da versão abaixo. */
const VERSION = "studio-essencia-v1";
const SHELL = ["/", "/manifest.webmanifest", "/favicon.png",
  "/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png"];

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
  if (request.method !== "GET") return; // agendamento/login nunca passam por cache
  const url = new URL(request.url);
  // Fora do próprio site (Supabase, WhatsApp etc.): sempre rede, sem cache
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Páginas: rede primeiro para não travar atualização; offline usa o casco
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

  // Arquivos estáticos do próprio site: cache rápido + atualização em segundo plano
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
