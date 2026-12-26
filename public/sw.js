// Lets the game open without internet once it has been opened with it.
//
// Page, styles and code: always the newest from the network, the saved copy if
// there is no network. Pictures, sounds and music: the saved copy first, because
// they do not change. If you do change one, raise the number of ASSETS.

const CODE = 'mr-bomber-code';
const ASSETS = 'mr-bomber-assets-1';
const ASSET = /\/(gfx|sound|music|fonts|icons)\//;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('mr-bomber-') && name !== CODE && name !== ASSETS) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  // The first visit loads its files before this worker exists. The page sends
  // the list, so they are saved too.
  event.waitUntil((async () => {
    const saved = await Promise.all(event.data.map(async (url) => {
      const cache = await caches.open(ASSET.test(url) ? ASSETS : CODE);
      if (await cache.match(url)) return true;
      const response = await fetch(url).catch(() => null);
      if (!response?.ok) return false;
      await cache.put(url, response);
      return true;
    }));
    event.ports[0]?.postMessage(saved.every(Boolean));
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('/relay')) return;
  event.respondWith(ASSET.test(request.url) ? savedFirst(request) : networkFirst(request));
});

async function savedFirst(request) {
  const cache = await caches.open(ASSETS);
  const saved = await cache.match(request);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.status === 200) await cache.put(request, response.clone());
  return response;
}

async function networkFirst(request) {
  const cache = await caches.open(CODE);
  try {
    const response = await fetch(request);
    if (response.status === 200) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match(request, { ignoreSearch: true });
    if (saved) return saved;
    throw error;
  }
}
