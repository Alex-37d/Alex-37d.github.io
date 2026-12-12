﻿﻿/* 日程 · Service Worker
   只为两件事服务：装到主屏幕后能离线打开、静态文件不被旧缓存卡住�?   · 页面导航：网络优先，失败时用缓存兜底
   · 其他同源文件：网络优先，成功就顺手更新缓�?   · 跨域请求（Supabase �?/rest/ /auth/ 等）：一律不管，直接放过
*/
const VERSION = 'v45';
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

  // 后端接口不缓存，交给网络
  if (url.pathname.startsWith('/api/')
    || url.pathname.startsWith('/rest/')
    || url.pathname.startsWith('/auth/')) return;

  // 打开页面：网络优先，断网时用缓存里的首页
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req, { cache: 'reload' })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/index.html', copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match('/index.html').then((r) => r || caches.match('/')))
    );
    return;
  }

  // 其他静态文件：网络优先，拿到就更新缓存；断网用缓存
  event.respondWith(
    fetch(req, { cache: 'reload' })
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
