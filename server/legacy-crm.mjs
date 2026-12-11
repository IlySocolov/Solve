import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { renderLegacyPage } from './legacy-crm-view.mjs';
import { RequestError } from './orders.mjs';

const tenantPathPattern = '/t/([a-z0-9-]{1,48})(?:/b/([a-f0-9-]{36}))?';
const legacyPath = new RegExp(`^/lite${tenantPathPattern}(?:/(new|orders)(?:/([\\w-]{1,100})/status)?)?/?$`);
const modernPath = new RegExp(`^${tenantPathPattern}/?$`);
const noncePattern = /^[a-f0-9]{64}$/;
const readMethods = ['GET', 'HEAD'];
const formLifetime = 30 * 60_000;
const moscow = { timeZone: 'Europe/Moscow' };
const calendar = new Intl.DateTimeFormat('sv-SE', moscow);
const humanDate = new Intl.DateTimeFormat('ru-RU', { ...moscow, day: 'numeric', month: 'long', weekday: 'long' });
const clockTime = new Intl.DateTimeFormat('ru-RU', { ...moscow, hour: '2-digit', minute: '2-digit' });
const statuses = {
  scheduled: 'По записи', queued: 'В очереди', in_progress: 'В работе', waiting: 'Ожидает', ready: 'Готов',
  delivered: 'Выдан', cancelled: 'Отменён',
};
const transitions = {
  scheduled: [{ id: 'queued', label: 'Клиент приехал' }],
  queued: [{ id: 'in_progress', label: 'Начать работу' }],
  waiting: [{ id: 'in_progress', label: 'Продолжить работу' }, { id: 'ready', label: 'Отметить готовым' }],
  in_progress: [{ id: 'waiting', label: 'Приостановить' }, { id: 'ready', label: 'Отметить готовым' }],
};

function safeReturn(value) {
  return typeof value === 'string' && value.startsWith('/lite') && modernPath.test(value.slice(5)) ? value : '/lite';
}

export function legacyCrmRedirect(userAgent, url) {
  if (url.searchParams.get('modern') === '1') return null;
  const ios = /\b(?:CPU (?:iPhone )?OS|iPhone OS) (\d+)[_.]/.exec(userAgent ?? '');
  if (!ios || Number(ios[1]) >= 13) return null;
  if (/^\/login\/?$/.test(url.pathname)) return '/lite';
  return modernPath.test(url.pathname) ? `/lite${url.pathname.replace(/\/$/, '')}` : null;
}

function redirect(response, location, status = 303) {
  response.writeHead(status, { Location: location, 'Cache-Control': 'no-store' });
  response.end();
}

function sendPage(request, response, status, view) {
  const html = renderLegacyPage(view);
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'Content-Length': Buffer.byteLength(html),
  });
  response.end(request.method === 'HEAD' ? undefined : html);
}

async function readForm(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/x-www-form-urlencoded') {
    throw new RequestError(415, 'Откройте форму SOLVE и отправьте её ещё раз.');
  }
  const maxBytes = 16 * 1024;
  if (Number(request.headers['content-length']) > maxBytes) throw new RequestError(413, 'Слишком большой запрос.');
  let total = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > maxBytes) throw new RequestError(413, 'Слишком большой запрос.');
    chunks.push(chunk);
  }
  const form = Object.create(null);
  for (const [key, value] of new URLSearchParams(Buffer.concat(chunks).toString('utf8'))) {
    if (Object.hasOwn(form, key)) throw new RequestError(400, 'Проверьте поля формы.');
    form[key] = value;
  }
  return form;
}

// Invoke only the known CRM endpoints with the original session and trusted connection metadata.
async function crmRequest(platform, request, response, path, method = 'GET', body) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  const forwarded = Object.assign(Readable.from(payload ? [payload] : []), {
    method, url: path, socket: request.socket,
    headers: {
      host: request.headers.host, cookie: request.headers.cookie, 'x-real-ip': request.headers['x-real-ip'],
      ...(payload && { 'content-type': 'application/json', 'content-length': String(payload.length) }),
    },
  });
  const headers = new Map();
  let status;
  let text;
  const receiver = {
    setHeader(name, value) { headers.set(name.toLowerCase(), value); },
    appendHeader(name, value) {
      const key = name.toLowerCase();
      headers.set(key, [...(headers.has(key) ? [headers.get(key)].flat() : []), value]);
    },
    writeHead(code, fields = {}) {
      status = code;
      for (const [name, value] of Object.entries(fields)) this.setHeader(name, value);
    },
    end(value) { text = value; },
  };
  await platform(forwarded, receiver, new URL(path, 'http://localhost'));
  if (!status || !text) throw new Error('Empty CRM response');
  const result = JSON.parse(text);
  if (status >= 500) throw new RequestError(503, 'Сервис временно недоступен. Повторите позже.');
  if (status >= 400) {
    const error = new RequestError(status, typeof result.error === 'string' ? result.error : 'Проверьте данные и повторите действие.', result.code);
    if (Number.isSafeInteger(result.retryAfter)) error.retryAfter = result.retryAfter;
    throw error;
  }
  if (headers.has('set-cookie')) {
    for (const cookie of [headers.get('set-cookie')].flat()) response.appendHeader('Set-Cookie', cookie);
  }
  return result;
}

function workshopData(state, now) {
  const cats = new Map((state.vehicleCategories ?? []).filter(({ selectable }) => selectable !== false).map(({ id, name }) => [id, name]));
  const services = (state.services ?? []).filter(({ vehicleCategoryId }) => cats.has(vehicleCategoryId))
    .map(({ id, name, vehicleCategoryId }) => ({ id, name, categoryId: vehicleCategoryId, categoryName: cats.get(vehicleCategoryId) }));
  const bays = (state.bays ?? []).filter((bay) => bay.active !== false);
  const employees = (state.employees ?? []).filter((employee) => !employee.dismissed);
  const today = calendar.format(now);
  const washOrders = state.orders ?? [];
  const orders = [];
  for (const order of washOrders) {
    const stamp = Date.parse(order.scheduledAt || order.createdAt);
    if (!Number.isFinite(stamp) || calendar.format(stamp) !== today) continue;
    orders.push({
      id: order.id, number: order.number, plate: order.plate, vehicle: order.vehicle, stamp, timeLabel: clockTime.format(stamp),
      bayName: bays.find(({ id }) => id === order.bayId)?.name, bayId: order.bayId, employeeId: order.employeeId,
      expectedUpdatedAt: order.updatedAt, statusLabel: statuses[order.status] ?? '—', statusOptions: transitions[order.status] ?? [],
      showStartFields: order.status === 'queued' || order.status === 'waiting',
    });
  }
  orders.sort((a, b) => a.stamp - b.stamp);
  return { orders, washOrders, employees, bays, services, dateLabel: humanDate.format(now) };
}

function newOrder(form, services, bays, employees) {
  const selected = services.find(({ categoryId, id }) => `${categoryId}:${id}` === form.serviceChoice);
  if (!selected) throw new RequestError(400, 'Выберите автомобиль и услугу из прайса филиала.');
  const bayId = form.bayId || null;
  const employeeId = form.employeeId || null;
  if (bayId && !bays.some(({ id }) => id === bayId)) throw new RequestError(400, 'Выберите действующий бокс.');
  if (employeeId && !employees.some(({ id }) => id === employeeId)) throw new RequestError(400, 'Выберите сотрудника филиала.');
  const scheduled = Boolean(form.scheduledDate || form.scheduledTime);
  if (scheduled && (!/^\d{4}-\d{2}-\d{2}$/.test(form.scheduledDate) || !/^\d{2}:\d{2}$/.test(form.scheduledTime) || !bayId)) {
    throw new RequestError(400, 'Для записи укажите дату, время и бокс.');
  }
  return {
    enterprise: 'wash', status: scheduled ? 'scheduled' : 'queued', plate: form.plate, vehicle: form.vehicle,
    clientName: form.clientName, phone: form.phone, notes: form.notes, vehicleCategoryId: selected.categoryId,
    items: [{ serviceId: selected.id, quantity: 1 }], bayId, employeeId,
    ...(scheduled && { scheduledAt: `${form.scheduledDate}T${form.scheduledTime}:00+03:00` }),
  };
}

export function createLegacyCrm({ platform, identity, secureCookies, clock = Date.now }) {
  const secret = randomBytes(32);
  const csrfName = secureCookies ? '__Host-solve_lite_csrf' : 'solve_lite_csrf';
  const submitted = new Map();
  const digest = (...parts) => createHmac('sha256', secret).update(JSON.stringify(parts)).digest('hex');
  const same = (value, expected) => noncePattern.test(value ?? '') && timingSafeEqual(Buffer.from(value), Buffer.from(expected));

  function security(request, response) {
    const cookies = request.headers.cookie?.split(';').map((cookie) => cookie.trim()) ?? [];
    const values = cookies.filter((cookie) => cookie.startsWith(`${csrfName}=`));
    let nonce = values.length === 1 ? values[0].slice(csrfName.length + 1) : '';
    const validCookie = noncePattern.test(nonce);
    if (!validCookie) nonce = randomBytes(32).toString('hex');
    if (!validCookie || readMethods.includes(request.method)) {
      response.appendHeader('Set-Cookie', `${csrfName}=${nonce}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${secureCookies ? '; Secure' : ''}`);
    }
    const fingerprint = identity.session(request, 'tenant', { includeFingerprint: true })?.sessionFingerprint ?? '';
    return { validCookie, token: digest('csrf', nonce, fingerprint), nonce, fingerprint };
  }

  function issueSubmission({ nonce, fingerprint }, path) {
    const expires = clock() + formLifetime;
    const id = randomBytes(16).toString('hex');
    return `${expires}.${id}.${digest('order', nonce, fingerprint, path, expires, id)}`;
  }

  async function submitOrder(form, context, path, save) {
    const [millis, id, proof] = form.submission?.split('.') ?? [];
    const expires = Number(millis);
    const now = clock();
    if (!/^[a-f0-9]{32}$/.test(id ?? '') || !Number.isSafeInteger(expires) || expires <= now || expires > now + formLifetime ||
        !same(proof, digest('order', context.nonce, context.fingerprint, path, expires, id))) {
      throw new RequestError(409, 'Форма устарела. Проверьте поля и отправьте её ещё раз.');
    }
    for (const [key, entry] of submitted) if (entry.expires <= now) submitted.delete(key);
    const previous = submitted.get(id);
    if (previous?.complete) return;
    if (previous) throw new RequestError(409, 'Заказ уже отправляется. Откройте записи и проверьте результат.');
    if (submitted.size >= 10000) throw new RequestError(503, 'Сервис занят. Повторите отправку позже.');
    const entry = { expires, complete: false };
    submitted.set(id, entry);
    try {
      await save();
      entry.complete = true;
    } catch (error) {
      if (error instanceof RequestError && error.status < 500) submitted.delete(id);
      throw error;
    }
  }

  return async function handle(request, response, url) {
    const path = url.pathname.replace(/\/$/, '');
    const read = readMethods.includes(request.method);
    const match = legacyPath.exec(path);
    const ctx = security(request, response);
    let page = { mode: 'error', csrf: ctx.token, signedIn: Boolean(ctx.fingerprint) };
    const show = (status = 200) => sendPage(request, response, status, page);
    const api = (address, method, body) => crmRequest(platform, request, response, address, method, body);
    try {
      if (!read && request.method !== 'POST') throw new RequestError(405, 'Действие недоступно.');
      if (!match && !['/lite', '/lite/login', '/lite/logout'].includes(path)) throw new RequestError(404, 'Страница не найдена.');
      if (path === '/lite/login') page = { ...page, mode: 'login', returnTo: safeReturn(url.searchParams.get('returnTo')) };
      let form;
      if (!read) {
        form = await readForm(request);
        if (!ctx.validCookie || !same(form.csrf, ctx.token)) throw new RequestError(403, 'Форма устарела. Откройте страницу ещё раз.');
      }
      if (path === '/lite/login' && !read) {
        page = { ...page, email: form.email?.slice(0, 254), returnTo: safeReturn(form.returnTo) };
        await api('/api/tenant/login', 'POST', { email: form.email, password: form.password });
        return redirect(response, page.returnTo);
      }
      if (path === '/lite/logout' && !read) {
        await api('/api/tenant/logout', 'POST', {});
        return redirect(response, '/lite/login');
      }
      if (!match && (!read || path === '/lite/logout')) throw new RequestError(405, 'Действие недоступно.');

      const [, slug, branchId, action, orderId] = match ?? [];
      const portal = await api(`/api/tenant/session${slug ? `?slug=${slug}` : ''}`);
      if (portal.status === 'signed_out') {
        if (!read) throw new RequestError(401, 'Войдите в сервис повторно.');
        if (match) return redirect(response, `/lite/login?returnTo=${encodeURIComponent(safeReturn(path))}`, 302);
        page = { ...page, mode: 'login' };
        return show();
      }
      if (path === '/lite' || path === '/lite/login' || portal.status !== 'active') {
        if (!read) throw new RequestError(403, 'Доступ к филиалу закрыт.');
        if (portal.status === 'redirect') {
          const canonical = portal.tenant?.slug;
          if (typeof canonical === 'string' && /^[a-z0-9-]{1,48}$/.test(canonical)) {
            const canonicalPath = `/lite/t/${canonical}`;
            if (branchId) {
              const target = await api(`/api/tenant/session?slug=${canonical}`);
              if (target.branches?.some(({ id, status, enterprise }) => id === branchId && status === 'active' && enterprise === 'wash')) {
                return redirect(response, `${canonicalPath}/b/${branchId}`, 302);
              }
            }
            return redirect(response, canonicalPath, 302);
          }
        }
        page = { ...page, mode: 'companies', companies: portal.choices ?? [] };
        return show();
      }
      const company = portal.tenant;
      if (company.status !== 'active' || !portal.access?.canRead) throw new RequestError(403, 'Доступ к рабочему пространству ограничен.');
      const branches = (portal.branches ?? []).filter(({ status, enterprise }) => status === 'active' && enterprise === 'wash');
      if (!branchId) {
        if (!read) throw new RequestError(405, 'Действие недоступно.');
        if (branches.length === 1) return redirect(response, `/lite/t/${slug}/b/${branches[0].id}`, 302);
        page = { ...page, mode: 'branches', company, branches };
        return show();
      }
      const branch = branches.find(({ id }) => id === branchId);
      if (!branch) throw new RequestError(404, 'Филиал не найден.');
      if ((read && action && action !== 'new') || (!read && action !== 'orders')) throw new RequestError(405, 'Действие недоступно.');
      const base = `/lite/t/${slug}/b/${branchId}`;
      const endpoint = `/api/t/${slug}/b/${branchId}`;
      const state = await api(`${endpoint}/state?enterprise=wash`);
      const data = workshopData(state, clock());
      const canWrite = Boolean(portal.access.canWrite);
      page = { ...page, ...data, mode: 'workspace', company, branch, canWrite };

      if (action === 'new' || (action === 'orders' && !orderId)) {
        if (!canWrite) throw new RequestError(403, 'Сервис открыт в режиме чтения. Проверьте подписку.');
        page = { ...page, mode: 'new', submission: issueSubmission(ctx, base), form: form ?? {} };
        if (read) return show();
        const order = newOrder(form, data.services, data.bays, data.employees);
        await submitOrder(form, ctx, base, () => api(`${endpoint}/orders`, 'POST', order));
        return redirect(response, `${base}?saved=order`);
      }
      if (!read) {
        if (!canWrite) throw new RequestError(403, 'Сервис открыт в режиме чтения. Проверьте подписку.');
        const order = data.washOrders.find(({ id }) => id === orderId);
        if (!order) throw new RequestError(404, 'Заказ не найден.');
        if (!form.expectedUpdatedAt || order.updatedAt !== form.expectedUpdatedAt) {
          throw new RequestError(409, 'Заказ уже изменился. Проверьте текущий статус.');
        }
        if (!transitions[order.status]?.some(({ id }) => id === form.status)) throw new RequestError(400, 'Выберите доступный статус.');
        const starting = form.status === 'in_progress';
        await api(`${endpoint}/orders/${orderId}`, 'PATCH', {
          enterprise: 'wash', expectedUpdatedAt: form.expectedUpdatedAt, status: form.status,
          ...(starting && form.bayId && { bayId: form.bayId }), ...(starting && form.employeeId && { employeeId: form.employeeId }),
        });
        return redirect(response, `${base}?saved=status`);
      }
      if (url.searchParams.get('saved') === 'order') page.success = 'Заказ создан.';
      if (url.searchParams.get('saved') === 'status') page.success = 'Статус обновлён.';
      return show();
    } catch (error) {
      if (!(error instanceof RequestError)) console.error('Legacy CRM request failed', error?.name ?? 'Error');
      const status = error instanceof RequestError ? error.status : 500;
      page.error = error instanceof RequestError ? error.message : 'Не удалось обработать запрос. Откройте записи и проверьте результат.';
      if (Number.isSafeInteger(error.retryAfter)) response.setHeader('Retry-After', String(error.retryAfter));
      return show(status);
    }
  };
}
