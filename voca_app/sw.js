// 기존 구버전 캐시를 완전히 비우고 서비스 워커를 자동 해제하는 복구용 sw.js
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => {
        clients.forEach((client) => {
          if (client && 'navigate' in client) {
            client.navigate(client.url);
          }
        });
      })
  );
});