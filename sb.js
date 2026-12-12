/* 日程日历 · Supabase 轻客户端
   只用浏览器自带的 fetch，不依赖任何第三方库。
   负责三件事：
     1) 账号：注册 / 登录 / 自动续期
     2) 带鉴权地读写数据库（PostgREST）
     3) 把登录状态存在本机，下次打开不用再输密码
*/
(function (global) {
  'use strict';

  const LS_SESSION = 'cal.sb.session';
  let session = null;
  let cfgCache = null;

  /* ---------- 配置 ---------- */
  function cfg() {
    if (cfgCache) return cfgCache;
    const c = global.SB_CONFIG || {};
    cfgCache = {
      url: String(c.url || '').trim().replace(/\/+$/, ''),
      key: String(c.key || '').trim()
    };
    return cfgCache;
  }

  /* 配置在运行期也可能被设置页改写，所以留一个刷新入口 */
  function reloadConfig() {
    cfgCache = null;
    return cfg();
  }

  function configured() {
    const c = cfg();
    return !!(c.url && c.key);
  }

  /* ---------- 会话 ---------- */
  function readSession() {
    try {
      const raw = global.localStorage.getItem(LS_SESSION);
      session = raw ? JSON.parse(raw) : null;
    } catch (_) { session = null; }
    return session;
  }

  function writeSession(s) {
    session = s || null;
    try {
      if (s) global.localStorage.setItem(LS_SESSION, JSON.stringify(s));
      else global.localStorage.removeItem(LS_SESSION);
    } catch (_) {}
  }

  function normSession(json, keepUser) {
    if (!json || !json.access_token) return null;
    return {
      access_token: json.access_token,
      refresh_token: json.refresh_token || '',
      expires_at: Math.floor(Date.now() / 1000) + (Number(json.expires_in) || 3600),
      user: (json.user && { id: json.user.id, email: json.user.email })
        || (keepUser && keepUser.user) || null
    };
  }

  /* ---------- 底层请求 ---------- */
  const DEF_TIMEOUT = 30000;

  /* 网络层的失败（超时 / 断网 / 被墙）单独标出来，好给用户看得懂的话 */
  function netError(err, sec) {
    const aborted = err && (err.name === 'AbortError' || err.name === 'TimeoutError');
    const e = new Error(aborted ? `等了 ${sec} 秒没有任何回应` : '请求发不出去（' + ((err && err.message) || err) + '）');
    e.net = true;
    e.aborted = !!aborted;
    return e;
  }

  async function call(path, opts) {
    const o = opts || {};
    const c = cfg();
    if (!c.url || !c.key) throw new Error('还没有配置云端地址');

    const headers = Object.assign({
      apikey: c.key,
      'Content-Type': 'application/json'
    }, o.headers || {});
    if (o.token) headers.Authorization = 'Bearer ' + o.token;

    const ms = o.timeout || DEF_TIMEOUT;
    const t0 = Date.now();
    let res;
    try {
      res = await fetch(c.url + path, {
        method: o.method || 'GET',
        headers,
        body: o.body == null ? undefined : JSON.stringify(o.body),
        cache: 'no-store',
        signal: AbortSignal.timeout(ms)
      });
    } catch (err) {
      const e = netError(err, Math.round(ms / 1000));
      e.ms = Date.now() - t0;
      throw e;
    }

    let text = '';
    try {
      text = await res.text();
    } catch (err) {
      const e = netError(err, Math.round(ms / 1000));
      e.ms = Date.now() - t0;
      throw e;
    }
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (_) { data = text; } }

    if (!res.ok) {
      const msg = (data && (data.error_description || data.msg || data.message || data.hint || data.error))
        || ('HTTP ' + res.status);
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  /* ---------- 续期 ---------- */
  /* Supabase 每续期一次就会换一个新的 refresh_token，旧的立刻作废。
     如果同时发出两个续期请求，第二个必然失败，会员状态就会被误清掉，
     表现就是「刚登录过，一会儿又要重新登录」。所以同一时刻只允许一个续期。 */
  let refreshing = null;

  function doRefresh() {
    const old = session;
    return call('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: old.refresh_token }
    }).then((j) => {
      const s = normSession(j, old);
      if (!s) return false;
      writeSession(s);
      return true;
    }).catch((err) => {
      // 令牌真的失效（被撤销 / 过期）才清掉；断网、超时不动它，下次还能续
      if (err && !err.net && (err.status === 400 || err.status === 401)) writeSession(null);
      return false;
    });
  }

  async function refresh() {
    if (!session || !session.refresh_token) return false;
    if (refreshing) return refreshing;
    refreshing = doRefresh().then((ok) => { refreshing = null; return ok; }, (e) => { refreshing = null; throw e; });
    return refreshing;
  }

  /* 确保手里有一个可用的 access_token */
  async function ready() {
    if (!configured()) return false;
    if (!session) readSession();
    if (!session) return false;
    if (Number(session.expires_at) - 90 > Math.floor(Date.now() / 1000)) return true;
    return refresh();
  }

  /* ---------- 账号 ---------- */
  async function signIn(email, password) {
    const body = { email: String(email || '').trim(), password: String(password || '') };
    let last = null;
    /* 手机网络第一次连可能握手很慢：失败一次再试一次，别让用户白点 */
    for (let i = 0; i < 2; i++) {
      try {
        const j = await call('/auth/v1/token?grant_type=password', { method: 'POST', body });
        const s = normSession(j);
        if (!s) throw new Error('登录失败：没有拿到会话');
        writeSession(s);
        return s;
      } catch (err) {
        last = err;
        if (!err || !err.net) throw err;
      }
    }
    throw last;
  }

  /* 测一下这个地址现在通不通、要多久 —— 面板上的「测试连接」用 */
  async function probe() {
    const t0 = Date.now();
    try {
      await call('/auth/v1/health', { timeout: 20000 });
      return { ok: true, ms: Date.now() - t0 };
    } catch (err) {
      return { ok: false, ms: Date.now() - t0, net: !!(err && err.net), error: (err && err.message) || String(err) };
    }
  }

  async function signUp(email, password) {
    const j = await call('/auth/v1/signup', {
      method: 'POST',
      body: { email: String(email || '').trim(), password: String(password || '') }
    });
    const s = normSession(j);
    if (s) { writeSession(s); return { ok: true, needConfirm: false, session: s }; }
    return { ok: true, needConfirm: true };
  }

  function signOut() {
    writeSession(null);
  }

  /* ---------- 数据接口 ---------- */
  async function rest(path, opts) {
    if (!(await ready())) throw new Error('还没有登录');
    try {
      return await call(path, Object.assign({}, opts, { token: session.access_token }));
    } catch (err) {
      // 令牌刚好过期：换一个新的再试一次，别让用户看到「登录过期」
      if (err && err.status === 401 && !err.net) {
        session.expires_at = 0;
        if (await refresh()) {
          return call(path, Object.assign({}, opts, { token: session.access_token }));
        }
      }
      throw err;
    }
  }

  function whoami() {
    if (!session) readSession();
    return session && session.user ? session.user : null;
  }

  global.SB = {
    configured,
    reloadConfig,
    readSession,
    signIn,
    signUp,
    signOut,
    ready,
    refresh,
    rest,
    probe,
    whoami,
    user: whoami
  };
})(window);
