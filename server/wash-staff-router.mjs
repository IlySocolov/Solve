import { normalizeWashStaffBranchCode, washStaffPageRoute, washStaffPath } from '../shared/wash-staff-route.mjs';
import { supportsVehicleInspection } from '../shared/detailing-intake.mjs';
import { requestBody, sendJson } from './http.mjs';
import { sendNotificationStream, wakeNotificationStreams } from './notification-stream.mjs';
import { ORDER_PHOTO_JSON_LIMIT } from './order-photos.mjs';
import { RequestError } from './orders.mjs';
import { reportPagination, reportRange } from './owner-finance.mjs';
import { decodeWashPhotoOrderId, washStaffOrderPhotoRoute } from './wash-vehicle-photo.mjs';

export function matchWashStaffPhotoApi(pathname) {
  const servicePhoto = /^\/api(\/wash-staff\/([^/]+))\/orders\/([\w-]{1,100})\/photos(?:\/([\w-]{1,100}))?$/.exec(pathname);
  if (servicePhoto && washStaffPageRoute.test(servicePhoto[1])) {
    return [servicePhoto[2], 'service-photos', servicePhoto[3], servicePhoto[4]];
  }
  const match = /^\/api(\/wash-staff\/([^/]+))(\/orders\/[^/]+\/vehicle-photo)$/.exec(pathname);
  if (!match || !washStaffPageRoute.test(match[1])) return null;
  const order = washStaffOrderPhotoRoute.exec('/staff' + match[3]);
  return order ? [match[2], 'vehicle-photo', order[1]] : null;
}

const noAccess = () => new RequestError(404, 'Приложение сотрудника недоступно для этого филиала.');
const notSignedIn = () => new RequestError(401, 'Войдите по номеру телефона и паролю.');

function requestedOrder(params) {
  const orderId = params.get('order');
  if (orderId !== null && !/^[\w-]{1,100}$/.test(orderId)) {
    throw new RequestError(404, 'Заказ не найден.');
  }
  return orderId;
}

export function readWashStaffView(workspace, employeeId, params) {
  const orderId = requestedOrder(params);
  if (orderId !== null) return workspace.washStaffOrder(employeeId, orderId);
  const cursor = params.get('completedBefore');
  if (cursor !== null) {
    let before;
    try { if (cursor.length <= 128) before = JSON.parse(cursor); } catch { /* Invalid cursor. */ }
    if (!Array.isArray(before) || before.length !== 2 || typeof before[0] !== 'string' || before[0].length > 64 ||
        !Number.isSafeInteger(before[1]) || before[1] < 1) {
      throw new RequestError(400, 'Не удалось прочитать страницу завершённых заказов.');
    }
    return workspace.washStaffCompletedOrders(employeeId, before);
  }
  return workspace.washStaffSnapshot(employeeId);
}

function cookieName(branchId, secure, enterprise) {
  return (secure ? '__Host-' : '') + (enterprise === 'detailing' ? 'solve-detailing-staff-' : 'solve-wash-staff-') + branchId;
}

function readToken(request, name) {
  const prefix = name + '=';
  const value = request.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(prefix))?.slice(prefix.length);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

function staffCookie(name, secure, value = '', maxAge = 0) {
  return name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (secure ? '; Secure' : '');
}

function manifest(request, response, branchId) {
  const path = washStaffPath(branchId);
  const icons = [192, 512].flatMap(size => [
    { src: '/icons/solve-install-' + size + '.png', sizes: size + 'x' + size, type: 'image/png', purpose: 'any' },
    { src: '/icons/solve-' + size + '.png', sizes: size + 'x' + size, type: 'image/png', purpose: 'maskable' },
  ]);
  const body = JSON.stringify({
    id: path, start_url: path, scope: path,
    name: 'SOLVE · Кабинет сотрудника', short_name: 'SOLVE Сотрудник', lang: 'ru',
    display: 'standalone', theme_color: '#211f1e', background_color: '#232221', icons,
  });
  response.writeHead(200, {
    'Content-Type': 'application/manifest+json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

export function createWashStaffRouter({ workspaces, identity, billing, clientIp, requestLimits, secureCookies }) {
  function staffAccess(branchId) {
    const branch = workspaces.activeStaffBranch(branchId);
    const company = branch && identity.organizationById(branch.tenantId);
    if (company?.status !== 'active' || !billing.access(branch.tenantId).canRead) {
      throw noAccess();
    }
    return { branch, company };
  }

  function activeBranch(branchId) {
    return staffAccess(branchId).branch;
  }

  function branchView(branch) {
    const { id, name, enterprise } = branch;
    return enterprise === 'service' ? { id, name, enterprise, readOnly: !billing.access(branch.tenantId).canWrite } : { id, name };
  }

  function readSnapshot(workspace, employeeId, branch) {
    if (branch.enterprise === 'service') return workspace.serviceStaffSnapshot(employeeId);
    if (branch.enterprise === 'detailing') return workspace.detailingStaffSnapshot(employeeId);
    return workspace.washStaffSnapshot(employeeId);
  }

  return async function handle(request, response, [branchId, action, orderSegment, photoId]) {
    if (action === 'resolve') {
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        throw new RequestError(405, 'Действие недоступно.');
      }
      const input = await requestBody(request, 1024);
      const code = normalizeWashStaffBranchCode(input?.code);
      if (!code) throw new RequestError(400, 'Проверьте код филиала.');
      const match = workspaces.resolveWashStaffBranchId(code);
      if (!match) throw noAccess();
      return sendJson(response, 200, { branchId: activeBranch(match).id });
    }
    const expected = action === 'login' || action === 'logout' ? ['POST']
      : action === 'manifest.webmanifest' ? ['GET', 'HEAD']
      : action === 'workplaces' ? ['GET', 'PUT']
      : action === 'service-photos' && !photoId ? ['GET', 'POST'] : ['GET'];
    if (!expected.includes(request.method)) {
      response.setHeader('Allow', expected.join(', '));
      throw new RequestError(405, 'Действие недоступно.');
    }
    if (action === 'access' || action === 'manifest.webmanifest') {
      const { branch, company } = staffAccess(branchId);
      if (action === 'manifest.webmanifest') return manifest(request, response, branchId);
      const { enterprise } = branch;
      return sendJson(response, 200, {
        enterprise,
        ...(supportsVehicleInspection(enterprise) && { apiBase: '/api/t/' + company.slug + '/b/' + branch.id }),
      });
    }

    if (action === 'logout') {
      const branch = workspaces.activeStaffBranch(branchId);
      const name = cookieName(branchId, secureCookies, branch?.enterprise);
      const token = readToken(request, name);
      const expiredCookie = staffCookie(name, secureCookies);
      response.setHeader('Set-Cookie', branch ? expiredCookie
        : [expiredCookie, staffCookie(cookieName(branchId, secureCookies, 'detailing'), secureCookies)]);
      if (token && branch) {
        await workspaces.withWorkspace(branch, workspace => workspace.logoutWashStaffSession(token));
        wakeNotificationStreams();
      }
      return sendJson(response, 200, { ok: true });
    }

    const branch = activeBranch(branchId);
    const name = cookieName(branchId, secureCookies, branch.enterprise);
    const token = readToken(request, name);
    if (action === 'login') {
      const { phone, pin } = await requestBody(request, 2048);
      const result = await workspaces.withWorkspace(branch, async workspace => {
        const session = await workspace.loginWashStaff({ phone, pin, clientIp: clientIp(request), verifyAccess: () => activeBranch(branchId) });
        try {
          const current = activeBranch(branchId);
          if (current.tenantId !== branch.tenantId) throw noAccess();
          const snapshot = readSnapshot(workspace, session.employeeId, current);
          if (token) workspace.logoutWashStaffSession(token);
          return { session, snapshot: { ...snapshot, branch: branchView(current) } };
        } catch (error) {
          workspace.logoutWashStaffSession(session.token);
          throw error;
        }
      });
      const maxAge = Math.max(1, Math.ceil((Date.parse(result.session.expiresAt) - Date.now()) / 1000));
      response.setHeader('Set-Cookie', staffCookie(name, secureCookies, result.session.token, maxAge));
      return sendJson(response, 200, result.snapshot);
    }

    const withStaff = (read, { write = false } = {}) => {
      if (!token) throw notSignedIn();
      const current = activeBranch(branchId);
      return workspaces.withWorkspace(current, workspace => {
        const session = workspace.resolveWashStaffSession(token);
        if (!session) throw notSignedIn();
        if (action === 'workplaces' && current.enterprise === 'detailing') {
          throw new RequestError(403, 'Управление постами недоступно в кабинете исполнителя.');
        }
        if (write && !billing.access(current.tenantId).canWrite) {
          throw new RequestError(403, 'Сервис открыт в режиме чтения. Проверьте подписку.');
        }
        return read(workspace, session, current);
      });
    };
    if (action === 'workplaces') {
      if (request.method === 'GET') {
        const settings = await withStaff((workspace, _session, current) => ({
          ...workspace.readWorkplaces(), canWrite: billing.access(current.tenantId).canWrite,
        }));
        return sendJson(response, 200, settings);
      }
      await withStaff((_workspace, session, current) => {
        requestLimits.check('crm_forms', { user: `staff:${current.id}:${session.employeeId}` });
      }, { write: true });
      const input = await requestBody(request, 1024 * 1024);
      const saved = await withStaff((workspace, session) =>
        workspace.saveWorkplaces(input, `staff:${session.employeeId}`), { write: true });
      return sendJson(response, 200, { ...saved, canWrite: true });
    }
    const { searchParams } = new URL(request.url, 'http://localhost');
    if (action === 'finance') {
      if (branch.enterprise !== 'detailing') throw noAccess();
      const finance = await withStaff((workspace, session) => {
        const now = new Date();
        return workspace.detailingStaffFinance(session.employeeId, now, {
          range: reportRange(searchParams, now), pagination: reportPagination(searchParams),
        });
      });
      return sendJson(response, 200, finance);
    }
    if (action === 'schedule') {
      if (branch.enterprise !== 'detailing') throw noAccess();
      const schedule = await withStaff((workspace, session) => {
        const range = reportRange(searchParams, new Date());
        if (Date.parse(range.to) - Date.parse(range.from) >= 366 * 86_400_000) {
          throw new RequestError(400, 'Выберите период не более 366 дней.');
        }
        return workspace.detailingStaffSchedule(session.employeeId, range);
      });
      return sendJson(response, 200, schedule);
    }
    if (action === 'vehicle-photo') {
      if (branch.enterprise !== 'wash') throw noAccess();
      return withStaff((workspace, session) => workspace.sendWashStaffOrderPhoto(
        response, session.employeeId, decodeWashPhotoOrderId(orderSegment), searchParams.get('v')));
    }
    if (action === 'service-photos') {
      if (branch.enterprise === 'detailing' && request.method === 'GET' && photoId) {
        return withStaff((workspace, session) => workspace.sendDetailingStaffOrderPhoto(
          response, session.employeeId, orderSegment, photoId, searchParams.get('preview') === '1'));
      }
      if (branch.enterprise !== 'service') throw noAccess();
      if (request.method === 'GET') return withStaff((workspace, session) => workspace.sendServiceStaffPhoto(
        response, session.employeeId, orderSegment, photoId, searchParams.get('preview') === '1'));
      await withStaff((workspace, session) => workspace.serviceStaffOrder(session.employeeId, orderSegment), { write: true });
      const input = await requestBody(request, ORDER_PHOTO_JSON_LIMIT);
      const saved = await withStaff((workspace, session) => workspace.addServiceStaffPhoto(session.employeeId, orderSegment, input), { write: true });
      return sendJson(response, 201, saved);
    }

    const snapshot = () => withStaff((workspace, session, current) =>
      ({ ...readSnapshot(workspace, session.employeeId, current), branch: branchView(current) }));
    if (action === 'stream') return sendNotificationStream(response, snapshot, { event: 'workspace' });
    return sendJson(response, 200, await withStaff((workspace, session, current) => {
      if (current.enterprise === 'wash') {
        return { ...readWashStaffView(workspace, session.employeeId, searchParams), branch: branchView(current) };
      }
      if (current.enterprise === 'detailing') {
        return { ...workspace.detailingStaffSnapshot(session.employeeId), branch: branchView(current) };
      }
      const orderId = requestedOrder(searchParams);
      const view = orderId === null ? workspace.serviceStaffSnapshot(session.employeeId) : workspace.serviceStaffOrder(session.employeeId, orderId);
      return { ...view, branch: branchView(current) };
    }));
  };
}
