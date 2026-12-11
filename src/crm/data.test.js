import assert from 'node:assert/strict'
import { test } from 'node:test'
import { api, hasPendingCrmWrites, subscribeToCrmWrites, washRecordMatcher } from './data.js'
import { washPhoneMatcher } from './orderPhone.js'

test('wash phone search matches formatted, legacy and national Russian numbers in mixed searches', () => {
  const variants = ['+7 (999) 123-45-67', '8 999 123 45 67', '9991234567']
  for (const query of [...variants, '8 999 123', '+7 (999) 123', '45 67']) {
    const phoneMatches = washPhoneMatcher(query)
    const recordMatches = washRecordMatcher(query)
    for (const phone of variants) {
      assert.equal(phoneMatches(phone), true, query + ' / ' + phone)
      assert.equal(recordMatches({ phone }), true, query + ' / ' + phone)
    }
    assert.equal(phoneMatches('+7 (903) 010-98-20'), false)
  }
  assert.equal(washPhoneMatcher('8005553535')('+7 (800) 555-35-35'), true)
  assert.equal(washPhoneMatcher('8 999 123 45 67')('+81 999 123 4567'), false)
  assert.equal(washPhoneMatcher('+81 999 123 4567')('8 999 123 45 67'), false)
  assert.equal(washPhoneMatcher('+49 30 1234')('+49 (30) 123456'), true)
  assert.equal(washPhoneMatcher('Клиент 567')('+7 (999) 123-45-67'), false)
  assert.equal(washPhoneMatcher('')(''), false)
  assert.equal(washRecordMatcher('Toyota')({ vehicle: 'Toyota Camry' }), true)
  assert.equal(washRecordMatcher('A123BC')({ plate: 'А123ВС 77' }), true)
})

function mockResponse(t, fetch) {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { pathname: '/' } } })
  t.after(() => Reflect.deleteProperty(globalThis, 'window'))
  return t.mock.method(globalThis, 'fetch', fetch)
}

function waitForAbort(signal) {
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
}

test('read times out even if headers arrived before the deadline', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let finishedHeaders
  const readingBody = new Promise((resolve) => { finishedHeaders = resolve })
  mockResponse(t, async (path, { signal }) => ({
    ok: true, status: 200,
    json() {
      finishedHeaders()
      return waitForAbort(signal)
    },
  }))

  const result = assert.rejects(api('/state?enterprise=service'), (error) => {
    assert.match(error.message, /Срок ожидания/)
    assert.doesNotMatch(error.message, /могла выполниться/)
    return true
  })
  await readingBody
  t.mock.timers.tick(25_000)
  await result
})

test('write waits longer and times out without resending the request', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fetch = mockResponse(t, (path, { signal }) => waitForAbort(signal))
  const result = assert.rejects(api('/orders', { method: 'POST', body: {} }), /Срок ожидания.*могла выполниться/)

  t.mock.timers.tick(25_000)
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, false)
  t.mock.timers.tick(35_000)
  await result
  assert.equal(fetch.mock.callCount(), 1)
})

test('file write has its own deadline and caller cancellation stays an AbortError', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fetch = mockResponse(t, (path, { signal }) => waitForAbort(signal))
  const controller = new AbortController()
  const result = assert.rejects(api('/orders/id/photos', {
    method: 'POST', body: { base64: 'encoded photo' }, signal: controller.signal,
  }), { name: 'AbortError' })

  t.mock.timers.tick(60_000)
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, false)
  controller.abort()
  await result
})

test('server rejection retains status, code and conflict', async (t) => {
  const conflict = { number: 1024 }
  mockResponse(t, async () => new Response(JSON.stringify({ error: 'Время занято.', code: 'WASH_BOOKING_CONFLICT', conflict }), { status: 409 }))

  await assert.rejects(api('/orders', { method: 'POST', body: {} }), {
    message: 'Время занято.', status: 409, code: 'WASH_BOOKING_CONFLICT', conflict,
  })
})

test('successful request removes the deadline and caller cancellation hook', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const fetch = mockResponse(t, async () => new Response('{"ok":true}'))
  const controller = new AbortController()
  assert.deepEqual(await api('/state', { signal: controller.signal }), { ok: true })

  t.mock.timers.tick(25_000)
  controller.abort()
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, false)
})

test('interrupted write response leaves the operation unconfirmed', async (t) => {
  const cause = new TypeError('Network connection lost')
  mockResponse(t, async () => ({ ok: true, status: 201, json: () => Promise.reject(cause) }))

  await assert.rejects(api('/orders', { method: 'POST', body: {} }), {
    message: /Проверьте подключение.*могла выполниться/, status: 201, cause,
  })
})

test('waiting for all CRM writes ignores reads and releases after cancellation', async (t) => {
  let finishSave
  let finishRead
  const saving = new Promise((resolve) => { finishSave = resolve })
  const reading = new Promise((resolve) => { finishRead = resolve })
  mockResponse(t, (path, { signal }) => {
    if (path === '/api/orders') return saving
    if (path === '/api/state') return reading
    return waitForAbort(signal)
  })

  const states = []
  t.after(subscribeToCrmWrites(() => states.push(hasPendingCrmWrites())))
  const read = api('/state')
  assert.equal(hasPendingCrmWrites(), false)
  const save = api('/orders', { method: 'POST', body: {} })
  const controller = new AbortController()
  const cancelled = assert.rejects(api('/clients/id', { method: 'PATCH', body: {}, signal: controller.signal }), { name: 'AbortError' })
  assert.deepEqual(states, [true])

  finishSave(new Response('{"ok":true}'))
  await save
  assert.equal(hasPendingCrmWrites(), true)
  controller.abort()
  await cancelled
  assert.deepEqual(states, [true, false])
  finishRead(new Response('{"ok":true}'))
  await read
  assert.deepEqual(states, [true, false])
})
