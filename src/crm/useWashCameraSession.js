import { useEffect, useState } from 'react'

function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop())
}

function createCameraSession() {
  let stream = null
  let pending = null
  let revision = 0
  let denied = false

  async function acquire() {
    if (document.visibilityState === 'hidden') return null
    if (stream?.getVideoTracks().some(track => track.readyState === 'live')) return stream
    if (denied) return null
    if (pending) return pending
    const media = navigator.mediaDevices
    if (!media?.getUserMedia) return null

    stopTracks(stream)
    stream = null
    const currentRevision = revision
    const request = media.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    }).then(input => {
      // The permission prompt can finish after the capture screen has closed.
      if (currentRevision !== revision || document.visibilityState === 'hidden') {
        stopTracks(input)
        return null
      }
      stream = input
      return input
    }, error => {
      if (currentRevision === revision && error.name === 'NotAllowedError') denied = true
      return null
    }).finally(() => {
      if (pending === request) pending = null
    })
    pending = request
    return request
  }

  function release() {
    revision += 1
    pending = null
    stopTracks(stream)
    stream = null
  }

  return { acquire, release }
}

export default function useWashCameraSession(enabled) {
  const [session] = useState(createCameraSession)

  useEffect(() => {
    if (!enabled) return
    return session.release
  }, [enabled, session])

  return session
}
