/* 闂傚倷绀侀幖顐﹀疮閵娾晛纾块柟鎯版閻撴繂鈹戦崒婊庣劸缂侇偄绉归弻鏇熷緞閸繂濮庨梺?闂?Service Worker
   闂傚倷鑳堕崕鐢稿疾閳哄懎绐楁俊銈呮噺閸嬪鏌ㄥ┑鍡╂Ч闁哄拋鍓氶幈銊ノ熺拠鎻掝潽濠碘槅鍋勯幊姗€寮?iPhone 婵犵數鍋為崹鍫曞箲娓氣偓椤㈡俺顦归柟?/ 闂傚倷鐒﹀鍨熆閳ь剛绱掗幓鎺濈吋鐎规洘绮撳畷妯侯啅椤旂晫顩柣搴″帨閸嬫捇鏌涢弴銊ュ闁靛棗鍟村娲川婵犲懎顥濆┑顔斤公缁犳挸鐣峰Δ鈧灒閻犳亽鍔庨弶绋款渻閵堝棗濮ч柤闈涚秺瀹曟垿骞樼紒妯轰簻缂備礁顑呯花閬嶅矗濞差亝鍊垫繛鍫濈仢閺嬫捇鏌涚€ｎ偅宕岄柡灞诲妼閳藉螣缂佹ɑ瀚抽梻浣告惈閼活垰煤閵娧勵潟闁哄啫鐗嗙粻锝嗙節婵犲倹鍣芥俊鎻掔箻濮婃椽鎮℃惔锝忕礊闂佸搫鎷嬮崑鍕晝閵忋倕宸濇い鎾楀啯娅婇梻浣告啞閻熴儵藝閹殿喚涓嶉柟鐑橆殕閻撴洟鏌熼柇锕€澧柛锝堫潐閵囧嫰寮埀顒勫礉濞嗘劒绻?*/
const VERSION = 'v18';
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

  // 闂傚倷绀侀幉锟犳嚌妤ｅ啫瀚夋い鎺戝閺佸棝鏌ｉ幇顒佹儓缂佺姵濞婇弻鏇熷緞閸繂濮庣紓鍌氱У閹稿骞堥妸銉庣喖鎳￠妶鍡樺晸缂傚倷鑳剁划顖炴偡瑜旈獮鎰樄妤犵偛绉归、娆撳礈椤啫鍛＝闁稿本鐟ч崝宥囩磼椤曞棛鎮兼俊鍙夊姇閳诲酣骞囬鍛敜闂備胶鎳撻顓熷垔椤撶喎顕遍柛宀€鍋為悡娑樏归敐鍛儓妞わ綀鍋愰埀?/ 闂備浇宕垫慨鐢稿礉瑜忕划濠氬箣閿濆啩姹楅梺绉嗗嫷娈旂紒鐘冲▕閺屾洘寰勯崼婵嗗缂傚倸绉甸幐鍓ф閹惧瓨濯撮柛锔诲幘閻ｈ京绱撴担璇℃當妞わ妇鏁婚獮濠偽旈崨顓狅紮闂佺粯娲戦悞锕傛嫼婢跺瞼纾介柛灞捐壘閳ь剙缍婇獮鎰板箹娴ｇ懓浠遍梺闈浥堥弲婊堝疾?  if (url.pathname.startsWith('/api/')
   || url.pathname.startsWith('/rest/')
   || url.pathname.startsWith('/auth/')) return;

  // 闂傚倷鑳堕幊鎾绘倶濮樿泛绠伴柛婵勫劜椤洟鏌熺€电浜煎ù婊勭矒閺岋綁濮€閻樺啿鏆堝┑鈩冦仠閸旀垿寮婚妸銉㈡婵炲棙鍔楀▓銈囩磽閸屾氨孝妞わ箒浜Σ鎰板箳閹搭厾鍙嗛梺閫炲苯澧版俊鍙夊姍椤㈡﹢濮€閻樻妲梻浣稿閸嬫帡宕滃☉姘辩焼濠㈣埖鍔栭悡娑㈡煕鐏炶鈧洟鐛Ο鑲╃＝鐎广儱鎷嬪Ο鈧悗瑙勬礀閻栧ジ骞冨▎鎴炲仒闁炽儱鍘栨竟鏇㈡⒑闁偛鑻晶鎵磼鏉堛劍宕屾鐐疵悾鐑藉炊閵婏箑鏋?  if (req.mode === 'navigate') {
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

  // 闂傚倸鍊搁崐鎼佹偋婵犲洦鍋￠柨鏇炲€搁悞鍨亜閹达絾纭堕柛鏂跨Ч閺岋紕鈧綆浜滈弳鐐电磼閸屾稑绗ч柟宄邦儔瀹曠兘顢橀悩闈涚倞缂傚倸鍊搁崐鎼佸疮椤栫偛鍨傞柛锔诲幖閸ㄦ繈鏌ら幖浣规锭妞ゆ洝椴告穱濠囶敍濮橆厽鍎撻柣銏╁灛閸庣敻寮婚妸銉㈡婵☆垳鍘ч埅杈╃磽娓氬洤娅橀柛瀣噹椤?HTTP 缂傚倸鍊搁崐鎼佸磹瑜版帒绠伴柟闂寸劍閸嬨倝鏌曟繛鐐珕闁哄拋鍓欓…鍧楁嚋閻㈢偣鈧帞绱掗埀顒佸緞閹邦厾鍘甸悗鐟板閸╁洦绂掗幒鏃傜＜婵°倐鍋撴い锕傛涧閻ｅ嘲顫濈捄铏归獓闂佸壊鐓堥崰妤€鈻嶉崘顔解拻濞撴艾娲ゆ禍鎰版煕鐎ｎ偅宕岄柡灞剧洴婵＄柉顦插ù鐘欏懐纾奸柟鎻掝儏椤╊剟鏌?  event.respondWith(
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
