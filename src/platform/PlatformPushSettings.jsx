import { useEffect, useState } from 'react'
import { Button, Panel } from './AdminUI.jsx'
import { platformRequest } from './adminApi.js'

const workerScope = '/admin'
const workerScript = '/solve-admin-sw.js'
const deviceOwnerKey = 'solve.admin.push-owner'

function pushAvailability() {
  const appleMobile = navigator.standalone !== undefined || /iPad|iPhone|iPod/.test(navigator.userAgent)
  if (appleMobile && !navigator.standalone && !window.matchMedia('(display-mode: standalone)').matches) return 'home-screen'
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !window.PushManager || !window.Notification) return 'unsupported'
  return 'available'
}

function deviceOwner(value) {
  try {
    if (value === undefined) return localStorage.getItem(deviceOwnerKey)
    if (value) localStorage.setItem(deviceOwnerKey, value)
    else localStorage.removeItem(deviceOwnerKey)
  } catch {
    // The current window can still manage the subscription with storage unavailable.
  }
  return null
}

function activeWorker(registration, signal) {
  if (registration.active?.state === 'activated') return Promise.resolve()
  const worker = registration.installing || registration.waiting || registration.active
  if (!worker) return Promise.reject(new Error('Модуль уведомлений недоступен.'))
  return new Promise((resolve, reject) => {
    function finish(error) {
      window.clearTimeout(timer)
      worker.removeEventListener('statechange', check)
      signal.removeEventListener('abort', cancel)
      if (error) reject(error)
      else resolve()
    }
    function cancel() { finish(signal.reason) }
    function check() {
      if (worker.state === 'activated') finish()
      else if (worker.state === 'redundant') finish(new Error('Модуль уведомлений не запустился.'))
    }
    const timer = window.setTimeout(() => finish(new Error('Модуль уведомлений не загрузился вовремя.')), 10_000)
    worker.addEventListener('statechange', check)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
    else check()
  })
}

function publicKeyBytes(key) {
  const base64 = key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '=')
  return Uint8Array.from(window.atob(base64), (character) => character.charCodeAt(0))
}

async function prepareDevice(signal) {
  const [{ publicKey }, existing] = await Promise.all([
    platformRequest('push', 'GET', undefined, signal),
    navigator.serviceWorker.getRegistration(workerScope),
  ])
  const matchingWorker = existing?.scope === new URL(workerScope, window.location.origin).href ? existing : null
  if (signal.aborted) return null
  const registration = matchingWorker ?? (publicKey ? await navigator.serviceWorker.register(workerScript, { scope: workerScope }) : null)
  if (registration && publicKey) await activeWorker(registration, signal)
  const subscription = await registration?.pushManager.getSubscription()
  return { registration, subscription, key: publicKey ? publicKeyBytes(publicKey) : null }
}

function notificationStatus(availability, device, permission, linked, previousKey, loadError) {
  if (availability === 'home-screen') return 'На iPhone или iPad откройте «Поделиться» → «На экран Домой». Запустите SOLVE с главного экрана и включите уведомления.'
  if (availability === 'unsupported') return 'Этот браузер не поддерживает push-уведомления для панели управления.'
  if (loadError) return 'Не удалось проверить уведомления на этом устройстве.'
  if (!device) return 'Проверяем настройки устройства…'
  if (permission === 'denied') return 'Уведомления заблокированы. Разрешите их для SOLVE в настройках браузера или устройства.'
  if (previousKey) return 'Настройки сервера изменились. Отключите прежнюю подписку и подключите уведомления заново.'
  if (!device.key) return 'Отправка push-уведомлений пока не настроена на сервере.'
  if (linked) return 'Уведомления включены на этом устройстве.'
  if (device.subscription) return 'Уведомления можно подключить к текущей учётной записи.'
  return 'Уведомления выключены на этом устройстве.'
}

export default function PlatformPushSettings({ userId, ensureSession }) {
  const [availability] = useState(pushAvailability)
  const [device, setDevice] = useState(null)
  const [owner, setOwner] = useState(deviceOwner)
  const [permission, setPermission] = useState(() => window.Notification?.permission)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const subscriptionKey = device?.subscription?.options?.applicationServerKey
  const previousKey = Boolean(subscriptionKey && device.key && (
    subscriptionKey.byteLength !== device.key.length || !new Uint8Array(subscriptionKey).every((byte, index) => byte === device.key.at(index))
  ))
  const linked = Boolean(device?.subscription && owner === userId)
  const canDisable = linked || previousKey
  const canEnable = Boolean(device?.key && permission !== 'denied')

  useEffect(() => {
    if (availability !== 'available') return undefined
    const controller = new AbortController()
    function checkPermission() { setPermission(window.Notification.permission) }
    void prepareDevice(controller.signal).then((result) => {
      if (!controller.signal.aborted) setDevice(result)
    }).catch((reason) => {
      if (controller.signal.aborted) return
      if (reason.status === 401) ensureSession()
      else setLoadError(true)
    })
    window.addEventListener('focus', checkPermission)
    document.addEventListener('visibilitychange', checkPermission)
    return () => {
      controller.abort()
      window.removeEventListener('focus', checkPermission)
      document.removeEventListener('visibilitychange', checkPermission)
    }
  }, [availability, attempt, ensureSession])

  async function changePush() {
    setBusy(true)
    setError('')
    let newSubscription
    try {
      if (canDisable) {
        const [server, browser] = await Promise.allSettled([
          platformRequest('push', 'DELETE', { endpoint: device.subscription.endpoint }),
          device.subscription.unsubscribe(),
        ])
        if (server.status === 'rejected' && browser.status === 'rejected') throw server.reason
        if (server.status === 'rejected' && server.reason.status === 401) ensureSession()
        deviceOwner(null)
        setOwner(null)
        if (browser.status === 'fulfilled') setDevice({ ...device, subscription: null })
      } else {
        // Calling subscribe directly from the click preserves iOS user activation.
        const subscription = device.subscription || await device.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: device.key,
        })
        if (!device.subscription) newSubscription = subscription
        const { endpoint, keys } = subscription.toJSON()
        await platformRequest('push', 'POST', { subscription: { endpoint, keys } })
        deviceOwner(userId)
        setOwner(userId)
        setDevice({ ...device, subscription })
      }
    } catch (reason) {
      await newSubscription?.unsubscribe().catch(() => {})
      if (reason.status === 401) ensureSession()
      else if (reason.code === 'PUSH_DEVICE_ALREADY_LINKED' && device.subscription) {
        const renewed = await device.subscription.unsubscribe().catch(() => false)
        if (renewed) {
          deviceOwner(null)
          setOwner(null)
          setDevice({ ...device, subscription: null })
        }
        setError(renewed ? 'Нажмите «Включить уведомления» ещё раз, чтобы подключить этот аккаунт.' : reason.message)
      } else if (window.Notification.permission !== 'denied') {
        if (reason.name === 'NotAllowedError') setError('Чтобы получать уведомления, подтвердите разрешение в браузере.')
        else setError(canDisable ? 'Не удалось отключить уведомления. Попробуйте ещё раз.' : 'Не удалось включить уведомления. Попробуйте ещё раз.')
      }
    } finally {
      setPermission(window.Notification.permission)
      setBusy(false)
    }
  }

  return <Panel title="Push-уведомления" description="Новые сообщения клиентов в поддержке SOLVE"
    action={loadError ? <Button onClick={() => { setLoadError(false); setAttempt((current) => current + 1) }}>Повторить</Button>
      : (canDisable || canEnable) && <Button icon="bell" variant={canDisable ? '' : 'primary'} onClick={changePush} disabled={busy}>
        {busy ? 'Выполняется…' : canDisable ? 'Отключить уведомления' : 'Включить уведомления'}
      </Button>}>
    <div className="pa-help">
      <p aria-live="polite">{notificationStatus(availability, device, permission, linked, previousKey, loadError)}</p>
      {error && <p className="pa-error" role="alert">{error}</p>}
    </div>
  </Panel>
}
