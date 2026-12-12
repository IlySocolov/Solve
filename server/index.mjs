import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createAdminPush } from './admin-push.mjs';
import { createAvitoIntegration } from './avito-integration.mjs';
import { readLegacyBranchPluginProviders } from './branch-plugin-providers.mjs';
import { createBranchPlugins } from './branch-plugins.mjs';
import { createCallbacks } from './callbacks.mjs';
import { createWorkspace } from './crm-workspace.mjs';
import { isDetailingDemoBranch } from './detailing-demo.mjs';
import { createExolveLive, exolveWebhookPath } from './exolve-live.mjs';
import { frontendPermissionsPolicy, requestBody, sendFrontend, sendInternalError, sendJson, sendRequestError, verifyRequest } from './http.mjs';
import { createLegacyCrm, legacyCrmRedirect } from './legacy-crm.mjs';
import { createMaxBranchRegistry } from './max-branch-registry.mjs';
import { closeNotificationStreams, sendNotificationStream, wakeNotificationStreams } from './notification-stream.mjs';
import { createDetailingInspectionRouter, matchDetailingInspectionDevice } from './detailing-inspection-router.mjs';
import { supportsVehicleInspection } from '../shared/detailing-intake.mjs';
import { RequestError } from './orders.mjs';
import { createAnnouncements } from './platform-announcements.mjs';
import { createBilling } from './platform-billing.mjs';
import { configureMail } from './platform-files.mjs';
import { createIdentity } from './platform-identity.mjs';
import { createPlatformRouter } from './platform-router.mjs';
import { createRequestLimiter, isFormSubmission, rateLimitIp } from './request-limits.mjs';
import { createSberConnection, loadSberKey } from './sber-connection.mjs';
import { lastClosedMotivationMonth } from './service-motivation-months.mjs';
import { createSms4bProvider } from './sms4b-provider.mjs';
import { staffSmsLinkRoute } from './staff-sms-message.mjs';
import { createSupport, sendSupportAttachment, supportBodyLimit } from './platform-support.mjs';
import { createBackups, createWorkspaces } from './workspaces.mjs';
import { createWashStaffRouter, matchWashStaffPhotoApi } from './wash-staff-router.mjs';
import { createWashStaffSms } from './wash-staff-sms-readiness.mjs';
import { createWebsiteLeads, websiteLeadFormRoute, websiteLeadWebhookRoute, websiteLeadSuccessHtml, websiteLeadErrorHtml } from './website-leads.mjs';
import { WASH_STAFF_ORIGIN, WASH_STAFF_RESOLVE_PATH, washStaffApiRoute, washStaffPageRoute, washStaffPath } from '../shared/wash-staff-route.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const envFile = resolve(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const port = Number(process.env.PORT ?? 3185);
const deploySlot = process.env.CRM_DEPLOY_SLOT;
const production = process.env.CRM_MODE === 'saas';
const platformTotpEnabled = process.env.CRM_PLATFORM_TOTP_ENABLED !== '0';
const publicOrigin = process.env.CRM_PUBLIC_ORIGIN ? new URL(process.env.CRM_PUBLIC_ORIGIN) : null;
if (production && (!publicOrigin || publicOrigin.protocol !== 'https:' || publicOrigin.href !== publicOrigin.origin + '/')) {
  throw new Error('Set CRM_PUBLIC_ORIGIN to the public HTTPS origin without a path');
}
const loginOrigin = production && process.env.CRM_LOGIN_ORIGIN ? new URL(process.env.CRM_LOGIN_ORIGIN) : null;
if (loginOrigin && (loginOrigin.protocol !== 'https:' || loginOrigin.href !== loginOrigin.origin + '/' || loginOrigin.host === publicOrigin.host)) {
  throw new Error('Set CRM_LOGIN_ORIGIN to a separate HTTPS origin without a path');
}
const adminOrigin = production && process.env.CRM_ADMIN_ORIGIN ? new URL(process.env.CRM_ADMIN_ORIGIN) : null;
if (adminOrigin && (adminOrigin.protocol !== 'https:' || adminOrigin.href !== adminOrigin.origin + '/' ||
    [publicOrigin.host, loginOrigin?.host].includes(adminOrigin.host))) {
  throw new Error('Set CRM_ADMIN_ORIGIN to a separate HTTPS origin without a path');
}
const crmOrigin = loginOrigin ?? publicOrigin;
const staffOrigin = production ? new URL(WASH_STAFF_ORIGIN) : null;
const staffInspectionRoute = /^\/api\/t\/([a-z\d-]{1,80})\/b\/([a-f\d-]{36})(\/inspection-device\/.*)$/;
const staffStatic = /^\/(?:assets\/|brand\/|icons\/|fonts\/|kuzovtech-sw\.js$|solve-release\.json$|(?:kuzovtech|solve-workspace)\.webmanifest$|(?:car-wash-logo|kuzovtech-logo)\.(?:png|webp)$)/;
const adminApi = /^\/api\/(?:platform\/|tenant\/(?:password\/(?:start|finish)|invitations\/(?:accept|details))$)/;
const dataDirectory = resolve(process.env.CRM_DATA_DIR ?? join(root, 'data', 'saas'));
const platformPath = process.env.CRM_PLATFORM_DB_PATH ?? join(dataDirectory, 'platform.sqlite');
const backupDirectory = process.env.CRM_BACKUP_DIR ? resolve(process.env.CRM_BACKUP_DIR) : null;
if (platformPath !== ':memory:') mkdirSync(dirname(platformPath), { recursive: true, mode: 0o700 });
const db = new DatabaseSync(platformPath);
db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
const requestLimits = createRequestLimiter(db);

function clientIp(request) {
  const forwarded = request.headers['x-real-ip'];
  return production && typeof forwarded === 'string' && isIP(forwarded)
    ? forwarded
    : request.socket.remoteAddress;
}

const identity = createIdentity(db, {
  secureCookies: production || publicOrigin?.protocol === 'https:',
  requireTotp: production || process.env.CRM_PLATFORM_REQUIRE_TOTP === '1',
  totpEnabled: platformTotpEnabled,
  clientIp,
  requestLimits,
});
if (production && !identity.users().some(({ platformRole }) => platformRole === 'owner')) {
  throw new Error('Set CRM_PLATFORM_ADMIN_EMAIL and CRM_PLATFORM_ADMIN_PASSWORD to create a platform owner');
}
const legacyAuth = production ? null : await import('./session.mjs');
const deliver = configureMail(process.env);
const deliverTenantInvitation = configureMail(process.env, 'CRM_TENANT_INVITE_SMTP_') ?? deliver;
const callbacks = createCallbacks(db, { recipient: process.env.CRM_CALLBACK_EMAIL, deliver, hostname: publicOrigin?.hostname });
const billing = createBilling(db, { identity, deliver: deliver ?? undefined, origin: publicOrigin?.origin });
const websiteLeads = createWebsiteLeads(db, { onChange: wakeNotificationStreams });
const maxRegistry = production ? createMaxBranchRegistry(db) : null;
const platformKey = process.env.CRM_PLATFORM_TOTP_KEY;
const staffPinKey = platformKey && createHmac('sha256', platformKey)
  .update('solve-service-staff-pin-v1').digest();
const workspaces = createWorkspaces(db, dataDirectory, identity, {
  ...(staffPinKey && { serviceStaffPinKey: (branch) => createHmac('sha256', staffPinKey)
    .update(branch.tenantId).update(':').update(branch.id).digest() }),
  maxRuntime: maxRegistry && ((branch) => ({
    ...maxRegistry.forBranch(branch.tenantId, branch.id),
    mayOperate: () => !draining && Boolean(backgroundLeaderFile && deploySlot) &&
      ownsBackgroundJobs() && billing.access(branch.tenantId).canRead,
    maySync: () => canStartBranchOperation(branch.tenantId, branch.id, 'messenger'),
    onConnectionFailure: (failure) => console.warn('MAX connection interrupted', JSON.stringify({ branchId: branch.id, ...failure })),
  })),
});
const branchPlugins = createBranchPlugins(db, { identity });
branchPlugins.migrateLegacy(workspaces.all(), (branch) => {
  const tenant = identity.organizationById(branch.tenantId);
  return readLegacyBranchPluginProviders(workspaces.pathFor(branch), {
    migrateExisting: true, demoDetailing: Boolean(!production && tenant && isDetailingDemoBranch(tenant, branch)),
  });
});

function authorizeBranchOperation({ tenantId, branchId }, key) {
  const tenant = identity.organizationById(tenantId);
  const branch = workspaces.branches(tenantId).find(({ id }) => id === branchId);
  if (tenant?.status !== 'active' || branch?.status !== 'active' || !billing.access(tenantId).canWrite) {
    throw new RequestError(403, 'Филиал не принимает новые обращения.');
  }
  const providers = key === 'website_leads' && websiteLeads.isConfigured({ tenantId, branchId })
    ? { website_leads: { status: 'ready', mode: 'live' } }
    : readLegacyBranchPluginProviders(workspaces.pathFor(branch), { demoDetailing: !production && isDetailingDemoBranch(tenant, branch) });
  branchPlugins.requireNewOperation({ tenantId, branchId }, key, providers);
  return branch;
}

function canStartBranchOperation(tenantId, branchId, key) {
  try {
    authorizeBranchOperation({ tenantId, branchId }, key);
    return true;
  } catch (error) {
    if (error instanceof RequestError) return false;
    throw error;
  }
}

function websiteLeadAccess(scope) {
  authorizeBranchOperation(scope, 'website_leads');
}
const washStaff = createWashStaffRouter({
  workspaces, identity, billing, clientIp, requestLimits, secureCookies: production || publicOrigin?.protocol === 'https:',
});
const backups = createBackups({ db, workspaces, directory: backupDirectory, identity });
const adminPush = createAdminPush(db, {
  subject: publicOrigin?.origin,
  publicKey: process.env.CRM_PUSH_VAPID_PUBLIC_KEY,
  privateKey: process.env.CRM_PUSH_VAPID_PRIVATE_KEY,
});
const support = createSupport(db, { identity, workspaces, billing, onTenantMessage: adminPush.notify });
const announcements = createAnnouncements(db, { identity, support });
const auditTail = db.prepare('SELECT max(id) AS id FROM platform_audit');
const totalChanges = db.prepare('SELECT total_changes() AS count');
const updatesEpoch = randomUUID();
let updatesVersion = 0;
let previousAudit = auditTail.get().id;
let previousSupport = support.platformRevision();
let previousBackup = backups.isRunning();

function publishPlatformUpdates(changed = false) {
  const currentAudit = auditTail.get().id;
  const currentSupport = support.platformRevision();
  const currentBackup = backups.isRunning();
  if (!changed && currentAudit === previousAudit && currentSupport === previousSupport && currentBackup === previousBackup) return;
  previousAudit = currentAudit;
  previousSupport = currentSupport;
  previousBackup = currentBackup;
  updatesVersion++;
  wakeNotificationStreams();
}

async function runBackup(actorId) {
  const pending = backups.run(actorId);
  publishPlatformUpdates();
  try {
    return await pending;
  } finally {
    publishPlatformUpdates();
  }
}

const sberKeyFile = process.env.CRM_SBER_KEY_FILE;
const sber = adminOrigin && sberKeyFile ? createSberConnection(db, {
  key: loadSberKey(sberKeyFile), caFile: process.env.CRM_SBER_CA_FILE, adminOrigin, billing, identity,
}) : null;
const avito = createAvitoIntegration({
  db, identity, workspaces, billing, publicOrigin: publicOrigin?.origin, crmOrigin: crmOrigin?.origin,
  clientId: process.env.CRM_AVITO_CLIENT_ID, clientSecret: process.env.CRM_AVITO_CLIENT_SECRET,
  encryptionKey: process.env.CRM_AVITO_ENCRYPTION_KEY,
  hasPluginGrant: (scope) => branchPlugins.list(scope).plugins.some(({ key, available }) => key === 'messenger' && available),
  rateLimit: (action, request, keys) => requestLimits.check(action, keys ?? { ip: rateLimitIp(clientIp(request)) }),
});
const exolveCallbackOrigin = process.env.CRM_EXOLVE_CALLBACK_ORIGIN;
const exolveLive = createExolveLive(db, { callbackOrigin: exolveCallbackOrigin });
const sms4b = createSms4bProvider({
  token: process.env.CRM_WASH_STAFF_SMS4B_TOKEN,
  sender: process.env.CRM_WASH_STAFF_SMS4B_SENDER,
});
const washStaffSms = createWashStaffSms({
  provider: sms4b,
  branchIds: (process.env.CRM_WASH_STAFF_SMS4B_BRANCH_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean),
});
const automaticWashPayrollOnly = new Set((process.env.CRM_WASH_AUTOMATIC_PAYROLL_ONLY_BRANCH_IDS ?? '')
  .split(',').map(id => id.trim()).filter(Boolean));
const platform = createPlatformRouter({
  deliverTenantInvitation,
  identity, billing, workspaces, backups, support, adminPush, announcements, callbacks, deliver, origin: publicOrigin?.origin, production,
  adminOrigin: adminOrigin?.origin, crmOrigin: adminOrigin ? crmOrigin.origin : publicOrigin?.origin, sber,
  runBackup, platformRevision: () => `${updatesEpoch}:${updatesVersion}`,
  onCallbacksChanged: () => publishPlatformUpdates(true),
  requestLimits, avito, exolveLive, branchPlugins, websiteLeads, washStaffSms, automaticWashPayrollOnly,
  clientIp, secureCookies: production || publicOrigin?.protocol === 'https:',
});
const staffInspection = createDetailingInspectionRouter({ workspaces, identity, billing, requestLimits, clientIp, secureCookies: true });
const legacyCrm = createLegacyCrm({ platform, identity, secureCookies: production || publicOrigin?.protocol === 'https:' });
const localAuth = legacyAuth && {
  ...legacyAuth,
  confirmOrderPassword(session, password, request) {
    const account = 'local:' + session.account.login;
    requestLimits.check('password_confirm', { ip: rateLimitIp(clientIp(request)), account });
    legacyAuth.confirmOrderPassword(session, password);
    requestLimits.clear('password_confirm', 'account', account);
  },
  serviceAuth(action, request, response, input, resolveEmployee) {
    if (action !== 'login') return legacyAuth.serviceAuth(action, request, response, input, resolveEmployee);
    requestLimits.check('local_login', { ip: rateLimitIp(clientIp(request)) });
    const login = typeof input.login === 'string' ? input.login.trim().toLowerCase().slice(0, 254) : '';
    if (login) requestLimits.check('local_login', { account: login });
    const result = legacyAuth.serviceAuth(action, request, response, input, resolveEmployee);
    if (login) requestLimits.clear('local_login', 'account', login);
    return result;
  },
  notificationExtras: (session) => ({
    announcements: announcements.forUser({ userId: session.account.login, includeSupport: false }),
  }),
};
const frontend = resolve(process.env.CRM_FRONTEND_DIR || join(root, 'dist'));
let legacy;
const legacyPath = process.env.CRM_DB_PATH ?? join(root, 'data', 'carwash.sqlite');
function legacyRoutes() {
  legacy ??= createWorkspace(legacyPath, { demo: true });
  return legacy;
}

async function customerApproval(request, response, action) {
  requestLimits.check(action === 'respond' ? 'approval_respond' : 'approval_read', { ip: rateLimitIp(clientIp(request)) });
  const input = await requestBody(request, 4096);
  let result;
  if (input.branchPath === '' && !production) {
    result = legacyRoutes().publicApproval(action, input);
  } else {
    const scope = typeof input.branchPath === 'string' && /^\/t\/([a-z\d-]{1,80})\/b\/([a-f\d-]{36})$/.exec(input.branchPath);
    const company = scope && identity.organizationByReservedSlug(scope[1]);
    const branch = company?.status === 'active' && workspaces.branches(company.id).find(({ id, status }) => id === scope[2] && status === 'active');
    const access = branch && billing.access(company.id);
    if (!access?.canRead) throw new RequestError(404, 'Ссылка недействительна или истекла.');
    result = await workspaces.withWorkspace(branch, (workspace) => workspace.publicApproval(action, input, { canRespond: access.canWrite }));
  }
  if (action !== 'photo') return sendJson(response, 200, result);
  response.writeHead(200, {
    'Content-Type': result.mime, 'Content-Length': result.content.length, 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  });
  return response.end(result.content);
}

async function loadExolveProfile({ tenantId, branchId }) {
  if (!branchId) return production ? null : legacyRoutes().exolveLiveProfile();
  if (!billing.access(tenantId).canRead) return null;
  const profile = await workspaces.exolveLiveProfile(tenantId, branchId);
  return profile && { ...profile, acceptNewCalls: canStartBranchOperation(tenantId, branchId, 'telephony') };
}

async function websiteLeadFormParams(request, limit = 8192) {
  if (Number(request.headers['content-length']) > limit) throw new RequestError(413, 'Слишком большой запрос.');
  let length = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) throw new RequestError(413, 'Слишком большой запрос.');
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

function sendWebsiteLeadPage(response, html, head = false, status = 200) {
  response.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
  });
  response.end(head ? undefined : html);
}

function canUseExolveBrowser(request, pathname) {
  const branchPage = /^\/t\/([a-z\d-]+)\/b\/([a-f\d-]+)\/?$/.exec(pathname);
  if (!branchPage) return false;
  const [, slug, branchId] = branchPage;
  const access = identity.resolve(request, slug);
  if (access.status !== 'active' || access.tenant.slug !== slug || access.tenant.status !== 'active' ||
    !['owner', 'manager', 'administrator', 'receptionist'].includes(access.role) || !billing.access(access.tenant.id).canRead) return false;
  try {
    workspaces.forUser(access.tenant.id, branchId, access);
    return true;
  } catch (error) {
    if (error instanceof RequestError) return false;
    throw error;
  }
}

const server = createServer(async (request, response) => {
  try {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'same-origin');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (production) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (!request.url?.startsWith('/') || request.url.startsWith('//')) throw new RequestError(400, 'Проверьте адрес.');
    const url = new URL(request.url, 'http://localhost');
    const pathname = url.pathname;
    if (staffOrigin && request.headers.host?.toLowerCase() === staffOrigin.host) {
      verifyRequest(request, staffOrigin);
      if (pathname === WASH_STAFF_RESOLVE_PATH) {
        requestLimits.check('wash_staff_branch', { ip: rateLimitIp(clientIp(request)) });
        return await washStaff(request, response, [null, 'resolve']);
      }
      const staffApi = washStaffApiRoute.exec(pathname)?.slice(1) ?? matchWashStaffPhotoApi(pathname);
      if (staffApi) return await washStaff(request, response, staffApi);
      const inspectionPath = staffInspectionRoute.exec(pathname);
      const inspection = inspectionPath && matchDetailingInspectionDevice(inspectionPath[3]);
      if (inspection) return await staffInspection(request, response, url, inspectionPath[1], inspectionPath[2], inspection);
      const staffPage = washStaffPageRoute.exec(pathname);
      if (staffPage && supportsVehicleInspection(workspaces.activeStaffBranch(staffPage[1])?.enterprise)) {
        response.setHeader('Permissions-Policy', frontendPermissionsPolicy());
      }
      if (pathname === '/' || staffPage || staffStatic.test(pathname)) {
        return sendFrontend(request, response, url, frontend, production, staffOrigin);
      }
      throw new RequestError(404, 'Запрос не найден.');
    }
    // The host-only OAuth cookie needs one narrowly scoped, credentialed request from the CRM origin.
    if (avito.handlesBrowserPath(pathname)) return await avito.publicRequest(request, response, url);
    const requestOrigin = verifyRequest(request, publicOrigin, loginOrigin, adminOrigin);
    const staffSmsLink = staffSmsLinkRoute.exec(pathname);
    if (staffSmsLink) {
      if (requestOrigin !== publicOrigin) throw new RequestError(404, 'Запрос не найден.');
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.setHeader('Allow', 'GET, HEAD');
        throw new RequestError(405, 'Действие недоступно.');
      }
      const branch = workspaces.staffBranchFromSmsAlias(staffSmsLink[1]);
      if (!branch) throw new RequestError(404, 'Филиал недоступен.');
      const destination = new URL(washStaffPath(branch.id), WASH_STAFF_ORIGIN).href;
      response.writeHead(302, { Location: destination, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      return response.end();
    }
    if (avito.handlesPublicPath(pathname)) return await avito.publicRequest(request, response, url, requestOrigin?.origin);
    const websiteWebhook = websiteLeadWebhookRoute.exec(pathname);
    if (websiteWebhook && !(adminOrigin && requestOrigin === adminOrigin)) {
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        throw new RequestError(405, 'Действие недоступно.');
      }
      const [, id] = websiteWebhook;
      requestLimits.check('website_lead_webhook', { ip: rateLimitIp(clientIp(request)), connection: id });
      const isForm = request.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/x-www-form-urlencoded';
      const formParams = isForm ? await websiteLeadFormParams(request, 32 * 1024) : null;
      const body = formParams ? Object.fromEntries(formParams) : await requestBody(request, 32 * 1024);
      const { 'X-Solve-Webhook-Key': formKey, 'x-solve-webhook-key': lowerFormKey, ...input } = body;
      const key = request.headers['x-solve-webhook-key'] ?? /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1]
        ?? formKey ?? lowerFormKey;
      return sendJson(response, 200, websiteLeads.receiveWebhook({ id, key, input, formParams, getAccess: websiteLeadAccess }));
    }
    const formMatch = websiteLeadFormRoute.exec(pathname);
    if (formMatch && !(adminOrigin && requestOrigin === adminOrigin)) {
      const [, formKey] = formMatch;
      if (request.method === 'GET' || request.method === 'HEAD') {
        requestLimits.check('website_lead_form', { ip: rateLimitIp(clientIp(request)) });
        const head = request.method === 'HEAD';
        try {
          return sendWebsiteLeadPage(response, websiteLeads.formHtml(formKey, websiteLeadAccess), head);
        } catch (error) {
          if (!(error instanceof RequestError)) throw error;
          return sendWebsiteLeadPage(response, websiteLeadErrorHtml('Форма сейчас недоступна.'), head, error.status);
        }
      }
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'GET, HEAD, POST');
        throw new RequestError(405, 'Действие недоступно.');
      }
      requestLimits.check('website_lead_submit', { ip: rateLimitIp(clientIp(request)), connection: formKey });
      const htmlForm = request.headers['content-type']?.split(';')[0].trim() === 'application/x-www-form-urlencoded';
      const input = htmlForm ? Object.fromEntries(await websiteLeadFormParams(request)) : await requestBody(request, 4096);
      try {
        const result = websiteLeads.submit({ formKey, input, getAccess: websiteLeadAccess });
        return htmlForm ? sendWebsiteLeadPage(response, websiteLeadSuccessHtml()) : sendJson(response, 200, result);
      } catch (error) {
        if (!htmlForm || !(error instanceof RequestError)) throw error;
        const paused = [403, 404, 409].includes(error.status);
        const message = paused ? 'Форма сейчас недоступна.' : error.message;
        return sendWebsiteLeadPage(response, websiteLeadErrorHtml(message, paused ? undefined : pathname), false, error.status);
      }
    }
    const exolveWebhook = exolveWebhookPath.exec(pathname);
    if (exolveWebhook) {
      if (!exolveLive || (production && requestOrigin?.origin !== publicOrigin?.origin)) {
        throw new RequestError(404, 'Запрос не найден.');
      }
      requestLimits.check('exolve_events', { ip: rateLimitIp(clientIp(request)), global: 'all' });
      return await exolveLive.receive(request, response, exolveWebhook[1], loadExolveProfile);
    }
    const adminOnly = Boolean(adminOrigin && requestOrigin === adminOrigin);
    if ((!production && pathname === '/') || /^\/t\/[a-z\d-]+\/b\/[a-f\d-]+\/?$/.test(pathname)) {
      response.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    }
    if (request.method === 'GET' && pathname === '/api/health') {
      if (deploySlot && deploySlot === String(port)) response.setHeader('X-Solve-Deploy-Slot', deploySlot);
      return sendJson(response, 200, { ok: true });
    }
    if (request.method === 'GET' && pathname === '/api/mode') {
      return sendJson(response, 200, { saas: production, platformTotpEnabled,
        ...(adminOrigin && { invitationRealm: adminOnly ? 'platform' : 'tenant' }),
      });
    }
    if (adminOrigin && !adminOnly && /^\/(?:admin|api\/platform)(?:\/|$)/.test(pathname)) {
      throw new RequestError(404, 'Запрос не найден.');
    }
    if (adminOnly) {
      if (['GET', 'HEAD'].includes(request.method)) {
        const destination = /^\/(?:$|index\.html$|login\/?$)/.test(pathname) ? `/admin${url.search}`
          : /^\/(?:t(?:\/|$)|approval\/?$)/.test(pathname) ? new URL(pathname + url.search, crmOrigin).href : null;
        if (destination) {
          response.writeHead(302, { Location: destination, 'Cache-Control': 'no-store' });
          return response.end();
        }
      }
      if (pathname.startsWith('/api/') && !adminApi.test(pathname)) {
        throw new RequestError(404, 'Запрос не найден.');
      }
    }
    const litePath = /^\/lite(?:\/|$)/.test(pathname);
    const pageRead = request.method === 'GET' || request.method === 'HEAD';
    if (litePath && (adminOnly || (!pageRead && loginOrigin && requestOrigin !== loginOrigin))) {
      throw new RequestError(404, 'Запрос не найден.');
    }
    const liteRedirect = !adminOnly && pageRead && legacyCrmRedirect(request.headers['user-agent'], url);
    if (liteRedirect || (litePath && loginOrigin && requestOrigin !== loginOrigin)) {
      const location = liteRedirect || pathname + url.search;
      response.writeHead(302, { Location: loginOrigin && requestOrigin !== loginOrigin ? new URL(location, loginOrigin).href : location,
        'Cache-Control': 'no-store', Vary: 'User-Agent' });
      return response.end();
    }
    if (litePath) return await legacyCrm(request, response, url);
    if (pathname === '/api/callback') {
      if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        throw new RequestError(405, 'Действие недоступно.');
      }
      const allowedOrigin = requestOrigin?.origin ?? `http://${request.headers.host}`;
      if (requestOrigin !== publicOrigin || request.headers.origin !== allowedOrigin) {
        throw new RequestError(403, 'Отправьте заявку со страницы SOLVE.');
      }
      const source = rateLimitIp(clientIp(request));
      requestLimits.check('callback', { ip: source });
      const queued = callbacks.accept(await requestBody(request, 1024), source);
      sendJson(response, 200, { ok: true });
      if (queued) {
        publishPlatformUpdates(true);
        runBackground(callbacks.deliverPending);
      }
      return;
    }
    const staffPage = washStaffPageRoute.exec(pathname);
    if (staffPage && loginOrigin && requestOrigin !== loginOrigin && ['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(302, { Location: new URL(pathname + url.search, loginOrigin).href, 'Cache-Control': 'no-store' });
      return response.end();
    }
    if (staffPage && supportsVehicleInspection(workspaces.activeStaffBranch(staffPage[1])?.enterprise)) {
      response.setHeader('Permissions-Policy', frontendPermissionsPolicy());
    }
    if (!staffOrigin && pathname === WASH_STAFF_RESOLVE_PATH) {
      requestLimits.check('wash_staff_branch', { ip: rateLimitIp(clientIp(request)) });
      return await washStaff(request, response, [null, 'resolve']);
    }
    const staffApi = washStaffApiRoute.exec(pathname)?.slice(1) ?? matchWashStaffPhotoApi(pathname);
    if (staffApi) {
      if (loginOrigin && requestOrigin !== loginOrigin) throw new RequestError(404, 'Запрос не найден.');
      return await washStaff(request, response, staffApi);
    }
    const approval = /^\/api\/customer-approval\/(view|photo|respond)$/.exec(pathname);
    if (approval && request.method === 'POST') return await customerApproval(request, response, approval[1]);
    if (pathname.startsWith('/api/terminal-checkout/')) {
      requestLimits.check('terminal_device', { ip: rateLimitIp(clientIp(request)) });
      return await platform(request, response, url, { adminOnly });
    }
    if (/^\/api\/(?:platform|tenant|t)(?:\/|$)/.test(pathname)) {
      try {
        return await platform(request, response, url, { adminOnly });
      } finally {
        const rosterChanged = ['POST', 'PATCH', 'DELETE'].includes(request.method) && response.writableEnded
          && response.statusCode < 300 && /^\/api\/t\/[^/]+\/b\/[^/]+\/catalog\/employees(?:\/[^/]+)?$/.test(pathname);
        publishPlatformUpdates(rosterChanged);
      }
    }
    if (!production && pathname === '/api/notifications/stream' && request.method === 'GET') {
      return await sendNotificationStream(response, () => {
        const session = localAuth.requireServiceSession(request);
        return legacyRoutes().notificationFeed({
          employeeId: session.account.employeeId, accountId: session.account.login, ...localAuth.notificationExtras(session),
        });
      });
    }
    if (!production && /^\/api\/service\/support(?:\/|$)/.test(pathname)) {
      const session = localAuth.requireServiceSession(request);
      const tail = pathname.slice('/api/service/'.length);
      if (isFormSubmission(request.method)) requestLimits.check('local_forms', { user: session.account.login });
      const body = request.method === 'POST' ? await requestBody(request, supportBodyLimit(tail)) : {};
      const result = support.local({ tail, method: request.method, session: localAuth.requireServiceSession(request), body });
      if (result === undefined) throw new RequestError(404, 'Запрос не найден.');
      if (result.attachment) return sendSupportAttachment(response, result.attachment);
      publishPlatformUpdates();
      return sendJson(response, 200, result);
    }
    if (pathname.startsWith('/api/')) {
      if (production) throw new RequestError(404, 'Запрос не найден.');
      const sessionStatus = request.method === 'GET' && pathname === '/api/service-auth/session';
      const sessionAction = request.method === 'POST' && /^\/api\/service-auth\/(?:login|logout|lock|unlock)$/.test(pathname);
      if (!sessionStatus && !sessionAction) {
        const session = localAuth.requireServiceSession(request);
        if (isFormSubmission(request.method)) requestLimits.check('local_forms', { user: session.account.login });
      }
      return await legacyRoutes().handle(request, response, url, {
        ...localAuth,
        checkWrite: () => localAuth.requireServiceSession(request),
        exolveLive: exolveLive?.forScope(),
        limitTelephonyAction: () => requestLimits.check('exolve_settings', { user: localAuth.requireServiceSession(request).account.login }),
        limitExternalLookup: () => requestLimits.check('dadata', {
          user: localAuth.requireServiceSession(request).account.login, company: 'local', global: 'all',
        }),
      });
    }
    if (loginOrigin && requestOrigin === loginOrigin && pathname === '/' && ['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(302, { Location: `/login${url.search}`, 'Cache-Control': 'no-store' });
      return response.end();
    }
    const exolveBrowserCalls = pageRead && !adminOnly && canUseExolveBrowser(request, pathname);
    if (exolveBrowserCalls) response.setHeader('Permissions-Policy', frontendPermissionsPolicy(true));
    return sendFrontend(request, response, url, frontend, production, requestOrigin, exolveBrowserCalls);
  } catch (error) {
    if (response.headersSent) return response.destroy();
    if (error instanceof RequestError) return sendRequestError(response, error);
    return sendInternalError(response, error);
  }
});

async function tick() {
  let before = totalChanges.get().count;
  const publishBillingChanges = () => {
    const after = totalChanges.get().count;
    publishPlatformUpdates(after !== before);
    before = after;
  };
  try {
    const pending = billing.tick();
    publishBillingChanges();
    await pending;
  } catch (error) {
    console.error('Billing worker failed', error.name, error.code ?? '');
  } finally {
    publishBillingChanges();
  }
}
const backgroundLeaderFile = process.env.CRM_BACKGROUND_LEADER_FILE;
const backgroundTasks = new Set();
let draining = false;

function ownsBackgroundJobs() {
  if (!backgroundLeaderFile) return true;
  try {
    return Boolean(deploySlot && readFileSync(backgroundLeaderFile, 'utf8').trim() === deploySlot);
  } catch {
    return false;
  }
}

function runBackground(task) {
  if (draining || !ownsBackgroundJobs()) return;
  const work = task().catch((error) => console.error('CRM background task failed', error.name, error.code ?? ''));
  backgroundTasks.add(work);
  void work.finally(() => backgroundTasks.delete(work));
}

async function scheduledBackup() {
  const latest = backups.latest();
  if (!backups.isRunning() && (!latest || Date.now() - Date.parse(latest) >= 24 * 60 * 60_000)) await runBackup(null);
}

let lastMonthlyMotivationCheck = -Infinity;
let completedMotivationMonth;
async function scheduledMonthlyMotivation() {
  const now = new Date();
  const through = lastClosedMotivationMonth(now);
  if (through === completedMotivationMonth || now.getTime() - lastMonthlyMotivationCheck < 60 * 60_000) return;
  lastMonthlyMotivationCheck = now.getTime();
  if (await workspaces.settleMotivationMonths(now.toISOString(), through, () => !draining && ownsBackgroundJobs())) {
    completedMotivationMonth = through;
  }
}

function runPeriodicJobs() {
  runBackground(tick);
  runBackground(callbacks.deliverPending);
  runBackground(scheduledMonthlyMotivation);
  if (sber) runBackground(async () => {
    const previousSber = JSON.stringify(sber.status());
    try { await sber.tick(); } finally { publishPlatformUpdates(previousSber !== JSON.stringify(sber.status())); }
  });
}

const worker = setInterval(runPeriodicJobs, 60_000);
const sbpWorker = setInterval(() => runBackground(workspaces.reconcileSbp), 5_000);
const maxWorker = production ? setInterval(() => {
  try { workspaces.refreshMaxOwnership(); }
  catch { console.warn('MAX ownership check failed'); }
}, 5_000) : null;
const backupWorker = production && backups.configured
  ? setInterval(() => runBackground(scheduledBackup), 15 * 60_000) : null;
worker.unref();
sbpWorker.unref();
maxWorker?.unref();
backupWorker?.unref();

async function drain() {
  if (draining) return;
  draining = true;
  clearInterval(worker);
  clearInterval(sbpWorker);
  clearInterval(maxWorker);
  clearInterval(backupWorker);
  const closed = new Promise((done) => server.close(done));
  closeNotificationStreams({ stopNew: true });
  await closed;
  exolveLive?.close();
  workspaces.stopMaxMessenger();
  await Promise.allSettled(backgroundTasks);
}

process.once('SIGTERM', drain);
process.once('SIGINT', drain);
if (deploySlot && process.platform !== 'win32') process.on('SIGUSR2', () => closeNotificationStreams());
server.listen(port, '127.0.0.1', () => {
  console.log('CarWash CRM API: http://127.0.0.1:' + server.address().port);
  runPeriodicJobs();
});
