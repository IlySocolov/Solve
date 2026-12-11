import { minuteMs, serviceBookingHours, serviceBookingTimeAllowed } from './service-booking.mjs';

const dayMs = 1440 * minuteMs;
const moscowOffset = 180 * minuteMs;
const halfHour = 30 * minuteMs;

export function nextServiceBookingTime(now, profile) {
  const rounded = Math.ceil(now / halfHour) * halfHour;
  if (serviceBookingTimeAllowed(rounded, profile)) return rounded;
  const { opens } = serviceBookingHours(profile);
  const midnight = Math.floor((now + moscowOffset) / dayMs) * dayMs - moscowOffset;
  const opening = midnight + opens * minuteMs;
  const nextOpening = opening >= rounded ? opening : opening + dayMs;
  const aligned = Math.ceil(nextOpening / halfHour) * halfHour;
  return serviceBookingTimeAllowed(aligned, profile) ? aligned : nextOpening;
}

export function serviceWorkMinutes(items = [], approvalStatus = 'approved') {
  return Math.ceil(items.reduce((total, { kind, approval, duration, quantity }) => {
    if ((kind && kind !== 'service') || (approval || 'approved') !== approvalStatus) return total;
    const time = Number(duration);
    const count = Number(quantity ?? 1);
    return Number.isInteger(time) && time > 0 && Number.isFinite(count) && count > 0 ? total + time * count : total;
  }, 0));
}

export function formatServiceWorkDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours && `${hours} ч`, remainder && `${remainder} мин`].filter(Boolean).join(' ');
}

export function serviceReadinessMode(source) {
  if (source?.readinessMode === 'auto' || source?.readinessMode === 'manual') return source.readinessMode;
  return source?.promisedAt ? 'manual' : 'auto';
}

export function serviceWorkStart(order, fallback = NaN) {
  for (const value of [order?.startedAt, order?.scheduledAt, order?.receivedAt, order?.createdAt]) {
    const timestamp = Date.parse(value);
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return fallback;
}

export function estimateServiceReadiness(start, workMinutes, profile) {
  if (!Number.isFinite(start) || !Number.isFinite(workMinutes) || workMinutes <= 0) return null;

  const { opens, closes } = serviceBookingHours(profile);
  const midnight = Math.floor((start + moscowOffset) / dayMs) * dayMs - moscowOffset;
  let opening = midnight + opens * minuteMs;
  let closing = midnight + closes * minuteMs;
  if (start < closing - dayMs) {
    opening -= dayMs;
    closing -= dayMs;
  }

  const work = Math.ceil(workMinutes) * minuteMs;
  const firstStart = Math.max(start, opening);
  const firstCapacity = Math.max(0, closing - firstStart);
  let finish = firstStart + work;
  if (work > firstCapacity) {
    const shiftLength = closing - opening;
    const remaining = work - firstCapacity;
    const fullShifts = Math.ceil(remaining / shiftLength) - 1;
    finish = opening + (fullShifts + 1) * dayMs + remaining - fullShifts * shiftLength;
    closing += (fullShifts + 1) * dayMs;
  }

  let rounded = Math.ceil(finish / halfHour) * halfHour;
  if (rounded > closing) {
    const nextOpening = closing - (closes - opens) * minuteMs + dayMs;
    const nextClosing = closing + dayMs;
    rounded = Math.min(nextClosing, Math.ceil(nextOpening / halfHour) * halfHour);
  }
  return rounded < Date.UTC(10000, 0, 1) ? rounded : null;
}
