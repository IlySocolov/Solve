import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createOrderEditGrant } from './order-edit.mjs';
import { RequestError } from './orders.mjs';

const cookieName = 'carwash_service';
const lifetime = 12 * 60 * 60 * 1000;
const login = process.env.CRM_SERVICE_LOGIN ?? 'admin';
const password = process.env.CRM_SERVICE_PASSWORD ?? 'admin';
const pin = process.env.CRM_SERVICE_PIN ?? '0000';
const serviceAccount = {
  login,
  password,
  pin,
  role: 'client',
  fullName: process.env.CRM_SERVICE_NAME || 'Администратор',
  position: process.env.CRM_SERVICE_POSITION || 'Администратор автосервиса',
  employeeId: process.env.CRM_SERVICE_EMPLOYEE_ID,
};
const ownerLogin = process.env.CRM_BILLING_ADMIN_LOGIN;
const ownerPassword = process.env.CRM_BILLING_ADMIN_PASSWORD;
const ownerAccount = ownerLogin && ownerPassword && ownerLogin !== login ? {
  login: ownerLogin,
  password: ownerPassword,
  pin: process.env.CRM_BILLING_ADMIN_PIN || '',
  role: 'billing_admin',
  fullName: process.env.CRM_BILLING_ADMIN_NAME || 'Владелец',
  position: process.env.CRM_BILLING_ADMIN_POSITION || 'Владелец сервиса',
  employeeId: process.env.CRM_BILLING_ADMIN_EMPLOYEE_ID,
} : null;
const sessions = new Map();
const token = () => randomBytes(32).toString('hex');

function matches(entered, expected) {
  if (typeof entered !== 'string' || entered.length > 300) return false;
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(entered), digest(expected));
}

function sessionId(request) {
  const cookie = (request.headers.cookie ?? '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  return cookie?.slice(cookieName.length + 1);
}

function getSession(request) {
  const id = sessionId(request);
  const session = sessions.get(id);
  if (!session || session.expires > Date.now()) return session;
  sessions.delete(id);
  return undefined;
}

function publicSession(session, resolveEmployee) {
  if (!session) return { status: 'signed_out' };
  const { account } = session;
  const employee = account.employeeId && resolveEmployee?.(account.employeeId);
  const fullName = employee?.name || account.fullName;
  return {
    status: session.locked ? 'locked' : 'active',
    name: fullName,
    fullName,
    position: employee?.position || account.position,
    role: account.role,
    offlineUserId: account.login,
    canManageBilling: account.role === 'billing_admin',
    canUnlockWithPin: Boolean(account.pin),
  };
}

export function requireServiceSession(request) {
  const session = getSession(request);
  if (!session || session.locked) throw new RequestError(401, 'Войдите в сервис.');
  return session;
}

export function requireBillingAdmin(request) {
  const session = requireServiceSession(request);
  if (session.account.role !== 'billing_admin') throw new RequestError(403, 'Управление оплатой доступно владельцу сервиса.');
  return session;
}

function setCookie(response, value, age) {
  response.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${age}`);
}

export function serviceAuth(action, request, response, input, resolveEmployee) {
  const session = getSession(request);
  if (action === 'session') return publicSession(session, resolveEmployee);
  if (action === 'logout') {
    sessions.delete(sessionId(request));
    setCookie(response, '', 0);
    return publicSession();
  }
  if (action === 'login') {
    const account = ownerAccount && matches(input.login, ownerAccount.login) ? ownerAccount : serviceAccount;
    if (!matches(input.login, account.login) || !matches(input.password, account.password)) {
      throw new RequestError(401, 'Проверьте логин и пароль.');
    }
    const now = Date.now();
    for (const [id, record] of sessions) {
      if (record.expires <= now) sessions.delete(id);
    }
    sessions.delete(sessionId(request));
    const id = token();
    const next = { account, locked: false, expires: now + lifetime, failedPins: 0, edits: new Map() };
    sessions.set(id, next);
    setCookie(response, id, lifetime / 1000);
    return publicSession(next, resolveEmployee);
  }
  if (!session) throw new RequestError(401, 'Войдите в автосервис.');
  if (action === 'lock') {
    session.locked = true;
    session.edits.clear();
    return publicSession(session, resolveEmployee);
  }
  if (!session.locked) return publicSession(session, resolveEmployee);
  if (!session.account.pin) throw new RequestError(403, 'Введите логин и пароль для разблокировки.');
  if (session.failedPins >= 5) throw new RequestError(429, 'Войдите по логину и паролю для разблокировки.');
  if (!matches(input.pin, session.account.pin)) {
    session.failedPins += 1;
    throw new RequestError(403, 'Неверный короткий пароль.');
  }
  session.failedPins = 0;
  session.locked = false;
  return publicSession(session, resolveEmployee);
}

export function confirmOrderPassword(session, entered) {
  const { password } = session.account;
  if (!password || !matches(entered, password)) throw new RequestError(403, 'Проверьте пароль вашей учётной записи.');
}

export function authorizeOrderEdit(session, order, entered, scope) {
  confirmOrderPassword(session, entered);
  return createOrderEditGrant(session, order, scope);
}
