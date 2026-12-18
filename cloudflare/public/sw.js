const CACHE = 'socialai-v20';
const ASSETS = ['/', '/index.html', '/styles.css', '/app.js', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(Promise.all([
  self.clients.claim(),
  caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
])));
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || event.request.url.includes('/api/')) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok && new URL(event.request.url).origin === self.location.origin) caches.open(CACHE).then(cache => cache.put(event.request, response.clone()));
    return response;
  }).catch(() => caches.match(event.request)));
});
self.addEventListener('push', event => {
  const data = event.data ? event.data.json() : { title: 'Personal AI', body: '새 알림이 있습니다.', url: '/' };
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    icon: '/icon.svg',
    badge: '/icon.svg',
    actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : [],
    data: { url: data.url || '/', candidateId: data.candidateId || null }
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const data = event.notification.data || {};
  if (data.candidateId && ['publish', 'skip'].includes(event.action)) {
    event.waitUntil(fetch(`/api/candidates/${encodeURIComponent(data.candidateId)}/${event.action === 'publish' ? 'publish-now' : 'skip'}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: event.action === 'publish' ? JSON.stringify({ confirm: true }) : '{}'
    }).then(response => {
      if (response.ok) return clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windows => {
        if (!windows.length) return clients.openWindow(data.url || '/');
        windows.forEach(client => client.postMessage({ type: 'refresh' }));
        return windows[0].focus();
      });
      return clients.openWindow(data.url || '/');
    }).catch(() => clients.openWindow(data.url || '/')));
    return;
  }
  event.waitUntil(clients.openWindow(data.url || '/'));
});
