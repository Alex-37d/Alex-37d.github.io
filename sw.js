/* 闂備礁鎼崯銊╁磿閹惰棄鐓濆┑鍌滎焾缁秹鏌曟径鍫濆姎闁?闁?Service Worker
   闂備胶鍎甸弲鈺呭窗濡ゅ懏鍋夐柨婵嗩槹閺咁剚鎱ㄥΟ璇插婵☆偄鎳橀弻?iPhone 濠电偞鍨堕幑渚€顢氳閹?/ 闂備焦妞垮鈧紒鎻掝煼瀹曟粓宕樺顔界閻庡厜鍋撻柛鏇ㄥ墯閵嗗啴姊洪崨濠呭婵﹫绠撳畷妤€螣鐠恒劎鏉稿銈嗗姧閼靛綊宕戦幘缁樺亜缂佸绨遍崣娲倵濞堝灝鏋撻柛瀣崌閺屻劌鈽夊Ο缁樻嫳闂佸搫鑻ú銊ф閺冨牆绠ｆ繝濠傛噽濡插繘姊洪悡搴ｏ紞闁哄拋鍋勯敃銏ゅ川椤撗冩櫊闂佸憡鐟ラˇ鎵不閹烘鐓曢柟閭﹀墯閸ｈ銇勯弮鈧崝娆愪繆?*/
const VERSION = 'v13';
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

  // 闂備礁鎲￠懝楣冨嫉椤掑嫷鏁嗛柣鎰惈缁犳娊鏌曟径鍫濆姎缂傚秵鎸婚幈銊ノ熼懡銈嗘啓缂備胶绮悷褔骞愯楠炲秹顢欓崜顬呯磽閸屾瑧鍔嶇紒顕嗙悼濡叉劕鈻庨幇顕呮锤闂佺懓顕刊顓熷閸岀偞鐓涘ù锝呮惈椤ｈ偐鈧?/ 闂佽崵濮甸崝褏绮婚幋锝冧汗闁秆勵殔缁犳娊鏌曟径鍫濆姎缂傚秵鎸剧槐鎾存媴閸︻厾鐣辩紓浣诡殔椤︾敻骞婂Δ鍛９闁绘洑鐒﹂拺澶岀磽閸屾艾鈧綊骞愰幖浣瑰仱闁靛ň鏅滈弲?  if (url.pathname.startsWith('/api/')
   || url.pathname.startsWith('/rest/')
   || url.pathname.startsWith('/auth/')) return;

  // 闂備胶鎳撻悘姘跺箰閸濄儲顫曢柟瀵稿亼娴滄粓鏌ｉ姀鐘冲暈婵℃ぜ鍔戦弻銊モ槈濞嗘劗娈ょ紓鍌氱Т椤﹁京妲愰幒鎴叆闁逞屽墰濡叉劙顢橀姀鐘殿槯闂佸壊鍋掗崜娑氱矆婢舵劖鐓涢柛灞诲€曢獮妯肩磽瀹ュ拋妯€鐎规洖鐖奸幃娆戞偘閳ュ厖澹曢梺閫炲苯澧扮紒杈ㄦ崌楠炴ê鐣烽崶銊﹀枛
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

  // 闂傚倸鍊搁悧濠囨偡閿曞倸鐒垫い鎴ｆ硶閸斿秹鏌＄€ｎ亜鏆炵紒鍌涘笧閹峰宕烽鐘靛炊缂傚倸鍊搁崯顖炲垂閸︻厼鍨濋柤鎼佹涧椤曡鲸淇婇姘儓閻㈩垬鍎甸弻銊モ槈濡厧鈪辩紓渚囧櫘閸嬪懎顭?HTTP 缂傚倸鍊搁崐褰掑箰閹间焦鍋ら柕濞炬櫆閺咁剙顭块懜鐢点€掔紒鈧径鎰厵鐎瑰嫯鍩囨禒鎺旂磼濡も偓椤﹂潧鐣峰璺虹骇闁割煈鍠楀▍鍐⒒娓氬洤浜愰柛瀣崌閺屾盯濡疯娴犙呯磼閹插顩柍?  event.respondWith(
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
