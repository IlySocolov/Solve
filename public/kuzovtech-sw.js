const PRECACHE = /* build:precache */ null
const CACHE_PREFIX = 'solve-crm-shell-'
const CACHE_NAME = PRECACHE && CACHE_PREFIX + PRECACHE.version
const offlineShell = PRECACHE?.shell ?? '/index.html'
const shellAssets = new Set(PRECACHE?.urls ?? [])
const workspace = /^\/t\/[a-z\d-]+\/b\/[a-f\d-]+\/?$/
const washStaff = /^\/wash-staff\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\/?$/
const companyPortal = /^\/t\/[a-z\d-]+\/?$/
const builtAsset = /^\/assets\/[\w.-]+-[\w-]{6,}\.[a-z\d]+$/i

const OFFLINE_PAGE = `<!doctype html>
<html lang="ru">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#1c1c1b">
<meta name="color-scheme" content="dark">
<title>SOLVE</title>
<style>
  html { background: #1c1c1b; color-scheme: dark; }
  body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; color: #f5f1ed; font: 16px/1.5 system-ui, sans-serif; }
  main { width: min(360px, calc(100% - 52px)); }
  h1 { font-size: 26px; line-height: 1.2; }
  p { color: #c0b7af; }
  button { border: 0; border-radius: 10px; background: #b84b00; color: #fff; font: inherit; cursor: pointer; padding: 9px 16px; }
</style>
<main>
  <h1>Сервис временно недоступен</h1>
  <p>Проверьте связь с сервером, затем попробуйте снова.</p>
  <form><button>Повторить</button></form>
</main>
</html>`

async function installShell() {
  if (CACHE_NAME) {
    const cache = await caches.open(CACHE_NAME)
    try {
      await cache.addAll(PRECACHE.urls.map((path) => new Request(new URL(path, self.location.origin), {
        cache: path !== offlineShell && builtAsset.test(path) ? 'default' : 'reload', credentials: 'omit', redirect: 'error',
      })))
    } catch (error) {
      await caches.delete(CACHE_NAME)
      throw error
    }
  }
  // Let the browser activate the complete update after the existing clients close.
}

async function activateShell() {
  if (CACHE_NAME) {
    const former = (await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
    // Keep the last complete version available as an offline fallback.
    await Promise.all(former.slice(0, -1).map((name) => caches.delete(name)))
  }
  await self.clients.claim()
}

async function navigateToShell(request) {
  try {
    const response = await fetch(request)
    if (response.status < 500) return response
    const shell = CACHE_NAME && await caches.match(offlineShell, { cacheName: CACHE_NAME })
    return shell ?? response
  } catch {
    const shell = CACHE_NAME && await caches.match(offlineShell, { cacheName: CACHE_NAME })
    return shell || new Response(OFFLINE_PAGE, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }
}

async function readAsset(request, path) {
  const cached = await caches.match(path, { cacheName: CACHE_NAME })
  if (cached) return cached
  if (builtAsset.test(path)) {
    // New tabs can use an online release while this worker still controls earlier tabs.
    const other = (await caches.keys()).filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME).reverse()
    for (const cacheName of other) {
      const compatible = await caches.match(path, { cacheName })
      if (compatible) return compatible
    }
  }
  return fetch(request)
}

self.addEventListener('install', (event) => event.waitUntil(installShell()))
self.addEventListener('activate', (event) => event.waitUntil(activateShell()))

self.addEventListener('message', (event) => {
  const reply = event.ports[0]
  if (event.data?.type !== 'SOLVE_SHELL_STATUS' || !reply) return
  event.waitUntil(Promise.resolve().then(async () => {
    const ready = Boolean(CACHE_NAME && await caches.match(offlineShell, { cacheName: CACHE_NAME }))
    reply.postMessage({ type: 'SOLVE_SHELL_STATUS', ready, version: PRECACHE?.version ?? null })
  }))
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (request.mode === 'navigate') {
    if (['/', '/index.html', '/login', '/login/'].includes(url.pathname) ||
        workspace.test(url.pathname) || companyPortal.test(url.pathname) || washStaff.test(url.pathname)) {
      event.respondWith(navigateToShell(request))
    }
    return
  }
  if (CACHE_NAME && !url.search && (shellAssets.has(url.pathname) || builtAsset.test(url.pathname))) {
    event.respondWith(readAsset(request, url.pathname))
  }
})
