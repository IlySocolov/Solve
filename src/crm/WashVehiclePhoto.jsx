import { useEffect, useState } from 'react'
import { crmApiPath } from './data.js'

const retryDelay = 1_200
const retryTimeout = 12_000
const isPhoto = /^image\/(?:jpeg|png|webp)(?:;|$)/i

export function WorkspaceVehiclePhoto({ src, className, alt, fallback }) {
  const [unavailable, setUnavailable] = useState(false)
  const [recovered, setRecovered] = useState(null)

  useEffect(() => {
    if (!unavailable) return undefined
    let pending
    let objectUrl
    let stopped = false
    const retryTimer = window.setTimeout(retry, retryDelay)

    function stop() {
      stopped = true
      window.clearTimeout(retryTimer)
      window.removeEventListener('online', retry)
      window.removeEventListener('pageshow', retry)
      document.removeEventListener('visibilitychange', retry)
    }

    async function retry() {
      if (stopped || pending || navigator.onLine === false || document.visibilityState === 'hidden') return
      window.clearTimeout(retryTimer)
      const controller = new AbortController()
      const timeout = window.setTimeout(() => controller.abort(), retryTimeout)
      pending = { controller, timeout }
      try {
        // Request the same version from the protected endpoint, without replaying a cached image failure.
        const response = await fetch(src, {
          signal: controller.signal, cache: 'no-store', credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
        })
        if (stopped || controller.signal.aborted) return
        if (!response.ok) {
          if (response.status < 500 && response.status !== 408 && response.status !== 429) stop()
          return
        }
        if (!isPhoto.test(response.headers.get('Content-Type') ?? '')) return stop()
        const blob = await response.blob()
        if (stopped || controller.signal.aborted) return
        if (!blob.size) return stop()
        objectUrl = URL.createObjectURL(blob)
        setRecovered(objectUrl)
        stop()
      } catch {
        // A network failure can still recover on a later page visibility or online event.
      } finally {
        window.clearTimeout(timeout)
        pending = undefined
      }
    }

    window.addEventListener('online', retry)
    window.addEventListener('pageshow', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      stop()
      pending?.controller.abort()
      if (pending) window.clearTimeout(pending.timeout)
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [src, unavailable])

  if (unavailable && !recovered) return fallback
  return <img src={recovered ?? src} className={className} alt={alt} loading="lazy" decoding="async" draggable={false}
    onError={() => { setRecovered(null); setUnavailable(true) }} />
}

export default function WashVehiclePhoto({ order, endpoint, className, alt = '', fallback = null }) {
  if (!order.washVehiclePhotoId) return fallback
  const path = '/orders/' + encodeURIComponent(order.id) + '/vehicle-photo?v=' + encodeURIComponent(order.washVehiclePhotoId)
  const src = endpoint ? endpoint + path : crmApiPath(path)
  return <WorkspaceVehiclePhoto key={src} src={src} className={className} alt={alt} fallback={fallback} />
}
