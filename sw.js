// vride 서비스 워커 — 앱으로 설치되게 하고, 화면 파일을 저장해 두어 다시 열 때 빠르게.
// 늘 인터넷에서 새것을 먼저 받고(그래야 고친 내용이 바로 보임), 안 되면 저장해 둔 것을 씀.
// 서버(앱스스크립트)·지도·구글 로그인 같은 다른 주소는 건드리지 않음.
const CACHE = 'vride-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (req.headers.has('range')) return;   // 영상 같은 큰 파일 조각 요청은 그대로
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') (await caches.open(CACHE)).put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await caches.match(req, { ignoreSearch: false });
      if (hit) return hit;
      throw err;
    }
  })());
});
