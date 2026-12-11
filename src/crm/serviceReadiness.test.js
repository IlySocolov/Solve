import assert from 'node:assert/strict'
import { test } from 'node:test'
import { estimateServiceReadiness, nextServiceBookingTime, serviceReadinessMode, serviceWorkMinutes } from '../../shared/service-readiness.mjs'

const dayHours = { opensAt: '09:00', closesAt: '18:00' }
const nightHours = { opensAt: '22:00', closesAt: '06:00' }
const moscowTime = (time) => Date.parse(`${time}:00+03:00`)

test('service readiness rounds upward and carries remaining work to the next shift', () => {
  assert.equal(estimateServiceReadiness(moscowTime('2026-12-03T11:00'), 85, dayHours), moscowTime('2026-12-03T12:30'))
  assert.equal(estimateServiceReadiness(moscowTime('2026-12-03T11:00'), 90, dayHours), moscowTime('2026-12-03T12:30'))
  assert.equal(estimateServiceReadiness(moscowTime('2026-12-03T17:30'), 90, dayHours), moscowTime('2026-12-04T10:00'))
  assert.equal(estimateServiceReadiness(moscowTime('2026-12-04T01:15'), 40, nightHours), moscowTime('2026-12-04T02:00'))
  assert.equal(estimateServiceReadiness(moscowTime('2026-12-04T05:30'), 90, nightHours), moscowTime('2026-12-04T23:00'))
})

test('new service appointment defaults to the next valid time and counts approved work only', () => {
  assert.equal(nextServiceBookingTime(moscowTime('2026-12-03T09:18'), dayHours), moscowTime('2026-12-03T09:30'))
  assert.equal(nextServiceBookingTime(moscowTime('2026-12-03T18:17'), dayHours), moscowTime('2026-12-04T09:00'))
  assert.equal(serviceWorkMinutes([
    { duration: 35, quantity: 2 },
    { kind: 'service', approval: 'pending', duration: 60 },
    { kind: 'part', duration: 80 },
    { kind: 'service' },
  ]), 70)
  assert.equal(serviceWorkMinutes([{ approval: 'pending', duration: 35, quantity: 2 }, { duration: 60 }], 'pending'), 70)
})

test('a saved legacy promise remains a manual commitment and explicit calculation survives hydration', () => {
  assert.equal(serviceReadinessMode({ promisedAt: '2026-12-03T11:00:00+03:00' }), 'manual')
  assert.equal(serviceReadinessMode({ readinessMode: 'auto', promisedAt: '2026-12-03T11:00:00+03:00' }), 'auto')
  assert.equal(serviceReadinessMode({ readinessMode: 'manual', promisedAt: null }), 'manual')
  assert.equal(serviceReadinessMode({ promisedAt: null }), 'auto')
})
