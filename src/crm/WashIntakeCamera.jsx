import { useLayoutEffect, useRef, useState } from 'react'
import { washPlateMaxSide } from '../../shared/wash-plate-limits.mjs'
import Icon from '../components/Icon.jsx'

export function CameraIcon({ size = 25 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 6.5H7l1.5-2h7L17 6.5h2.5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z" />
    <circle cx="12" cy="12.75" r="3.5" />
  </svg>
}

function photoFromVideo(video, callback) {
  const scale = Math.min(1, washPlateMaxSide / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) { callback(null); return }
  try {
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    canvas.toBlob(callback, 'image/jpeg', 0.94)
  } catch {
    callback(null)
  }
}

export default function WashIntakeCamera({
  active, photo, scanning, disabled, cameraSession, onPhoto, onPreviewError, onRetake, onManual,
}) {
  const video = useRef(null)
  const nativeCapture = useRef(null)
  const filePicker = useRef(null)
  const running = useRef(false)
  const snapping = useRef(null)
  const [cameraState, setCameraState] = useState('loading')
  const [capturing, setCapturing] = useState(false)
  const [captureError, setCaptureError] = useState(false)
  const enabled = active && !photo && !disabled
  const live = enabled && cameraState === 'live'

  useLayoutEffect(() => {
    if (!enabled) return
    const preview = video.current
    let disposed = false
    let version = 0
    let pending = false
    let videoTrack = null

    function disconnect() {
      version += 1
      pending = false
      running.current = false
      snapping.current = null
      videoTrack?.removeEventListener('ended', onTrackEnded)
      videoTrack = null
      preview.srcObject = null
      cameraSession?.release()
    }

    function onTrackEnded() {
      disconnect()
      setCapturing(false)
      setCameraState('fallback')
    }

    async function start() {
      if (disposed || document.visibilityState === 'hidden' || pending || videoTrack) return
      pending = true
      const request = ++version
      setCameraState('loading')
      setCapturing(false)
      setCaptureError(false)
      try {
        const input = await cameraSession?.acquire()
        if (disposed || request !== version || document.visibilityState === 'hidden') return
        videoTrack = input?.getVideoTracks().find(track => track.readyState === 'live')
        if (!videoTrack) {
          setCameraState('fallback')
          return
        }
        videoTrack.addEventListener('ended', onTrackEnded)
        preview.srcObject = input
        await preview.play()
        if (disposed || request !== version) return
        running.current = true
        setCameraState('live')
      } catch {
        if (disposed || request !== version) return
        disconnect()
        setCameraState('fallback')
      } finally {
        if (request === version) pending = false
      }
    }

    function visibility() {
      if (document.visibilityState === 'hidden') disconnect()
      else void start()
    }
    void Promise.resolve().then(start)
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', disconnect)
    window.addEventListener('pageshow', visibility)
    return () => {
      disposed = true
      disconnect()
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', disconnect)
      window.removeEventListener('pageshow', visibility)
    }
  }, [cameraSession, enabled])

  function attach(input) {
    snapping.current = null
    setCapturing(false)
    setCaptureError(false)
    input.current?.click()
  }

  function readFile(event) {
    const field = event.currentTarget
    const file = field.files?.[0]
    field.value = ''
    if (file) onPhoto(file)
  }

  function capture() {
    if (snapping.current) return
    if (photo && cameraState !== 'fallback') { onRetake(); return }
    const preview = video.current
    if (!live || !running.current || !preview?.videoWidth) { attach(nativeCapture); return }
    setCaptureError(false)
    setCapturing(true)
    const snapshot = {}
    snapping.current = snapshot
    photoFromVideo(preview, image => {
      if (snapping.current !== snapshot) return
      snapping.current = null
      setCapturing(false)
      if (image?.size) onPhoto(image)
      else setCaptureError(true)
    })
  }

  return <section className="wash-intake-photo" aria-label="Фото госномера">
    <input ref={nativeCapture} type="file" accept="image/*" capture="environment" hidden disabled={disabled} onChange={readFile} />
    <input ref={filePicker} type="file" accept="image/*" hidden disabled={disabled} onChange={readFile} />
    <div className="wash-intake-photo-preview" data-live={live || undefined} aria-busy={scanning || capturing}>
      {!photo && active && <video ref={video} className="wash-intake-camera-video" autoPlay playsInline muted aria-label="Изображение с камеры" />}
      {photo?.url && !photo.unavailable ? <img src={photo.url} alt="Фото госномера" onError={() => onPreviewError(photo.url)} />
        : !live && <div className="wash-intake-photo-placeholder">
          <span className="wash-workspace-bay-icon"><CameraIcon /></span>
          <strong>{photo ? 'Фото получено' : cameraState === 'fallback' ? 'Фото госномера' : 'Открываем камеру…'}</strong>
        </div>}
      <button type="button" className="wash-intake-shutter" disabled={disabled || capturing}
        aria-label={photo ? 'Переснять фото' : 'Сфотографировать госномер'} onClick={capture}><CameraIcon /></button>
    </div>
    <div className="wash-intake-photo-actions">
      <button type="button" className="btn ghost" disabled={disabled} onClick={() => attach(filePicker)}>
        <Icon name="paperclip" size={17} />Выбрать фото
      </button>
      {photo && <button type="button" className="btn ghost" disabled={disabled} onClick={onRetake}>Убрать фото</button>}
      {onManual && <button type="button" className="btn ghost" disabled={disabled} onClick={onManual}>Ввести номер вручную</button>}
    </div>
    {(scanning || captureError || (enabled && cameraState === 'fallback')) && <p className="wash-intake-photo-status" role="status">
      {scanning ? 'Распознаём госномер…' : captureError ? 'Кадр не сохранился. Сделайте фото ещё раз.' : 'Можно снять номер через кнопку съёмки или выбрать фото.'}
    </p>}
  </section>
}

