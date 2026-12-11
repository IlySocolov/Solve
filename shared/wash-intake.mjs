export function hasWashIntakePhone(value) {
  const phone = String(value ?? '').trim();
  const digits = phone.replace(/\D/g, '');
  return /^\+\s*7/.test(phone) ? digits.length === 11 : digits.length >= 10 && digits.length <= 15;
}
