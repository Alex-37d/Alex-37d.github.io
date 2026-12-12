/* 閺冦儳鈻奸弮銉ュ坊 璺?Service Worker
   閻╊喗鐖ｉ敍姘愁棅閸?iPhone 娑撹鐫?/ 閻絻鍓冲宀勬桨閸氬氦鍏樿箛顐︹偓鐔稿ⅵ瀵偓閿涘本鏌囩純鎴滅瘍閼崇晫婀呭鍙夋箒閸愬懎顔愰妴?*/
const VERSION = 'v10';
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

  // 閸氬本顒為幒銉ュ經濮樻瓕绻欑挧鎵秹缂佹粣绱欐禍鎴狀伂閺佺増宓?/ 鐠愶箑褰块幒銉ュ經缂佹繀绗夐懗鍊燁潶缂傛挸鐡ㄩ敍?  if (url.pathname.startsWith('/api/')
   || url.pathname.startsWith('/rest/')
   || url.pathname.startsWith('/auth/')) return;

  // 閹垫挸绱戞い鐢告桨閿涙氨缍夌紒婊€绱崗鍫礉閺傤厾缍夐崶鐐衡偓鈧紓鎾崇摠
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

  // 闂堟瑦鈧焦鏋冩禒璁圭窗缂冩垹绮舵导妯哄帥閿涘牏绮潻?HTTP 缂傛挸鐡ㄩ敍澶涚礉閹峰じ绗夐崚鏉垮晙闁偓閸ョ偟绱︾€?  event.respondWith(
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
