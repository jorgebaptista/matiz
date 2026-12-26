// Build {{version}}, taken from the saved files, so a changed game makes browsers save it again.
// Other projects can share this origin: only touch this cache and the paths listed here.
const CACHE = "matiz-game";
const FILES = {{files}};
// Daily pages repeat the game, so offline visits open the saved game at today's words instead.
const DAILY = {{daily}};
const SLOW_NETWORK = 3000;
const address = path => new URL(path, self.registration.scope).href;

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE)
    // Revalidate instead of trusting the browser's copy, which may predate this publish.
    .then(cache => cache.addAll(FILES.map(path => new Request(address(path), { cache: "no-cache" }))))
    // Every page is self-contained, so replacing the worker cannot mix two versions.
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE), current = new Set(FILES.map(address));
    for (const request of await cache.keys()) if (!current.has(request.url)) await cache.delete(request);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (event.request.method !== "GET" || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const path = url.pathname.slice(scope.pathname.length).replace(/(^|\/)index\.html$/, "$1");
  if (FILES.includes(path)) event.respondWith(latest(event, path));
  else if (event.request.mode === "navigate" && Object.hasOwn(DAILY, path)) event.respondWith(latest(event, null, DAILY[path]));
});

/** Prefer the published page. Use the saved copy when the network is missing, failing or too slow. */
async function latest(event, path, daily) {
  const network = fetch(event.request);
  const cache = await caches.open(CACHE);
  const saved = daily ? Response.redirect(address(daily + "?mode=daily")) : await cache.match(address(path));
  if (path !== null) event.waitUntil(network.then(response => {
    // A challenge link's query does not change the page, so save one copy without it.
    if (response.ok) return cache.put(address(path), response.clone());
  }).catch(error => console.warn("Matiz could not refresh its offline copy", error)));
  if (!saved) return network;
  let timer;
  const slow = new Promise(resolve => { timer = setTimeout(resolve, SLOW_NETWORK, saved); });
  const fresh = network.then(response => response.ok ? response : saved, () => saved);
  return Promise.race([fresh, slow]).finally(() => clearTimeout(timer));
}
