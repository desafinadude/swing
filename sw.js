// Service worker: network-first so new deploys show up immediately,
// with a cache fallback so the game also plays offline once it has been loaded.
const CACHE = 'swing-v3';
const CORE = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css',
  'js/main.js', 'js/ui.js', 'js/music.js', 'js/combat.js', 'js/run.js', 'js/cards.js', 'js/audio.js', 'js/rng.js',
  'data/cards.json', 'data/enemies.json', 'data/relics.json', 'data/drinks.json', 'data/events.json',
  'data/eras.json', 'data/characters.json', 'data/statuses.json', 'data/theme.json', 'data/banter.json',
  'assets/icons/app/icon-192.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === location.origin;
  const isFont = url.hostname.endsWith('googleapis.com') || url.hostname.endsWith('gstatic.com');
  if (!sameOrigin && !isFont) return;
  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok || res.type === 'opaque') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: sameOrigin }).then(r => r || caches.match('index.html')))
  );
});
