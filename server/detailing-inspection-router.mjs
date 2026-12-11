import { requestBody, sendJson } from './http.mjs';
import { sendNotificationStream, wakeNotificationStreams } from './notification-stream.mjs';
import { ORDER_PHOTO_JSON_LIMIT } from './order-photos.mjs';
import { RequestError } from './orders.mjs';
import { rateLimitIp } from './request-limits.mjs';
import { supportsVehicleInspection } from '../shared/detailing-intake.mjs';

const route = /^\/inspection-device\/(?:(login|logout|current|stream|complete)|orders\/([\w-]{1,100})\/photos(?:\/([\w-]{1,100}))?)$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const unavailable = () => new RequestError(404, 'Кабинет осмотра недоступен для этого филиала.');

export function matchDetailingInspectionDevice(path) {
  return route.exec(path ?? '');
}

function readCookie(request, name) {
  const prefix = name + '=';
  const values = request.headers.cookie?.split(';').map((part) => part.trim()).filter((part) => part.startsWith(prefix));
  const value = values?.length === 1 ? values[0].slice(prefix.length) : '';
  return tokenPattern.test(value) ? value : null;
}

function setCookie(response, name, secure, value = '', maxAge = 0) {
  response.setHeader('Set-Cookie',
    `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}

export function createDetailingInspectionRouter({ workspaces, identity, billing, requestLimits, clientIp, secureCookies }) {
  function activeBranch(slug, branchId, write = false) {
    const company = identity.organizationBySlug(slug);
    if (company?.status !== 'active') throw unavailable();
    const branch = workspaces.branches(company.id).find(({ id, status, enterprise }) =>
      id === branchId && status === 'active' && supportsVehicleInspection(enterprise));
    const access = billing.access(company.id);
    if (!branch || !access.canRead) throw unavailable();
    if (write && !access.canWrite) throw new RequestError(403, 'Сервис открыт в режиме чтения. Проверьте подписку.');
    return branch;
  }

  return async function handle(request, response, url, slug, branchId, [, action, orderId, photoId]) {
    const method = request.method;
    const expected = action === 'current' ? ['GET', 'PATCH'] : action === 'stream' ? ['GET']
      : photoId ? ['GET', 'DELETE'] : ['POST'];
    if (!expected.includes(method)) {
      response.setHeader('Allow', expected.join(', '));
      throw new RequestError(405, 'Действие недоступно.');
    }
    const name = `${secureCookies ? '__Host-' : ''}solve-detailing-inspection-${branchId}`;
    const token = readCookie(request, name);
    if (action === 'logout') {
      setCookie(response, name, secureCookies);
      if (token) {
        const branch = activeBranch(slug, branchId);
        await workspaces.withWorkspace(branch, (workspace) => workspace.inspectionDevice.logout(token));
        wakeNotificationStreams();
      }
      return sendJson(response, 200, { ok: true });
    }
    if (action === 'login') {
      requestLimits.check('detailing_inspection_login', { ip: rateLimitIp(clientIp(request)) });
      const branch = activeBranch(slug, branchId);
      requestLimits.check('detailing_inspection_login', { account: branch.id });
      const input = await requestBody(request, 2048);
      const result = await workspaces.withWorkspace(branch, async ({ inspectionDevice }) => {
        const session = await inspectionDevice.login(input, token, () => activeBranch(slug, branchId));
        try {
          return { ...session, view: inspectionDevice.read(session.token) };
        } catch (reason) {
          inspectionDevice.logout(session.token);
          throw reason;
        }
      });
      requestLimits.clear('detailing_inspection_login', 'account', branch.id);
      setCookie(response, name, secureCookies, result.token, result.maxAge);
      if (token) wakeNotificationStreams();
      return sendJson(response, 200, result.view);
    }

    if (!token) throw new RequestError(401, 'Войдите по телефону и паролю.');
    const write = method !== 'GET';
    const withDevice = (read) => workspaces.withWorkspace(activeBranch(slug, branchId, write), ({ inspectionDevice }) => read(inspectionDevice));
    const snapshot = () => withDevice((device) => device.read(token));
    if (action === 'stream') return sendNotificationStream(response, snapshot, { event: 'inspection' });
    if (action === 'current' && !write) return sendJson(response, 200, await snapshot());
    if (photoId && !write) {
      const { searchParams } = url;
      return withDevice((device) =>
        device.sendPhoto(response, token, orderId, searchParams.get('assignmentId'), photoId, searchParams.get('preview') === '1'));
    }

    await withDevice((device) => device.requireSession(token));
    requestLimits.check('detailing_inspection_write', { account: branchId });
    if (action === 'complete') {
      const input = await requestBody(request, 2048);
      return sendJson(response, 200, await withDevice((device) => device.complete(token, input)));
    }
    const bodyLimit = orderId ? (photoId ? 2048 : ORDER_PHOTO_JSON_LIMIT) : 512 * 1024;
    const input = await requestBody(request, bodyLimit);
    const result = await withDevice((device) => action === 'current' ? device.save(token, input)
      : photoId ? device.deletePhoto(token, orderId, photoId, input) : device.addPhoto(token, orderId, input));
    return sendJson(response, method === 'POST' ? 201 : 200, result);
  };
}
