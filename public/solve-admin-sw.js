const supportCaseId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data
  try { data = event.data?.json() } catch { /* Show the general support notification. */ }
  const caseId = supportCaseId.test(data?.caseId ?? '') ? data.caseId : ''
  event.waitUntil(self.registration.showNotification('SOLVE Админ', {
    body: 'Новое сообщение в поддержке',
    icon: '/icons/solve-install-192.png',
    badge: '/icons/solve-tab-32.png',
    tag: caseId ? `solve-support-${caseId}` : 'solve-support',
    renotify: true,
    data: { caseId },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const caseId = event.notification.data?.caseId
  const url = `/admin#support${supportCaseId.test(caseId ?? '') ? `/${caseId}` : ''}`
  event.waitUntil(openSupport(url))
})

async function openSupport(path) {
  const href = new URL(path, self.location.origin).href
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const current = windows.find((entry) => /^\/admin(?:\/|$)/.test(new URL(entry.url).pathname))
  if (current) {
    const target = await current.navigate(href).catch(() => null)
    if (target) return target.focus()
  }
  return self.clients.openWindow(href)
}
