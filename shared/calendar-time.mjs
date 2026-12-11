const calendarTime = /^(\d{4}-\d{2}-\d{2})(T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/i;

export function parseCalendarTime(value, { requireTime = false } = {}) {
  if (typeof value !== 'string' || value.length > 100) return NaN;
  const parts = calendarTime.exec(value);
  if (!parts || (requireTime && !parts[2])) return NaN;
  const day = new Date(`${parts[1]}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== parts[1]) return NaN;
  return Date.parse(value);
}
