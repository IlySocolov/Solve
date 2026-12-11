export const workDayMotivationLabel = 'За день с выполненной работой';

export const confirmedMotivationBases = Object.freeze({
  hour: { label: 'За отработанный час', amountLabel: 'Ставка за час, ₽', quantityLabel: 'Отработано часов', step: 0.01 },
  shift: { label: 'За отработанную смену', amountLabel: 'Ставка за смену, ₽', quantityLabel: 'Отработано смен', step: 1 },
  bonus: { label: 'Разовая премия', amountLabel: 'Премия, ₽' },
});

export function confirmedMotivationRules(employee, groups) {
  const scheme = groups.find(({ id, kind }) => id === employee?.motivationId && kind === 'motivation');
  return (scheme?.rules ?? []).filter(({ type, basis, trigger }) =>
    type === 'fixed' && trigger === 'confirmed' && Object.hasOwn(confirmedMotivationBases, basis));
}

export function confirmedAccrualAmount(rate, quantity) {
  return Math.round(Math.round(rate * 100) * Math.round(quantity * 100) / 100) / 100;
}

export function confirmedShiftAccrualKopecks(hourlyRateInKopecks, durationMilliseconds) {
  if (!Number.isSafeInteger(hourlyRateInKopecks) || hourlyRateInKopecks < 0 ||
      !Number.isSafeInteger(durationMilliseconds) || durationMilliseconds < 0) return 0;
  const millisecondsPerHour = 3_600_000n;
  return Number((BigInt(hourlyRateInKopecks) * BigInt(durationMilliseconds) + millisecondsPerHour / 2n) / millisecondsPerHour);
}

export function confirmedShiftDurationLabel(durationMilliseconds) {
  const hours = Math.floor(durationMilliseconds / 3_600_000);
  const minutes = Math.floor(durationMilliseconds % 3_600_000 / 60_000);
  const seconds = durationMilliseconds % 60_000 / 1000;
  return [hours && `${hours} ч`, minutes && `${minutes} мин`, seconds && `${String(seconds).replace('.', ',')} с`]
    .filter(Boolean).join(' ') || '0 мин';
}
