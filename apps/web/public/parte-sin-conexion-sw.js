// Only this generic document is cached. Authenticated pages, responses and drafts never enter Cache Storage.
const shell = "/parte-sin-conexion.html";
const cacheName = "bloqer-jobsite-shell-v1";

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const response = await fetch(shell, { cache: "no-store", credentials: "omit", redirect: "error" });
    if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) throw new Error("Offline shell unavailable");
    const cache = await caches.open(cacheName);
    await cache.put(shell, response);
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET" || event.request.mode !== "navigate") return;
  const url = new URL(event.request.url);
  const book = new URL(self.registration.scope).pathname;
  if (url.origin !== self.location.origin || !url.pathname.startsWith(book)) return;
  const tail = url.pathname.slice(book.length);
  if (!(tail === "/nuevo" || /^\/[\w-]+\/editar$/.test(tail) || (tail === "" && url.searchParams.get("create") === "1"))) return;
  event.respondWith(fetch(event.request).catch(async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(shell)) ?? Response.error();
  }));
});
