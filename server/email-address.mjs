import { domainToASCII } from 'node:url';

export function isSingleEmail(value) {
  if (typeof value !== 'string' || value.length > 254 || /[\s\p{Cc}\p{Cf}(),:;<>[\]\\"]/u.test(value)) return false;
  const [local, domain, extra] = value.split('@');
  if (!local || !domain || extra !== undefined || Buffer.byteLength(local) > 64 || /(^\.|\.\.|\.$)/.test(local)) return false;
  if (!/^[\p{L}\p{N}\p{M}.-]+$/u.test(domain)) return false;
  const labels = domainToASCII(domain).split('.');
  return labels.length >= 2 && labels.every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label));
}
