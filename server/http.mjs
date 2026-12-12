import { createReadStream, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { constants, gzip } from 'node:zlib';
import { RequestError } from './orders.mjs';
import { WASH_STAFF_ORIGIN, washStaffManifestPath, washStaffPageRoute } from '../shared/wash-staff-route.mjs';

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.ttf': 'font/ttf',
  '.jpeg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const jsonHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};
const compressGzip = promisify(gzip);
const connectorReleaseDirectory = resolve(fileURLToPath(new URL('../downloads/', import.meta.url)));

const privateStaticSegment = /^(?:backups?|credentials|dumps?|logs?|secrets?)(?:\.|$)|\.(?:map|env|sqlite3?(?:[-.]\w+)?|db(?:[-.]\w+)?|sql|dump|log|bak|backup|key|pem|p8|p12|pfx|pkcs8|jks|keystore|zip|gz|tgz|rar|7z|tar)(?:\.|$)/i;

export async function requestBody(request, limit = 256 * 1024) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new RequestError(415, 'Отправьте данные в формате JSON.');
  }
  if (Number(request.headers['content-length']) > limit) throw new RequestError(413, 'Слишком большой запрос.');
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new RequestError(413, 'Слишком большой запрос.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new RequestError(400, 'Проверьте данные запроса.');
  }
}

export function sendJson(response, status, body) {
  response.writeHead(status, jsonHeaders);
  response.end(JSON.stringify(body));
}

function acceptsGzip(header = '') {
  const qualities = new Map();
  for (const value of header.split(',')) {
    const [encoding, weight] = value.toLowerCase().split(';');
    const name = encoding.trim();
    if (name !== 'gzip' && name !== '*') continue;
    const quality = weight === undefined ? 1 :
      Number(/^\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*$/.exec(weight)?.[1] ?? 0);
    qualities.set(name, Math.min(qualities.get(name) ?? 1, quality));
  }
  return (qualities.get('gzip') ?? qualities.get('*') ?? 0) > 0;
}

export async function sendGzipJson(request, response, status, body) {
  const headers = { ...jsonHeaders, Vary: 'Accept-Encoding' };
  const json = JSON.stringify(body);
  if (!acceptsGzip(request.headers['accept-encoding'])) {
    response.writeHead(status, headers);
    return response.end(json);
  }
  const compressed = await compressGzip(json, { level: constants.Z_BEST_SPEED });
  if (response.destroyed) return;
  response.writeHead(status, { ...headers, 'Content-Encoding': 'gzip' });
  response.end(compressed);
}

export function sendRequestError(response, error) {
  if (Number.isSafeInteger(error.retryAfter)) response.setHeader('Retry-After', String(error.retryAfter));
  return sendJson(response, error.status, {
    error: error.message,
    ...(error.code && { code: error.code }),
    ...(error.conflict && { conflict: error.conflict }),
    ...(error.action && { action: error.action }),
    ...(error.retryAfter && { retryAfter: error.retryAfter }),
  });
}

export function sendInternalError(response, error, context = 'CRM request failed') {
  const name = typeof error?.name === 'string' && /^[A-Z][A-Za-z]{0,40}$/.test(error.name) ? error.name : 'Error';
  const code = typeof error?.code === 'string' && /^[A-Z][A-Z_\d]{0,48}$/.test(error.code) ? error.code : '';
  console.error(context, name, code);
  return sendJson(response, 500, { error: 'Не удалось обработать запрос.' });
}

export function verifyRequest(request, publicOrigin, ...alternateOrigins) {
  const host = (request.headers.host ?? '').toLowerCase();
  const requestOrigin = alternateOrigins.find((origin) => origin?.host === host) ?? publicOrigin;
  const loopback = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  if (requestOrigin ? host !== requestOrigin.host : !loopback) {
    throw new RequestError(403, 'Недопустимый адрес сервера.');
  }
  const origin = requestOrigin?.origin ?? `http://${host}`;
  const write = !['GET', 'HEAD'].includes(request.method);
  const api = /^\/api(?:\/|\?|$)/.test(request.url ?? '');
  if (((api || write) && request.headers.origin !== undefined && request.headers.origin !== origin) ||
    (write && ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site']))) {
    throw new RequestError(403, 'Запрос должен быть отправлен из сервиса.');
  }
  return requestOrigin;
}

export function frontendPermissionsPolicy(exolveBrowserCalls = false) {
  return `camera=(self), microphone=${exolveBrowserCalls ? '(self)' : '()'}, geolocation=()`;
}

export function sendFrontend(request, response, url, directory, production, publicOrigin, exolveBrowserCalls = false) {
  if (!['GET', 'HEAD'].includes(request.method)) throw new RequestError(405, 'Действие недоступно.');
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { throw new RequestError(400, 'Проверьте адрес.'); }
  if (pathname.includes('\\') || pathname.includes('\0') ||
    pathname.split('/').some((part) => part.startsWith('.') || privateStaticSegment.test(part))) {
    throw new RequestError(404, 'Страница не найдена.');
  }
  const staffRoot = publicOrigin?.origin === WASH_STAFF_ORIGIN && pathname === '/';
  const landingRoot = production && pathname === '/' && !staffRoot;
  const landingPage = landingRoot || pathname === '/solve-site/index.html';
  const staffPage = washStaffPageRoute.exec(pathname);
  const adminRoute = /^\/admin(?:\/|$)/.test(pathname);
  const appRoute = Boolean(staffPage) || /^\/(?:$|index\.html$|(?:admin|login|invite|reset|approval)(?:\/|$)|t\/)/.test(pathname);
  const entry = landingRoot ? 'solve-site/index.html' : 'index.html';
  const connectorInstaller = pathname === '/downloads/Solve-Cash-Connector-Setup-x64.exe';
  const connectorManifest = pathname === '/downloads/solve-cash-connector.json';
  const releasedConnector = production && (connectorInstaller || connectorManifest);
  const staticDirectory = releasedConnector ? connectorReleaseDirectory : directory;
  const relativePath = releasedConnector ? pathname.slice('/downloads/'.length) : appRoute ? entry : `.${pathname}`;
  const file = resolve(staticDirectory, relativePath);
  const jsonAsset = pathname === '/solve-release.json' || connectorManifest;
  const contentType = connectorInstaller ? 'application/octet-stream'
    : jsonAsset ? 'application/json; charset=utf-8' : types[extname(file).toLowerCase()];
  const stats = contentType && file.startsWith(`${staticDirectory}${sep}`) && statSync(file, { throwIfNoEntry: false });
  if (!stats?.isFile()) {
    if (landingRoot) {
      // The standby server can briefly serve the previous frontend during a rolling release.
      response.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' });
      return response.end();
    }
    throw new RequestError(appRoute ? 503 : 404, appRoute ? 'Страница SOLVE временно недоступна.' : 'Страница не найдена.');
  }
  const realDirectory = realpathSync(staticDirectory);
  const realFile = realpathSync(file);
  if (!realFile.startsWith(`${realDirectory}${sep}`) ||
    realFile.slice(realDirectory.length + 1).split(sep)
      .some((part) => part.startsWith('.') || privateStaticSegment.test(part))) {
    throw new RequestError(404, 'Страница не найдена.');
  }
  let html = !landingPage && (publicOrigin || adminRoute || staffPage) && contentType === types['.html'] ? readFileSync(realFile, 'utf8') : null;
  if (html && publicOrigin) {
    html = html.replace('content="/brand/solve-preview.png"', `content="${new URL('/brand/solve-preview.png', publicOrigin).href}"`);
  }
  if (html && (staffPage || staffRoot)) {
    html = html
      .replace('<link rel="manifest" href="/kuzovtech.webmanifest" />', staffPage
        ? '<link rel="manifest" href="' + washStaffManifestPath(staffPage[1]) + '" />\n    <meta name="apple-mobile-web-app-capable" content="yes" />'
        : '')
      .replace('name="apple-mobile-web-app-title" content="SOLVE"', 'name="apple-mobile-web-app-title" content="SOLVE Сотрудник"')
      .replace(/name="theme-color" content="#[\da-f]{6}"/i, 'name="theme-color" content="#211f1e"');
  }
  if (html && adminRoute) {
    html = html
      .replace('href="/kuzovtech.webmanifest" />', 'href="/solve-admin.webmanifest" />\n    <meta name="apple-mobile-web-app-capable" content="yes" />')
      .replace('name="apple-mobile-web-app-title" content="SOLVE"', 'name="apple-mobile-web-app-title" content="SOLVE Админ"')
      .replace(/name="theme-color" content="#[\da-f]{6}"/i, 'name="theme-color" content="#17171a"');
  }
  const connectSources = ["'self'"];
  const imageSources = ["'self'", 'data:', 'blob:'];
  const mediaSources = ["'self'"];
  const messengerWorkspace = /^\/t\/[a-z\d-]+\/b\/[a-f\d-]+\/?$/.test(pathname);
  const cachedWorkspaceShell = /^\/assets\/solve-shell-[a-f\d]{16}\.html$/.test(pathname);
  if (exolveBrowserCalls) connectSources.push('wss://webrtc.exolve.ru:8443');
  if (exolveBrowserCalls) mediaSources.push('blob:');
  if (messengerWorkspace || cachedWorkspaceShell) {
    imageSources.push('https://i.oneme.ru', 'https://pimg.mycdn.me', 'https://img.k.avito.ru', 'https://*.img.avito.st');
    mediaSources.push('https://*.okcdn.ru');
  }
  if (messengerWorkspace && publicOrigin?.origin === 'https://login.solveerp.ru') {
    connectSources.push('https://solveerp.ru/api/integrations/avito/oauth/browser');
  }
  response.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': html === null ? stats.size : Buffer.byteLength(html),
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store',
    ...(connectorInstaller && { 'Content-Disposition': 'attachment; filename="Solve-Cash-Connector-Setup-x64.exe"' }),
    ...(contentType === types['.html'] ? {
      'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src ${imageSources.join(' ')}; font-src 'self'; connect-src ${connectSources.join(' ')}; media-src ${mediaSources.join(' ')}; worker-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
    } : {}),
  });
  if (request.method === 'HEAD') return response.end();
  if (html !== null) return response.end(html);
  createReadStream(realFile).on('error', () => response.destroy()).pipe(response);
}
