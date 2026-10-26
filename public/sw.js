/* Notifications only: food records and authenticated pages are never cached. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

function mealUrl(value) {
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin !== self.location.origin || url.pathname !== '/') return self.location.origin + '/';
    const date = url.searchParams.get('date');
    return self.location.origin + '/' + (date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? '?date=' + date : '');
  } catch { return self.location.origin + '/'; }
}

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { /* Generic reminder remains useful. */ }
  const url = mealUrl(payload.url);
  const date = new URL(url).searchParams.get('date');
  event.waitUntil(self.registration.showNotification('Fuelmetry', {
    body: '今日の食事を入力してください。',
    icon: '/icons/icon-192.png', badge: '/icons/badge.png',
    tag: date ? 'fuelmetry-reminder-' + date : 'fuelmetry-reminder',
    data: { url },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = mealUrl(event.notification.data?.url);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin && 'navigate' in client) {
        const navigated = await client.navigate(url);
        if (navigated) return navigated.focus();
      }
    }
    return self.clients.openWindow(url);
  })());
});
