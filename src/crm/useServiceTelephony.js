import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, crmApiPath } from './data.js'
import { startServiceCallRingtone } from './service-call-ringtone.js'

const moscowDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', dateStyle: 'short' })
const emptyCalls = []
const emptyMarks = {}
const emptyProviders = []
const liveStatuses = new Set(['incoming', 'answered', 'ended', 'missed'])
const denied = (error) => error.status === 401 || error.status === 403

function incomingSnapshot(event) {
  try {
    const { enabled, calls } = JSON.parse(event.data)
    if (!enabled || !Array.isArray(calls)) return emptyCalls
    return calls.filter((call) => call?.direction === 'incoming' && /^\d{1,20}$/.test(call.id) &&
      typeof call.phone === 'string' && Number.isFinite(Date.parse(call.createdAt)) &&
      Number.isFinite(Date.parse(call.updatedAt)) && liveStatuses.has(call.status))
  } catch { return emptyCalls }
}

function readMarks(key) {
  if (!key) return emptyMarks
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : emptyMarks
  } catch { return emptyMarks }
}

async function journal(day, signal) {
  const query = `?day=${encodeURIComponent(day)}`
  const settings = { signal, cache: 'no-store' }
  const [exolveResult, providerResult] = await Promise.allSettled([
    api('/telephony/exolve/calls' + query, settings),
    api('/telephony/providers/calls' + query, settings),
  ])
  for (const result of [exolveResult, providerResult]) {
    if (result.status === 'rejected' && denied(result.reason)) throw result.reason
  }
  if (exolveResult.status === 'rejected' && providerResult.status === 'rejected') throw exolveResult.reason
  const exolve = exolveResult.value
  const providers = providerResult.value
  const demo = providers?.demo === true
  return {
    configured: Boolean(exolve?.configured || providers?.configured),
    demo, exolveConfigured: !demo && Boolean(exolve?.configured),
    liveEnabled: !demo && exolve?.liveEnabled === true,
    outboundProviders: Array.isArray(providers?.outboundProviders) ? providers.outboundProviders : emptyProviders,
    calls: [...(exolve?.calls ?? emptyCalls), ...(providers?.calls ?? emptyCalls)],
    syncError: [exolve?.syncError, providers?.syncError, exolveResult.reason?.message, providerResult.reason?.message].filter(Boolean).join(' '),
  }
}

export function useServiceTelephony(scope, onMissedCall, { mayNotify = true } = {}) {
  const [selectedDay, setSelectedDay] = useState(null)
  const [latest, setLatest] = useState(null)
  const [archive, setArchive] = useState(null)
  const [revision, setRevision] = useState(0)
  const [active, setActive] = useState(null)
  const [changedMarks, setChangedMarks] = useState(null)
  const [liveMissed, setLiveMissed] = useState(null)
  const [callbackMarks, setCallbackMarks] = useState(null)
  const [demoHistory, setDemoHistory] = useState(null)
  const missedCalls = useRef(null)
  const notificationsEnabled = useRef(mayNotify)
  const activeScope = useRef(scope)
  const demoSignal = useRef(null)
  const markKey = scope ? 'solve.service-exolve.marks:' + scope : null
  const savedMarks = useMemo(() => readMarks(markKey), [markKey])
  const marks = changedMarks?.key === markKey ? changedMarks.entries : savedMarks
  const live = scope && latest?.scope === scope ? latest : null
  const liveCalls = live?.calls ?? emptyCalls
  const savedCallbacks = scope && callbackMarks?.scope === scope ? callbackMarks.entries : emptyMarks
  const resolvedMissedKey = useMemo(() => {
    const ids = new Set(Object.keys(savedCallbacks))
    for (const call of liveCalls) {
      if (call.direction === 'incoming' && call.status === 'missed' && call.calledBackAt) ids.add(call.id)
    }
    return JSON.stringify([...ids].sort())
  }, [liveCalls, savedCallbacks])
  const resolvedMissedIds = useMemo(() => new Set(JSON.parse(resolvedMissedKey)), [resolvedMissedKey])
  const today = live?.day ?? moscowDay.format(new Date())
  const day = selectedDay && selectedDay.scope === scope ? selectedDay.day : today
  const configured = Boolean(live?.configured)
  const demo = live?.demo === true
  const hasJournal = configured || demo
  const exolveConfigured = live?.exolveConfigured === true
  const liveEventsEnabled = exolveConfigured && live.liveEnabled === true
  const shown = day === today ? live : hasJournal && archive?.scope === scope && archive.day === day ? archive : null
  const refresh = useCallback(() => setRevision((value) => value + 1), [])

  useEffect(() => {
    missedCalls.current = scope ? { scope, startedAt: Date.now(), seen: new Set() } : null
  }, [scope])

  useLayoutEffect(() => {
    notificationsEnabled.current = mayNotify
    activeScope.current = scope
  }, [mayNotify, scope])

  const stopDemoSignal = useCallback(() => {
    const signal = demoSignal.current
    if (!signal) return
    signal.stop()
    window.clearTimeout(signal.timer)
    demoSignal.current = null
  }, [])

  useEffect(() => stopDemoSignal, [scope, demo, stopDemoSignal])

  const reportMissed = useCallback((call, wasRinging = false) => {
    const tracker = missedCalls.current
    if (!notificationsEnabled.current || !tracker || tracker.scope !== scope || call.direction !== 'incoming' || call.status !== 'missed' || call.calledBackAt ||
        tracker.seen.has(call.id)) return
    tracker.seen.add(call.id)
    if (wasRinging || Date.parse(call.endedAt ?? call.updatedAt ?? call.createdAt) >= tracker.startedAt) {
      onMissedCall?.(call)
    }
  }, [scope, onMissedCall])

  useEffect(() => {
    if (!markKey || changedMarks?.key !== markKey) return
    try { localStorage.setItem(markKey, JSON.stringify(changedMarks.entries)) } catch { /* Retain marks until the tab closes. */ }
  }, [markKey, changedMarks])

  useEffect(() => {
    if (!markKey) return
    const updateMarks = (event) => {
      if (event.key === markKey || event.key === null) setChangedMarks({ key: markKey, entries: readMarks(markKey) })
    }
    window.addEventListener('storage', updateMarks)
    return () => window.removeEventListener('storage', updateMarks)
  }, [markKey])

  useEffect(() => {
    if (!scope || !liveEventsEnabled || typeof EventSource !== 'function') return
    const source = new EventSource(crmApiPath('/telephony/exolve/events'))
    const observed = new Set()
    function receive(event) {
      const calls = incomingSnapshot(event)
      setLiveMissed({ scope, calls: calls.filter(({ status }) => status === 'missed') })
      for (const call of calls) {
        reportMissed(call, observed.has(call.id))
        observed.add(call.id)
      }
    }
    source.addEventListener('call', receive)
    return () => source.close()
  }, [scope, liveEventsEnabled, reportMissed])

  const forgetCalls = useCallback((activeScope, dayKey, reason) => {
    setLatest({ scope: activeScope, day: dayKey, configured: false, calls: emptyCalls, syncError: reason.message })
    setArchive(null)
    setActive(null)
  }, [])

  useEffect(() => {
    if (!scope) return
    const controller = new AbortController()
    let timer
    async function poll() {
      const currentDay = moscowDay.format(new Date())
      let interval = 25_000
      try {
        const result = await journal(currentDay, controller.signal)
        if (controller.signal.aborted) return
        const tracker = missedCalls.current
        if (result.configured && !result.syncError && tracker?.scope === scope) {
          for (const call of result.calls ?? emptyCalls) reportMissed(call)
        }
        if (result.configured) interval = 10_000
        setLatest({ ...result, scope, day: currentDay })
      } catch (error) {
        if (controller.signal.aborted) return
        if (denied(error)) forgetCalls(scope, currentDay, error)
        else setLatest((previous) => ({
          ...(previous?.scope === scope && previous.day === currentDay ? previous : {}),
          configured: previous?.scope === scope && previous.configured,
          scope, day: currentDay, syncError: error.message || 'Не удалось обновить журнал звонков.',
        }))
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, interval)
    }
    void poll()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [scope, revision, reportMissed, forgetCalls])

  useEffect(() => {
    if (!scope || day === today || !hasJournal) return
    const controller = new AbortController()
    journal(day, controller.signal).then((result) => {
      if (!controller.signal.aborted) setArchive({ ...result, scope, day })
    }).catch((error) => {
      if (controller.signal.aborted) return
      if (denied(error)) forgetCalls(scope, today, error)
      else setArchive({ scope, day, syncError: error.message || 'Не удалось загрузить журнал звонков.' })
    })
    return () => controller.abort()
  }, [scope, day, today, hasJournal, revision, forgetCalls])

  function decorate(call) {
    const mark = marks[call.id]
    return { ...call, source: call.source ?? 'exolve', processedAt: call.processedAt ?? mark?.processedAt ?? null,
      calledBackAt: calledBackAt(call) }
  }

  function calledBackAt(call) {
    return call.calledBackAt ?? savedCallbacks[call.id] ?? null
  }

  async function markCalledBack(call) {
    if (!scope || call.direction !== 'incoming' || call.status !== 'missed' || calledBackAt(call)) return
    const callTime = new Date(call.createdAt)
    if (!Number.isFinite(callTime.getTime())) throw new Error('Время звонка неизвестно. Обновите журнал.')
    const { id, calledBackAt: stamp } = await api('/telephony/callback-resolutions', { method: 'POST', body: {
      id: call.id, source: call.source ?? 'exolve', day: moscowDay.format(callTime),
    } })
    if (id !== call.id || !Number.isFinite(Date.parse(stamp))) throw new Error('Не удалось подтвердить отметку о перезвоне.')
    if (activeScope.current !== scope) return
    setCallbackMarks(current => ({ scope, entries: { ...(current?.scope === scope ? current.entries : {}), [id]: stamp } }))
  }

  function markCallProcessed(id) {
    if (!markKey || !/^(?:\d{1,20}|[a-z0-9-]+:[A-Za-z0-9_-]{43}|demo:[a-f0-9-]{36})$/.test(id)) return
    const now = new Date().toISOString()
    setChangedMarks((current) => {
      const entries = { ...readMarks(markKey), ...(current?.key === markKey ? current.entries : savedMarks) }
      const previous = entries[id]
      return { key: markKey, entries: {
        ...entries, [id]: {
          ...previous, processedAt: previous?.processedAt || now,
        },
      } }
    })
  }

  const testHistory = demo && demoHistory?.scope === scope ? demoHistory.calls : emptyCalls
  const callsOnDay = (value) => testHistory.filter((call) => moscowDay.format(new Date(call.createdAt)) === value)
  const calls = [...callsOnDay(day), ...(shown?.calls ?? emptyCalls)].map(decorate)
  const latestCalls = [...callsOnDay(today), ...liveCalls]
  const missedToday = new Map()
  if (liveEventsEnabled && liveMissed?.scope === scope) {
    for (const call of liveMissed.calls) {
      if (moscowDay.format(new Date(call.createdAt)) === today) missedToday.set(call.id, call)
    }
  }
  for (const call of latestCalls) {
    if (call.direction === 'incoming' && call.status === 'missed') missedToday.set(call.id, call)
    else missedToday.delete(call.id)
  }
  const unreadMissed = [...missedToday.values()].filter((call) => !calledBackAt(call)).length
  const activeForScope = hasJournal && active?.scope === scope ? active : null
  const displayed = activeForScope && (latestCalls.find(({ id }) => id === activeForScope.call.id)
    ?? shown?.calls?.find(({ id }) => id === activeForScope.call.id) ?? activeForScope.call)
  const activeCall = displayed ? decorate(displayed) : null

  function finishDemoCall(call, status, close = false) {
    stopDemoSignal()
    const endedAt = new Date().toISOString()
    const durationSeconds = Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(call.createdAt)) / 1000))
    const recordingAvailable = status === 'answered'
    const completedCall = { ...call, status, endedAt, durationSeconds, recordingAvailable,
      talkSeconds: recordingAvailable ? 10 : 0 }
    setDemoHistory((previous) => ({ scope, calls: [completedCall, ...(previous?.scope === scope ? previous.calls : emptyCalls)].slice(0, 25) }))
    setActive((previous) => previous?.call.id === call.id ? close ? null : { ...previous, call: completedCall } : previous)
    if (status === 'missed') reportMissed(completedCall, true)
  }

  function startDemoCall({ phone = live?.calls.find((entry) => entry.source === 'demo' && entry.recordingAvailable)?.phone,
    direction = 'incoming' } = {}) {
    if (!demo || !phone || demoSignal.current || (activeCall?.source === 'demo' && !activeCall.endedAt)) return false
    const createdAt = new Date().toISOString()
    const incoming = direction === 'incoming'
    const call = {
      id: `demo:${crypto.randomUUID()}`, source: 'demo', providerLabel: 'Тестовый звонок', phone, direction,
      status: incoming ? 'incoming' : 'dialing', createdAt, startedAt: createdAt,
    }
    setSelectedDay(null)
    setActive({ scope, call })
    demoSignal.current = {
      stop: incoming ? startServiceCallRingtone() : () => {},
      timer: window.setTimeout(() => finishDemoCall(call, incoming ? 'missed' : 'answered', incoming), incoming ? 25000 : 1600),
    }
    return true
  }

  function actOnDemoCall(action) {
    if (!demo || activeCall?.source !== 'demo' || activeCall.endedAt) return
    if (action === 'answer' && activeCall.status === 'incoming') {
      stopDemoSignal()
      const { id } = activeCall
      setActive((previous) => previous?.call.id === id ? { ...previous, call: { ...previous.call, status: 'answered' } } : previous)
    } else if (action === 'reject') finishDemoCall(activeCall, 'declined', true)
    else if (action === 'finish' && activeCall.status === 'answered') finishDemoCall(activeCall, 'answered')
  }

  return {
    calls, activeCall, day, refresh, configured, demo, exolveConfigured, startDemoCall, actOnDemoCall,
    unreadMissed, resolvedMissedIds, outboundProviders: live?.outboundProviders ?? emptyProviders, markCalledBack,
    demoInProgress: activeCall?.source === 'demo' && !activeCall.endedAt,
    syncError: shown?.syncError || live?.syncError,
    loading: Boolean(scope && (!live || (hasJournal && !shown))),
    setDay: (value) => setSelectedDay(value === today ? null : { scope, day: value }),
    openCall: (id) => {
      const call = calls.find((entry) => entry.id === id) ?? latestCalls.find((entry) => entry.id === id)
      if (call) setActive({ scope, call })
    },
    dismissCall: (id = activeCall?.id) => {
      if (id === activeCall?.id && activeCall?.source === 'demo' && !activeCall.endedAt) {
        finishDemoCall(activeCall, activeCall.status === 'answered' ? 'answered' : 'declined', true)
      } else setActive((current) => current?.scope === scope && current.call.id === id ? null : current)
    },
    markCallProcessed,
  }
}
