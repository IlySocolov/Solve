import { readFileSync } from 'node:fs';
import { request } from 'node:https';
import { Readable } from 'node:stream';
import { getCACertificates } from 'node:tls';

const origins = new Set([
  'https://enter.tochka.com',
  'https://ecommerce.sberbank.ru',
  'https://gw.api.vtb.ru',
  'https://open.api.vtb.ru',
]);
const trustedCertificates = [
  ...getCACertificates('default'),
  readFileSync(new URL('./certs/russian-trusted-root-ca.pem', import.meta.url), 'utf8'),
];

export function sbpBankFetch(address, { method = 'GET', headers, body, signal } = {}) {
  const url = URL.parse(address);
  if (!url || !origins.has(url.origin) || url.username || url.password || url.hash) {
    return Promise.reject(new Error('Unapproved SBP API origin.'));
  }
  const payload = body instanceof URLSearchParams ? body.toString() : body;
  const outgoing = new Headers(headers);
  if (payload !== undefined) outgoing.set('Content-Length', String(Buffer.byteLength(payload)));
  return new Promise((resolve, reject) => {
    const operation = request(url, {
      method, headers: Object.fromEntries(outgoing), signal: signal ?? AbortSignal.timeout(6_000),
      ca: trustedCertificates, minVersion: 'TLSv1.2', rejectUnauthorized: true,
    }, (response) => {
      const { statusCode: status, headers: incoming } = response;
      const noBody = method === 'HEAD' || [204, 205, 304].includes(status);
      if (noBody) response.resume();
      resolve(new Response(noBody ? null : Readable.toWeb(response), { status, headers: incoming }));
    });
    operation.once('error', reject);
    operation.end(payload);
  });
}
