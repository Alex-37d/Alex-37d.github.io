/* 闁哄啨鍎抽埢濂稿籍閵夈儱鍧?鐠?Service Worker
   闁烩晩鍠楅悥锝夋晬濮樻剚妫呴柛?iPhone 濞戞捁顕ч惈?/ 闁活澀绲婚崜鍐差浖瀹€鍕〃闁告艾姘﹂崗妯跨疀椤愶腹鍋撻悢绋库叺鐎殿喒鍋撻柨娑樻湰閺屽洨绱旈幋婊呯槏闁煎磭鏅﹢鍛啅閸欏绠掗柛鎰噹椤旀劙濡?*/
const VERSION = 'v11';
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

  // 闁告艾鏈鐐哄箳閵夈儱缍撴慨妯荤摃缁绘瑧鎸ч幍顔剧Ч缂備焦绮ｇ槐娆愮閹寸媭浼傞柡浣哄瀹?/ 閻犳劧绠戣ぐ鍧楀箳閵夈儱缍撶紓浣圭箑缁楀鎳楅崐鐕佹蕉缂傚倹鎸搁悺銊╂晬?  if (url.pathname.startsWith('/api/')
   || url.pathname.startsWith('/rest/')
   || url.pathname.startsWith('/auth/')) return;

  // 闁瑰灚鎸哥槐鎴炪亜閻㈠憡妗ㄩ柨娑欐皑缂嶅绱掑鈧槐顓㈠礂閸剛绀夐柡鍌ゅ幘缂嶅宕堕悙琛″亾閳ь剛绱撻幘宕囨憼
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

  // 闂傚牊鐟﹂埀顑跨劍閺嬪啯绂掔拋鍦獥缂傚啯鍨圭划鑸靛濡搫甯ラ柨娑樼墢缁偅娼?HTTP 缂傚倹鎸搁悺銊╂晬婢舵稓绀夐柟宄般仒缁楀宕氶弶鍨櫃闂侇偀鍋撻柛銉у仧缁憋妇鈧?  event.respondWith(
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
