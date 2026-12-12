/* 闂佸搫鍟ㄩ崕鎶藉煝婵傜绫嶉柕澶堝劚閸?閻?Service Worker
   闂佺儵鏅╅崰妤呮偉閿濆鏅慨妯诲墯濡懘鏌?iPhone 婵炴垶鎹侀褔鎯?/ 闂佹椿婢€缁插宕滈崘宸禆鐎光偓閸曨剚銆冮梺鍛婅壘濮橈箓宕楀Ο璺ㄧ杸妞ゆ劧鑵归崑鎾绘偄缁嬪簱鍙洪悗娈垮枓閸嬫捇鏌ㄥ☉妯绘拱闁哄苯娲ㄧ槐鏃堝箣濠婂懐妲忛梺鐓庣－閺咁偄锕㈤崨顓у晠闁告瑥顦扮粻鎺楁煕閹邦剚鍣规い鏃€鍔欐俊?*/
const VERSION = 'v12';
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

  // 闂佸憡鑹鹃張顒勵敆閻愬搫绠抽柕澶堝劚缂嶆挻鎱ㄥΟ鑽ゆ憙缂佺粯鐟ч幐褔骞嶉鍓х紓鍌欑劍缁絿妲愬▎鎰洸闁瑰濯导鍌炴煛娴ｅ搫顣肩€?/ 闁荤姵鍔х粻鎴ｃ亹閸ф绠抽柕澶堝劚缂嶆挾绱撴担鍦畱缂佹顦甸幊妤呭磹閻曚焦钑夌紓鍌氬€归幐鎼佹偤閵娾晜鏅?  if (url.pathname.startsWith('/api/')
   || url.pathname.startsWith('/rest/')
   || url.pathname.startsWith('/auth/')) return;

  // 闂佺懓鐏氶幐鍝ユ閹寸偑浜滈柣銏犳啞濡椼劑鏌ㄥ☉娆愮殤缂傚秴顦辩槐鎺戭煥閳ь剛妲愰銏犵闁割偒鍓涚粈澶愭煛閸屻倕骞樼紓宥咁樀瀹曞爼鎮欑悰鈥充壕闁逞屽墰缁辨捇骞樺畷鍥ㄦ喖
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

  // 闂傚倸鐗婇悷锕傚焵椤戣法鍔嶉柡瀣暞缁傛帞鎷嬮崷顓犵崶缂傚倸鍟崹鍦垝閼搁潧顕辨俊顖氭惈鐢儵鏌ㄥ☉妯煎ⅱ缂侇噮鍋呭?HTTP 缂傚倸鍊归幐鎼佹偤閵娾晜鏅鑸电〒缁€澶愭煙瀹勮埇浠掔紒妤€顦靛畷姘跺级閸喗娅冮梻渚囧亐閸嬫捇鏌涢妷褍浠х紒鎲嬪閳?  event.respondWith(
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
