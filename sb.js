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
  async function call(path, opts) {
    const o = opts || {};
    const c = cfg();
    if (!c.url || !c.key) throw new Error('还没有配置云端地址');

    const headers = Object.assign({
      apikey: c.key,
      'Content-Type': 'application/json'
    }, o.headers || {});
    if (o.token) headers.Authorization = 'Bearer ' + o.token;

    const res = await fetch(c.url + path, {
      method: o.method || 'GET',
      headers,
      body: o.body == null ? undefined : JSON.stringify(o.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(o.timeout || 15000)
    });

    const text = await res.text();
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
  async function refresh() {
    if (!session || !session.refresh_token) return false;
    const old = session;
    try {
      const j = await call('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        body: { refresh_token: old.refresh_token }
      });
      const s = normSession(j, old);
      if (!s) return false;
      writeSession(s);
      return true;
    } catch (err) {
      // 刷新令牌失效（被撤销 / 过期）→ 清掉，让用户重新登录
      if (err && (err.status === 400 || err.status === 401)) writeSession(null);
      return false;
    }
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
    const j = await call('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: { email: String(email || '').trim(), password: String(password || '') }
    });
    const s = normSession(j);
    if (!s) throw new Error('登录失败：没有拿到会话');
    writeSession(s);
    return s;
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
    return call(path, Object.assign({}, opts, { token: session.access_token }));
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
    whoami,
    user: whoami
  };
})(window);
