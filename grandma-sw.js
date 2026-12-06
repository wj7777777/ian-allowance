// 할머니 페이지를 홈 화면 앱으로 설치할 수 있게 하는 최소 서비스 워커 (저장하지 않고 그대로 인터넷에서 받음)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => { e.respondWith(fetch(e.request)); });
