import { useEffect, useRef, useState } from 'react'

export { supportAttachmentLimits } from '../../shared/support-attachments.mjs'

export const supportStates = { open: 'Открыт', in_progress: 'В работе', resolved: 'Решён', closed: 'Закрыт' }

export function messageEndpoint(endpoint, id) {
  return `${endpoint}/${encodeURIComponent(id)}/messages`
}

export function supportAttachmentEndpoint(endpoint, caseId, attachmentId) {
  return `${endpoint}/${encodeURIComponent(caseId)}/attachments/${encodeURIComponent(attachmentId)}`
}

export function encodeSupportAttachments(files) {
  return Promise.all(files.map((file) => new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => {
      const data = reader.result
      resolve({ name: file.name, type: file.type, base64: data.slice(data.indexOf(',') + 1) })
    }, { once: true })
    reader.addEventListener('error', () => reject(new Error(`Не удалось прочитать файл «${file.name}».`)), { once: true })
    reader.readAsDataURL(file)
  })))
}

export async function supportRequest(path, { method = 'GET', body, signal } = {}) {
  const timeout = AbortSignal.timeout(body?.attachments?.length ? 90_000 : 15_000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    const response = await fetch(path, {
      method, signal: requestSignal, credentials: 'same-origin',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const data = await response.json().catch(() => null)
    requestSignal.throwIfAborted()
    if (!response.ok || !data) {
      const error = new Error(data?.message ?? data?.error?.message ?? data?.error ?? 'Сервер поддержки недоступен.')
      error.status = response.status
      throw error
    }
    return data
  } catch (error) {
    if (error.name === 'TimeoutError') throw new Error('Сервер поддержки не ответил. Попробуйте ещё раз.', { cause: error })
    throw error
  }
}

export function useSupportResource(endpoint, interval = 0, refreshKey) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const changes = useRef(0)
  const snapshot = result?.endpoint === endpoint ? result : null

  useEffect(() => {
    if (!endpoint) return undefined
    const controller = new AbortController()
    let pending = false
    async function load() {
      if (pending || controller.signal.aborted) return
      pending = true
      const revision = changes.current
      try {
        const data = await supportRequest(endpoint, { signal: controller.signal })
        if (!controller.signal.aborted && revision === changes.current) setResult({ endpoint, data })
      } catch (error) {
        if (!controller.signal.aborted && revision === changes.current) {
          setResult((previous) => ({ endpoint, error: error.message, status: error.status, data: previous?.endpoint === endpoint ? previous.data : null }))
        }
      } finally {
        pending = false
      }
    }
    function refreshWhenVisible() { if (!document.hidden) void load() }

    void load()
    if (!interval) return () => controller.abort()
    const timer = window.setInterval(refreshWhenVisible, interval)
    window.addEventListener('focus', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [endpoint, attempt, interval, refreshKey])

  function update(transform) {
    changes.current += 1
    setResult((previous) => ({ endpoint, data: transform(previous?.endpoint === endpoint ? previous.data : null) }))
  }

  function reload() {
    setResult((previous) => previous?.endpoint === endpoint ? { ...previous, error: '' } : previous)
    setAttempt((value) => value + 1)
  }

  return { data: snapshot?.data, error: snapshot?.error, status: snapshot?.status, reload, update }
}
