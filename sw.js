/* 鏃ョ▼鏃ュ巻 路 Service Worker
   鐩爣锛氳鍒?iPhone 涓诲睆 / 鐢佃剳妗岄潰鍚庤兘蹇€熸墦寮€锛屾柇缃戜篃鑳界湅宸叉湁鍐呭銆?*/
const VERSION = 'v8';
const CACHE = 'sched-' + VERSION;
const SHELL = [
  '/',
  '/index.html',
  '/app.js',
  '/sb.js',
  '/config.js',
  '/qr.js',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon.ico'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;

  // 鍚屾鎺ュ彛姘歌繙璧扮綉缁滐紙浜戠鏁版嵁 / 璐﹀彿鎺ュ彛缁濅笉鑳借缂撳瓨锛?  if (url.pathname.startsWith('/api/')
   || url.pathname.startsWith('/rest/')
   || url.pathname.startsWith('/auth/')) return;

  // 鎵撳紑椤甸潰锛氱綉缁滀紭鍏堬紝鏂綉鍥為€€缂撳瓨
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('/index.html').then((r) => r || caches.match('/')))
    );
    return;
  }

  // 闈欐€佹枃浠讹細缃戠粶浼樺厛锛堢粫杩?HTTP 缂撳瓨锛夛紝鎷夸笉鍒板啀閫€鍥炵紦瀛?  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('/index.html')))
  );
});
