import { useCallback, useEffect, useRef, useState } from 'react'
import { phoneKey } from './orderClientIndex.js'

const registrationTimeout = 12_000
const unavailableBrowser = 'Звонки в браузере требуют защищённого соединения, WebRTC и микрофона.'
const deniedMicrophone = 'Разрешите доступ к микрофону в настройках браузера.'
const missingMicrophone = 'Подключите микрофон для звонков в браузере.'
const registrationFailure = 'Не удалось зарегистрировать SIP-аккаунт Exolve. Проверьте логин и пароль.'
const connectionFailure = 'Не удалось подключиться к телефонии Exolve.'
const disconnected = 'Связь с телефонией Exolve прервана.'
const failedCall = 'Не удалось совершить звонок через Exolve.'

function supportsCalling() {
  return typeof window !== 'undefined' && window.isSecureContext &&
    typeof window.RTCPeerConnection === 'function' && typeof window.WebSocket === 'function' &&
    typeof window.Audio === 'function' && typeof window.MediaStream === 'function' &&
    typeof window.navigator.mediaDevices?.getUserMedia === 'function'
}

function phoneTarget(phone) {
  const text = String(phone ?? '').trim()
  if (!/^\+?[\d\s().-]+$/.test(text)) return null
  const digits = text.replace(/\D/g, '')
  if (text.startsWith('+')) return /^[1-9]\d{6,14}$/.test(digits) ? digits : null
  const national = phoneKey(text)
  return /^[1-9]\d{9}$/.test(national) ? '7' + national : null
}

async function microphoneAccess() {
  const media = window.navigator.mediaDevices
  let permission
  let devices
  try { permission = await window.navigator.permissions?.query({ name: 'microphone' }) } catch { /* Older browsers ask on dial. */ }
  try { devices = await media.enumerateDevices?.() } catch { /* The browser may hide unused devices. */ }
  return {
    permission,
    missing: Boolean(Array.isArray(devices) && (devices.length || permission?.state === 'granted') &&
      !devices.some(({ kind }) => kind === 'audioinput')),
  }
}

function isRegistered(owner) {
  return owner.sdk?.isConnected() && owner.sdk.isRegistered()
}

function callError(error) {
  const cause = String(error?.cause ?? error?.name ?? '')
  if (/busy/i.test(cause)) return 'Абонент занят.'
  if (/no answer/i.test(cause)) return 'Абонент не ответил.'
  if (/media access|notallowed|permission/i.test(cause)) return deniedMicrophone
  if (/notfound/i.test(cause)) return missingMicrophone
  if (/connection/i.test(cause)) return disconnected
  return failedCall
}

function releaseAudio(attempt) {
  attempt.peer?.removeEventListener('track', attempt.receiveTrack)
  attempt.audio.pause()
  attempt.audio.srcObject = null
}

function terminateRtc(call) {
  try {
    if (!call.session.isEnded()) call.session.terminate()
  } catch { /* The peer may have ended the call concurrently. */ }
}

export default function useServiceBrowserCalling(scope) {
  const connection = useRef(null)
  const outgoing = useRef(null)
  const [connectionState, setConnectionState] = useState(null)
  const [callState, setCallState] = useState(null)

  const finishCall = useCallback((attempt, { error, terminate = false, keepEnded = false } = {}) => {
    if (!attempt || outgoing.current !== attempt) return
    outgoing.current = null
    releaseAudio(attempt)
    if (terminate) {
      if (attempt.call) terminateRtc(attempt.call)
      else {
        try { attempt.owner.sdk.terminateSessions() } catch { /* An RTC session may not exist yet. */ }
      }
    }
    const call = error ? { phone: attempt.phone, status: 'failed', error }
      : keepEnded ? { phone: attempt.phone, status: 'ended' } : null
    setCallState(call ? { scope: attempt.owner.scope, call } : null)
  }, [])

  const dispose = useCallback((owner) => {
    if (!owner || connection.current !== owner) return
    connection.current = null
    owner.settle?.(false)
    for (const [event, listener] of owner.listeners) owner.ua.removeListener(event, listener)
    owner.disposeDevices?.()
    if (outgoing.current?.owner === owner) finishCall(outgoing.current, { terminate: true })
    try { owner.ua?.stop() } catch { /* The UA may already be stopped. */ }
  }, [finishCall])

  const disconnect = useCallback(() => {
    if (connection.current?.scope === scope) dispose(connection.current)
    setConnectionState(null)
    setCallState(null)
  }, [dispose, scope])

  useEffect(() => {
    if (!scope) return
    window.addEventListener('pagehide', disconnect)
    return () => {
      window.removeEventListener('pagehide', disconnect)
      if (connection.current?.scope === scope) dispose(connection.current)
    }
  }, [disconnect, dispose, scope])

  const connect = useCallback(async ({ login, password } = {}) => {
    if (!scope) return false
    disconnect()
    function show(status, error = '') { setConnectionState({ scope, status, error }) }
    const sipLogin = String(login ?? '').trim()
    if (!/^[\w.+-]{1,160}$/.test(sipLogin) || typeof password !== 'string' || !password) {
      show('error', 'Укажите SIP-логин и пароль Exolve.')
      return false
    }
    if (!supportsCalling()) {
      show('error', unavailableBrowser)
      return false
    }

    const owner = { scope, listeners: [] }
    connection.current = owner
    show('connecting')
    try {
      const { permission, missing } = await microphoneAccess()
      if (connection.current !== owner) return false
      if (permission?.state === 'denied' || missing) {
        dispose(owner)
        show('error', missing ? missingMicrophone : deniedMicrophone)
        return false
      }
      owner.permission = permission
      const { createSipInstance } = await import('@mts-exolve/web-voice-sdk')
      if (connection.current !== owner) return false
      owner.sdk = createSipInstance({ sipLogin, sipPassword: password, ssl: true, maxLines: 1 })
      owner.ua = owner.sdk.SIPInstance

      const media = window.navigator.mediaDevices
      function refreshDevices() {
        void microphoneAccess().then((access) => {
          if (connection.current === owner) Object.assign(owner, access)
        })
      }
      media.addEventListener?.('devicechange', refreshDevices)
      owner.disposeDevices = () => media.removeEventListener?.('devicechange', refreshDevices)

      return await new Promise((resolve) => {
        const timer = window.setTimeout(() => failRegistration(connectionFailure), registrationTimeout)
        owner.settle = (result) => {
          window.clearTimeout(timer)
          owner.settle = null
          resolve(result)
        }

        function failRegistration(message) {
          if (connection.current !== owner) return
          dispose(owner)
          show('error', message)
        }

        function onRegistered() {
          if (connection.current !== owner || !isRegistered(owner)) return
          show('ready')
          owner.settle?.(true)
        }

        function onDisconnected() {
          if (connection.current !== owner) return
          if (outgoing.current?.owner === owner) finishCall(outgoing.current, { error: disconnected, terminate: true })
          if (!owner.settle) show('connecting')
        }

        owner.listeners = [
          ['registered', onRegistered],
          ['registrationFailed', () => failRegistration(registrationFailure)],
          ['disconnected', onDisconnected],
          ['unregistered', onDisconnected],
        ]
        for (const [event, listener] of owner.listeners) owner.ua.on(event, listener)
        owner.ua.start()
      })
    } catch {
      if (connection.current === owner) {
        dispose(owner)
        show('error', connectionFailure)
      }
      return false
    }
  }, [disconnect, dispose, finishCall, scope])

  const dial = useCallback((phone) => {
    if (outgoing.current?.owner.scope === scope) return true
    const owner = connection.current
    if (!scope || owner?.scope !== scope || !isRegistered(owner) || !supportsCalling()) return false
    const micDenied = owner.permission?.state === 'denied' ||
      (owner.microphoneDenied && owner.permission?.state !== 'granted')
    if (micDenied || owner.missing) {
      setConnectionState({ scope, status: 'error', error: owner.missing ? missingMicrophone : deniedMicrophone })
      return false
    }
    const target = phoneTarget(phone)
    if (!target) return false

    let audio
    let remote
    try {
      audio = new window.Audio()
      remote = new window.MediaStream()
      audio.srcObject = remote
    }
    catch { return false }
    audio.autoplay = true
    audio.playsInline = true
    const attempt = { owner, phone, audio }
    outgoing.current = attempt

    function publish(status) {
      if (outgoing.current !== attempt) return
      setCallState((previous) => previous?.call.status === 'connected' && status !== 'connected'
        ? previous : { scope, call: { phone, status } })
    }

    function play() {
      audio.play()?.catch((error) => {
        if (error?.name === 'NotAllowedError' && remote.getAudioTracks().length && outgoing.current === attempt) {
          setCallState((previous) => ({ scope, call: {
            phone, status: previous?.call.status ?? 'connected', error: 'Браузер заблокировал звук звонка.',
          } }))
        }
      })
    }

    function receiveTrack({ track }) {
      if (track?.kind !== 'audio' || outgoing.current !== attempt || remote.getAudioTracks().includes(track)) return
      remote.addTrack(track)
      play()
    }

    function fail(error, terminate = false) {
      if (outgoing.current !== attempt) return
      const message = callError(error)
      if (message === deniedMicrophone) owner.microphoneDenied = true
      if (message === missingMicrophone) owner.missing = true
      finishCall(attempt, { error: message, terminate })
    }

    setCallState({ scope, call: { phone, status: 'dialing' } })
    play()
    async function placeCall() {
      try {
        const call = await owner.sdk.call(target, {
          progress: () => publish('ringing'),
          confirmed: () => publish('connected'),
          failed: fail,
          ended: () => finishCall(attempt),
        })
        if (outgoing.current !== attempt) {
          terminateRtc(call)
          return
        }
        attempt.call = call
        attempt.peer = call.getConnection()
        attempt.receiveTrack = receiveTrack
        attempt.peer?.addEventListener('track', receiveTrack)
        for (const receiver of attempt.peer?.getReceivers() ?? []) receiveTrack(receiver)
      } catch (error) {
        fail(error, true)
      }
    }
    void placeCall()
    return true
  }, [finishCall, scope])

  const endCall = useCallback(() => {
    if (outgoing.current?.owner.scope === scope) finishCall(outgoing.current, { terminate: true, keepEnded: true })
  }, [finishCall, scope])

  const dismissCall = useCallback(() => {
    if (!outgoing.current || outgoing.current.owner.scope !== scope) setCallState(null)
  }, [scope])

  const current = connectionState?.scope === scope ? connectionState : null
  return {
    status: current?.status ?? 'idle', error: current?.error ?? '',
    connect, disconnect, dial, endCall, dismissCall,
    call: callState?.scope === scope ? callState.call : null,
  }
}
