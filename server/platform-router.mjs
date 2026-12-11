import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isBranchPluginKey, supportsBranchPluginNotifications } from '../shared/branch-plugins.mjs';
import { isSeniorPayrollPosition } from '../shared/employee-positions.mjs';
import { supportsVehicleInspection } from '../shared/detailing-intake.mjs';
import { dateKey } from '../shared/payout-accruals.mjs';
import { readLegacyBranchPluginProviders } from './branch-plugin-providers.mjs';
import { requestBody, sendJson } from './http.mjs';
import { isDetailingDemoBranch } from './detailing-demo.mjs';
import { createDetailingInspectionRouter, matchDetailingInspectionDevice } from './detailing-inspection-router.mjs';
import { sendNotificationStream, wakeNotificationStreams } from './notification-stream.mjs';
import { workspaceNoticeRoute } from './platform-announcements.mjs';
import { findInvoice, sendInvoice, sendWorkspaceExport } from './platform-files.mjs';
import { sendSupportAttachment, supportBodyLimit } from './platform-support.mjs';
import { staffSmsMessage } from './staff-sms-message.mjs';
import { RequestError, requireText } from './orders.mjs';
import { isFormSubmission } from './request-limits.mjs';
import { readOwnerFinance, readOwnerWashPayoutRevision, reportRange } from './owner-finance.mjs';
import { readOwnerPayoutJournal } from './owner-payout-journal.mjs';
import { readOwnerAccrualJournal } from './owner-accrual-journal.mjs';
import { readOwnerExpenseDetail, readOwnerOrderDetail } from './owner-finance-details.mjs';
import { readOwnerExpenseJournal, readOwnerIncomeJournal, readOwnerRefundJournal } from './owner-finance-journal.mjs';
import { terminalDeviceToken } from './branch-terminal-connection.mjs';
import { sberCallbackPath } from './sber-connection.mjs';
import { branchEnterprise, canUseBranch, canUseWashStaffBranch } from './workspaces.mjs';
import { decodeWashPhotoOrderId, washStaffOrderPhotoRoute } from './wash-vehicle-photo.mjs';
import { readWashStaffView } from './wash-staff-router.mjs';
import { companyAssignableRoles, isCompanyRoleBranchEligible, teamInvitationRoles } from '../shared/team-invitation.mjs';
import { tenantInvitationMail } from './tenant-invitation-mail.mjs';

const privileged = ['owner', 'manager'];
const washOperationsRoles = [...privileged, 'administrator'];
const inspectionHandoffRoles = [...washOperationsRoles, 'receptionist'];
const messengerRoles = [...washOperationsRoles, 'receptionist'];
const payers = ['owner', 'accountant'];
const companyEditors = ['owner', 'support'];
const memberEditors = ['owner'];
const financeBranchReports = new Map([
  ['finance/income', readOwnerIncomeJournal],
  ['finance/refunds', readOwnerRefundJournal],
  ['finance/order-detail', readOwnerOrderDetail],
  ['finance/expense-detail', readOwnerExpenseDetail],
]);
const platformSupportReaders = ['owner', 'support', 'viewer'];
const photoRoutes = /^\/orders\/[\w-]+\/photos(?:\/[\w-]+)?$/;
const photoNoticeRoute = /^\/assignment-notices\/[\w-]+$/;
const orderMoneyRoute = /^\/api\/orders\/[\w-]+\/(?:payments|refunds)$/;
const branchFinancialRoute = /^\/(?:expenses|terminal-checkout|catalog\/wash-checkout-(?:settings|qr)|orders\/[\w-]+\/(?:payments|refunds|sbp-checkout|terminal-checkout))(?:\/|$)/;
const financialField = /(?:cost|profit|margin|compensation|pieceworkAccrued|motivation(?:Accruals|Snapshots))|^(?:payments|refunds|voidedPayments|rateOverrides|purchasePriceKopecks)$/i;
const slugPattern = '[a-z\\d-]+';
const safePart = '[a-zA-Z\\d-]+';
const companyRoute = new RegExp(`^/api/platform/companies/(${safePart})(?:/(branches|members|invitations)(?:/(${safePart}))?)?$`);
const washBoxesRoute = new RegExp(`^/api/platform/companies/(${safePart})/branches/(${safePart})/boxes$`);
const servicePostsRoute = new RegExp(`^/api/platform/companies/(${safePart})/branches/(${safePart})/posts$`);
const branchPluginAdminRoute = new RegExp(`^/api/platform/companies/(${safePart})/branches/(${safePart})/plugins(?:/([a-z_]+))?$`);
const branchPluginRoute = /^\/plugins(?:\/([a-z_]+))?$/;
const websiteLeadsRoute = /^\/website-leads(?:\/(settings(?:\/form-key)?|test|[\w-]{1,100}))?$/;
const websiteWebhookSettingsRoute = /^\/website-leads\/settings\/webhooks(?:\/([A-Za-z0-9_-]{1,100})(?:\/(rotate-key))?)?$/;
const washBoxCatalogRoute = /^\/catalog\/bays(?:\/|$)/;
const companyRosterRoute = new RegExp(`^/api/platform/companies/(${safePart})/team-roster$`);
const clientPasswordRoute = new RegExp(`^/api/platform/client-access/(${safePart})/(${safePart})/password$`);
const tenantRoute = new RegExp(`^/api/t/(${slugPattern})(?:/(.*))?$`);
const terminalDeviceRoute = new RegExp(`^/api/terminal-checkout/(${slugPattern})/(${safePart})/device$`);
const branchCrmRoute = new RegExp(`^b/(${safePart})(/.*)?$`);
const memberRoute = new RegExp(`^(members|invitations|branches)(?:/(${safePart}))?$`);
const workspaceOwnerOnly = /^\/api\/(?:employee-shifts|staff-groups|employee-payouts|enterprise-profile|employees\/[^/]+\/documents|catalog)(?:\/|$)/;
const platformInvoiceRoute = new RegExp(`^/api/platform/invoices/(${safePart})/pdf$`);
const customerInvoiceRoute = new RegExp(`^billing/invoices/(${safePart})/pdf$`);
const platformDocumentRoute = new RegExp(`^/api/platform/documents/(${safePart})/pdf$`);
const customerDocumentRoute = new RegExp(`^billing/documents/(${safePart})/pdf$`);
const billingMailRoute = /^\/api\/platform\/(?:invoices|documents|notifications\/[^/]+\/retry)\/?$/;
const supportMessageRoute = /^support(?:\/[A-Za-z\d-]+\/messages)?\/?$/;
const avitoWorkspaceRoute = /^\/integrations\/avito(?:\/(connect|events)|\/accounts\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}))?$/;
const avitoConnectionId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/;
const demoPaymentRoute = /^\/demo-payments(?:\/|$)/;
const demoPaymentTenantId = '5df5e668-1b31-4b0c-81f0-29296724f15e';
const demoPaymentBranchIds = {
  wash: 'e449d04f-1f9d-43cc-8701-a549692f5ddf',
  service: 'c4cb8a65-37c4-4de3-ab90-011f3485cbe3',
};
const isGet = (method) => method === 'GET';
const allowed = (roles, role) => roles.includes(role);

function isDemoPaymentBranch(tenant, branch) {
  return tenant.id === demoPaymentTenantId && tenant.slug === 'solve-demo' && tenant.status === 'active' &&
    branch.tenantId === tenant.id && branch.status === 'active' && branch.id === demoPaymentBranchIds[branch.enterprise];
}

function requireRole(roles, role) {
  if (!allowed(roles, role)) throw new RequestError(403, 'Недостаточно прав для этого действия.');
}

function methodError() {
  throw new RequestError(405, 'Действие недоступно.');
}

function missing() {
  throw new RequestError(404, 'Запрос не найден.');
}

function withoutFinancialFields(value) {
  if (Array.isArray(value)) return value.map(withoutFinancialFields);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !financialField.test(key))
    .map(([key, field]) => [key, withoutFinancialFields(field)]));
}

function withoutWashCompensation({ motivationSnapshots, motivationAccruals, ...order }) {
  return order;
}

function sendDocument(response, document) {
  const name = encodeURIComponent(document.fileName).replace(/[!'()*]/g, (letter) => `%${letter.charCodeAt(0).toString(16)}`);
  response.writeHead(200, {
    'Content-Type': 'application/pdf',
    'Content-Length': document.content.length,
    'Content-Disposition': `attachment; filename*=UTF-8''${name}`,
    'Content-Security-Policy': 'sandbox',
    'Cache-Control': 'no-store',
  });
  response.end(document.content);
}

export function createPlatformRouter({
  deliverTenantInvitation,
  identity, billing, workspaces, backups, support, announcements, adminPush, callbacks, deliver, origin, production,
  adminOrigin, crmOrigin = origin, sber, runBackup, platformRevision, onCallbacksChanged, requestLimits, avito, exolveLive, branchPlugins, websiteLeads, washStaffSms,
  clientIp = (request) => request.socket.remoteAddress, secureCookies = production,
  messengerIntegrations = [avito?.messenger].filter(Boolean),
  pluginProviderStates = (tenant, branch) => workspaces.withWorkspace(branch, (workspace) =>
    workspace.branchPluginProviderStates?.({ emulator: !production && isDemoPaymentBranch(tenant, branch) }) ??
    readLegacyBranchPluginProviders(workspaces.pathFor(branch), {
      demoPayments: !production && isDemoPaymentBranch(tenant, branch),
    })),
}) {
  const inspectionDevice = createDetailingInspectionRouter({ workspaces, identity, billing, requestLimits, clientIp, secureCookies });

  function communicationProviderStates(tenant, branch) {
    const { telephony, messenger } = readLegacyBranchPluginProviders(workspaces.pathFor(branch), {
      demoDetailing: !production && isDetailingDemoBranch(tenant, branch),
    });
    return {
      telephony,
      messenger: messengerIntegrations.some(integration =>
        integration.hasConnection({ tenantId: tenant.id, branchId: branch.id }))
        ? { status: 'ready', mode: 'live' } : messenger,
      ...(websiteLeads?.isConfigured({ tenantId: tenant.id, branchId: branch.id }) && {
        website_leads: { status: 'ready', mode: 'live' },
      }),
    };
  }

  async function providerStates(tenant, branch) {
    return { ...await pluginProviderStates(tenant, branch), ...communicationProviderStates(tenant, branch) };
  }

  function websiteLeadNotices({ tenantId, branchId }, accountId, role) {
    if (!websiteLeads || !branchPlugins || !allowed(messengerRoles, role)) return undefined;
    const scope = { tenantId, branchId };
    const enabled = () => branchPlugins.list(scope).plugins.some(({ key, available, enabled }) =>
      key === 'website_leads' && available && enabled);
    return {
      list: () => enabled() ? websiteLeads.notices(scope, accountId) : [],
      markRead: (ids, now) => {
        if (ids.length && enabled()) websiteLeads.markNoticesRead(scope, accountId, ids, now);
      },
    };
  }

  function organization(id) {
    const company = identity.organizationById(id);
    if (!company) throw new RequestError(404, 'Компания не найдена.');
    return company;
  }

  function pluginFlag(input, name) {
    if (Object.keys(input).length !== 1 || typeof input[name] !== 'boolean') {
      throw new RequestError(400, 'Передайте состояние плагина.');
    }
    return input[name];
  }

  function currentTenant(request, slug) {
    const result = identity.resolve(request, slug);
    if (result.status === 'signed_out') throw new RequestError(401, 'Войдите в сервис.');
    if (result.status !== 'active' || result.tenant.slug !== slug) throw new RequestError(403, 'Доступ к компании закрыт.');
    const user = identity.session(request, 'tenant')?.user;
    if (!user) throw new RequestError(401, 'Войдите в сервис.');
    return { ...result, user };
  }

  function tenantSession(request, slug, branchId) {
    const result = identity.resolve(request, slug);
    if (result.status === 'redirect' && branchId && result.role !== 'accountant' &&
        result.tenant?.status === 'active' && identity.organizationByReservedSlug(slug)?.id === result.tenant.id &&
        billing.access(result.tenant.id).canRead) {
      const branch = workspaces.branches(result.tenant.id).find(item => item.id === branchId && item.enterprise === 'wash' &&
        item.status === 'active' && (canUseBranch(item, result) || canUseWashStaffBranch(item, result)));
      if (branch) return { ...result, path: result.tenant.path + '/b/' + branch.id };
    }
    if (result.status !== 'active') return result;
    const company = result.tenant;
    const branches = workspaces.branches(company.id, { includeRequisites: allowed(privileged, result.role) })
      .filter((branch) => result.role === 'owner' ||
        (branch.status === 'active' && (canUseBranch(branch, result) || canUseWashStaffBranch(branch, result))));
    return {
      ...result,
      user: identity.session(request, 'tenant')?.user,
      branches,
      access: billing.access(company.id),
      ...(payers.includes(result.role) && { billingRevision: billing.revision?.(company.id) }),
      ...(result.role === 'owner' && { teamRevision: identity.teamRevision(company.id) }),
    };
  }

  function accessChanged(result) {
    wakeNotificationStreams();
    return result;
  }

  function tenantNotificationExtras(context, includeSupport = true) {
    const { tenant, user, role } = context;
    return {
      announcements: announcements?.forUser({ tenantId: tenant.id, userId: user.id, includeBilling: payers.includes(role), includeSupport }),
      supportRevision: includeSupport ? support?.revision(tenant.id, user.id, role === 'owner') : null,
    };
  }

  function companyNotificationFeed({ announcements: inbox, supportRevision = null }) {
    const notices = inbox?.list() ?? [];
    notices.sort((first, second) => second.createdAt.localeCompare(first.createdAt));
    return { notices, unreadCount: notices.filter(({ readAt }) => !readAt).length, supportRevision };
  }

  function validateAssignments(tenantId, branchIds, employeeLinks, role) {
    workspaces.checkBranchIds(tenantId, branchIds);
    workspaces.checkEmployeeLinks(tenantId, employeeLinks);
    if (role === 'administrator' && branchIds?.length !== 1) {
      throw new RequestError(400, 'Для администратора выберите один филиал.', 'ADMINISTRATOR_SINGLE_BRANCH_REQUIRED');
    }
    if (role === 'receptionist') {
      const eligible = new Set(workspaces.branches(tenantId)
        .filter((branch) => isCompanyRoleBranchEligible(role, branch)).map(({ id }) => id));
      if (!branchIds?.length || branchIds.some((id) => !eligible.has(id))) {
        throw new RequestError(400, 'Для приёмщика выберите филиалы автосервиса или детейлинга.');
      }
    }
  }

  function assertSeat(tenantId, email, includeReservations = false) {
    const limit = billing.access(tenantId).seatLimit;
    if (limit == null) return;
    const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const members = identity.members(tenantId).filter(({ status }) => status === 'active');
    if (members.some((member) => member.email === normalized)) return;
    const reserved = includeReservations
      ? identity.invites(tenantId).filter((invite) => invite.status === 'pending' && invite.role !== 'photo_staff' && invite.email !== normalized).length
      : 0;
    if (members.length + reserved >= limit) throw new RequestError(409, 'Достигнут лимит учётных записей по тарифу.');
  }

  function updateMember(actorId, tenantId, memberId, body, { allowNameUpdate = false } = {}) {
    return accessChanged(identity.updateMember(actorId, tenantId, memberId, body, {
      allowNameUpdate,
      beforeMembership({ email, currentStatus, branchIds, employeeLinks, role, roleChanged, branchIdsChanged }) {
        const checkRole = roleChanged || branchIdsChanged || (role === 'administrator' && currentStatus === 'revoked');
        validateAssignments(tenantId, branchIds, employeeLinks, checkRole ? role : undefined);
        if (currentStatus === 'revoked') assertSeat(tenantId, email);
      },
    }));
  }

  async function issueInvitation(actorId, company, body, { captureName = false } = {}) {
    const tenantId = company?.id ?? null;
    if (tenantId) {
      if (!companyAssignableRoles.includes(body.role)) throw new RequestError(400, 'Выберите доступную роль компании.');
      validateAssignments(tenantId, body.branchIds, body.employeeLinks, body.role);
      assertSeat(tenantId, body.email, true);
    }
    requestLimits.check('invitation_send', { user: actorId, company: tenantId ?? 'platform', global: 'all' });
    const invite = identity.invite(actorId, tenantId, body, { captureName });
    if (tenantId) wakeNotificationStreams();
    const linkOrigin = tenantId ? crmOrigin : adminOrigin ?? origin;
    if (!linkOrigin || !invite.link) return invite;
    const link = new URL(invite.link, linkOrigin).href;
    const result = adminOrigin ? { ...invite, link } : invite;
    const sendEmail = company ? deliverTenantInvitation ?? deliver : deliver;
    if (!sendEmail) return { ...result, emailStatus: 'unconfigured' };
    try {
      const email = company ? tenantInvitationMail({
        companyName: company.name,
        recipientName: invite.name,
        requiresName: captureName && !invite.name,
        role: invite.role,
        branchNames: invite.role === 'owner' ? [] : workspaces.branches(tenantId)
          .filter((branch) => invite.branchIds.includes(branch.id))
          .map((branch) => branch.name),
        expiresAt: invite.expiresAt,
        link,
        assetsOrigin: origin,
      }) : {
        subject: 'Приглашение в Solve',
        text: `Примите приглашение в Solve по одноразовой ссылке:\n${link}`,
      };
      await sendEmail({ recipient: invite.email, ...email });
      return { ...result, emailStatus: 'sent' };
    } catch {
      return { ...result, emailStatus: 'failed' };
    }
  }

  async function companyAction(request, response, actor, match, readBody) {
    const [, id, section, item] = match;
    const method = request.method;
    const company = organization(id);
    const role = actor.platformRole;
    if (!section) {
      if (isGet(method)) return sendJson(response, 200, company);
      if (method !== 'PATCH') return methodError();
      requireRole(companyEditors, role);
      return sendJson(response, 200, accessChanged(identity.updateOrganization(actor.id, id, await readBody())));
    }
    if (section === 'branches') {
      requireRole(companyEditors, role);
      if (isGet(method) && !item) return sendJson(response, 200, workspaces.branches(id, { includeRequisites: true }));
      if (!(method === 'POST' && !item) && !(method === 'PATCH' && item)) return methodError();
      const body = await readBody();
      if (Object.hasOwn(body, 'requisites')) requireRole(['owner'], role);
      return sendJson(response, 200, accessChanged(workspaces.edit(actor.id, id, item, body, billing.access(id).branchLimit)));
    }
    requireRole(['owner', 'support'], role);
    if (isGet(method) && !item) {
      return sendJson(response, 200, section === 'members'
        ? identity.members(id, { includePasswordReset: role === 'owner' }) : identity.invites(id));
    }
    requireRole(memberEditors, role);
    if (section === 'members' && item && method === 'PATCH') {
      return sendJson(response, 200, await updateMember(actor.id, id, item, await readBody(), { allowNameUpdate: true }));
    }
    if (section === 'invitations' && !item && method === 'POST') {
      return sendJson(response, 201, await issueInvitation(actor.id, company, await readBody()));
    }
    if (section === 'invitations' && item && method === 'DELETE') {
      return sendJson(response, 200, accessChanged(identity.revokeInvite(actor.id, id, item) ?? { ok: true }));
    }
    return methodError();
  }

  async function platformRoute(request, response, url) {
    const { pathname } = url;
    const method = request.method;
    if (pathname === sberCallbackPath) response.setHeader('Referrer-Policy', 'no-referrer');
    if (pathname === '/api/platform/session' && isGet(method)) {
      return sendJson(response, 200, { user: identity.session(request, 'platform')?.user ?? null });
    }
    if (pathname === '/api/platform/login' && method === 'POST') {
      return sendJson(response, 200, await identity.login(request, response, 'platform', await requestBody(request)));
    }
    if (pathname === '/api/platform/logout' && method === 'POST') {
      await identity.logout(request, response, 'platform');
      return sendJson(response, 200, { user: null });
    }
    const actor = identity.session(request, 'platform')?.user;
    if (!actor) throw new RequestError(401, 'Войдите в админ-панель.');
    const role = actor.platformRole;
    if (isFormSubmission(method)) requestLimits.check('platform_forms', { user: actor.id });
    if (pathname === '/api/platform/updates' && isGet(method)) {
      return sendNotificationStream(response, () => {
        const live = identity.session(request, 'platform')?.user;
        if (!live || live.id !== actor.id || live.platformRole !== role) throw new RequestError(401, 'Войдите в админ-панель.');
        return { revision: platformRevision(), supportUnread: support.platformUnread(live) };
      }, { event: 'platform' });
    }
    if (pathname === '/api/platform/client-access' && isGet(method)) {
      requireRole(['owner'], role);
      return sendJson(response, 200, { accounts: identity.clientAccess() });
    }
    function currentActor() {
      const live = identity.session(request, 'platform')?.user;
      if (!live || live.id !== actor.id) throw new RequestError(401, 'Войдите в админ-панель повторно.');
      if (live.platformRole !== role) throw new RequestError(403, 'Права изменились. Обновите страницу.');
      return live;
    }
    async function readBody(limit) {
      const body = await requestBody(request, limit);
      currentActor();
      return body;
    }
    if (pathname === '/api/platform/sber' || pathname.startsWith('/api/platform/sber/')) {
      requireRole(['owner'], role);
      if (pathname === '/api/platform/sber' && isGet(method)) {
        return sendJson(response, 200, sber?.status() ?? { available: false });
      }
      if (!sber) throw new RequestError(503, 'Подключение СберБизнеса пока недоступно.');
      const sessionHash = () => identity.session(request, 'platform', { includeFingerprint: true })?.sessionFingerprint;
      if (pathname === sberCallbackPath && isGet(method)) {
        const fingerprint = sessionHash();
        const destination = await sber.complete(url.searchParams, actor, fingerprint, () => {
          currentActor();
          if (sessionHash() !== fingerprint) throw new RequestError(401, 'Начните авторизацию заново.');
        }, () => requestLimits.check('sber_exchange', { user: actor.id }));
        response.writeHead(303, { Location: destination, 'Cache-Control': 'no-store' });
        return response.end();
      }
      if (method === 'POST' && pathname === '/api/platform/sber/config') {
        return sendJson(response, 200, sber.configure(await readBody(256 * 1024), actor));
      }
      if (method === 'POST' && ['/api/platform/sber/authorize', '/api/platform/sber/disconnect'].includes(pathname)) {
        await readBody(1024);
        if (pathname.endsWith('/authorize')) requestLimits.check('sber_start', { user: actor.id });
        const result = pathname.endsWith('/authorize') ? sber.authorize(actor, sessionHash()) : sber.disconnect(actor);
        return sendJson(response, 200, result);
      }
      return missing();
    }
    const clientPassword = clientPasswordRoute.exec(pathname);
    if (clientPassword) {
      requireRole(['owner'], role);
      if (method !== 'POST') return methodError();
      requestLimits.check('client_password', { user: actor.id });
      const { password } = await readBody(4096);
      const [, tenantId, userId] = clientPassword;
      const result = await identity.resetClientPassword(tenantId, userId, password, currentActor);
      return sendJson(response, 200, accessChanged(result));
    }
    const callbackMatch = /^\/api\/platform\/callbacks(?:\/([a-f\d-]{36}))?$/.exec(pathname);
    if (callbackMatch) {
      requireRole(['owner', 'support'], role);
      const [, id] = callbackMatch;
      if (!id && isGet(method)) return sendJson(response, 200, { requests: callbacks.list() });
      if (id && method === 'PATCH') {
        await readBody(1024);
        callbacks.markHandled(id);
        onCallbacksChanged();
        return sendJson(response, 200, { ok: true });
      }
      return methodError();
    }
    if (pathname === '/api/platform/push') {
      requireRole(platformSupportReaders, role);
      if (isGet(method)) return sendJson(response, 200, { publicKey: adminPush?.publicKey ?? null });
      if (!['POST', 'DELETE'].includes(method)) return methodError();
      if (!adminPush) throw new RequestError(503, 'Уведомления пока недоступны.');
      const body = await readBody(12 * 1024);
      if (method === 'POST') await adminPush.subscribe(actor.id, body.subscription);
      else await adminPush.unsubscribe(actor.id, body.endpoint);
      return sendJson(response, 200, { ok: true });
    }
    if (pathname === '/api/platform/overview' && isGet(method)) {
      const canViewFinance = allowed(['owner', 'finance', 'viewer'], role);
      const monthly = canViewFinance ? billing.monthly() : [];
      return sendJson(response, 200, {
        companies: identity.organizations(),
        summary: canViewFinance ? billing.summary() : null,
        monthly,
        series: monthly,
      });
    }
    if (pathname === '/api/platform/announcements/stream' && isGet(method)) {
      return sendNotificationStream(response, () => {
        const live = identity.session(request, 'platform')?.user;
        if (!live) throw new RequestError(401, 'Войдите в админ-панель.');
        requireRole(['owner', 'finance'], live.platformRole);
        return { revision: announcements.revision() };
      }, { event: 'announcements', intervalMs: 5_000 });
    }
    if (pathname === '/api/platform/announcements') {
      requireRole(['owner', 'finance'], role);
      if (isGet(method)) return sendJson(response, 200, { announcements: announcements.list() });
      if (method === 'POST') return sendJson(response, 201, { announcement: announcements.create(await readBody(), actor.id) });
      return methodError();
    }
    if (pathname === '/api/platform/system' && isGet(method)) {
      return sendJson(response, 200, {
        status: 'ok', storage: 'SQLite · отдельная база на филиал', mail: { configured: Boolean(deliver) },
        latestBackup: backups.latest(), backupConfigured: backups.configured, backupRunning: backups.isRunning(),
        companyDatabases: workspaces.all().filter((branch) => existsSync(workspaces.pathFor(branch))).length,
        uptimeSeconds: Math.floor(process.uptime()), mode: production ? 'saas' : 'local',
      });
    }
    if (pathname === '/api/platform/system/backup' && method === 'POST') {
      requireRole(['owner'], role);
      return sendJson(response, 200, await runBackup(actor.id));
    }
    if (pathname === '/api/platform/companies') {
      if (isGet(method)) return sendJson(response, 200, identity.organizations().map((company) =>
        adminOrigin ? { ...company, loginUrl: new URL(company.path, crmOrigin).href } : company));
      if (method !== 'POST') return methodError();
      requireRole(companyEditors, role);
      const body = await readBody();
      const firstBranchName = requireText(body.branchName ?? 'Основной филиал', 'Название филиала', 150);
      const enterprise = branchEnterprise(body.firstBranchEnterprise === undefined ? body.enterprise : body.firstBranchEnterprise);
      const company = identity.createOrganization(actor.id, body);
      workspaces.edit(actor.id, company.id, null, { name: firstBranchName, enterprise });
      return sendJson(response, 201, company);
    }
    const boxesMatch = washBoxesRoute.exec(pathname);
    if (boxesMatch) {
      requireRole(['owner'], role);
      const [, tenantId, branchId] = boxesMatch;
      organization(tenantId);
      if (isGet(method)) return sendJson(response, 200, { boxes: await workspaces.washBoxes(tenantId, branchId) });
      if (method === 'PUT') {
        const boxes = await workspaces.saveWashBoxes(actor.id, tenantId, branchId, await readBody());
        return sendJson(response, 200, { boxes });
      }
      return methodError();
    }
    const postsMatch = servicePostsRoute.exec(pathname);
    if (postsMatch) {
      requireRole(['owner'], role);
      const [, tenantId, branchId] = postsMatch;
      organization(tenantId);
      if (isGet(method)) return sendJson(response, 200, await workspaces.servicePosts(tenantId, branchId));
      if (method === 'PUT') {
        return sendJson(response, 200, await workspaces.saveServicePosts(actor.id, tenantId, branchId, await readBody()));
      }
      return methodError();
    }
    const branchPluginMatch = branchPluginAdminRoute.exec(pathname);
    if (branchPlugins && branchPluginMatch) {
      const [, tenantId, branchId, key] = branchPluginMatch;
      requireRole(companyEditors, role);
      const tenant = organization(tenantId);
      const branch = workspaces.branches(tenantId).find(({ id }) => id === branchId);
      if (!branch || (key && !isBranchPluginKey(key))) return missing();
      const scope = { tenantId, branchId };
      if (isGet(method) && !key) {
        const providers = await providerStates(tenant, branch);
        requireRole(companyEditors, currentActor().platformRole);
        return sendJson(response, 200, branchPlugins.list(scope, providers));
      }
      if (method !== 'PATCH' || !key) return methodError();
      requireRole(['owner'], role);
      const input = await readBody(1024);
      const field = Object.hasOwn(input, 'enabled') ? 'enabled' : 'available';
      const value = pluginFlag(input, field);
      const providers = await providerStates(tenant, branch);
      const editor = currentActor();
      requireRole(['owner'], editor.platformRole);
      const result = field === 'enabled' ? branchPlugins.setEnabled(scope, key, value, editor.id, providers)
        : branchPlugins.setAvailability(scope, key, value, editor.id, providers);
      return sendJson(response, 200, accessChanged(result));
    }
    const companyMatch = companyRoute.exec(pathname);
    if (companyMatch) return companyAction(request, response, actor, companyMatch, readBody);
    const rosterMatch = companyRosterRoute.exec(pathname);
    if (rosterMatch && isGet(method)) {
      requireRole(memberEditors, role);
      return sendJson(response, 200, await workspaces.roster(organization(rosterMatch[1]).id));
    }
    if (pathname === '/api/platform/audit' && isGet(method)) {
      requireRole(['owner', 'viewer'], role);
      return sendJson(response, 200, identity.auditList());
    }
    if (pathname.startsWith('/api/platform/team')) {
      requireRole(['owner'], role);
      if (pathname === '/api/platform/team' && isGet(method)) return sendJson(response, 200, identity.users());
      if (pathname === '/api/platform/team/invitations') {
        if (isGet(method)) return sendJson(response, 200, identity.invites(null));
        if (method === 'POST') return sendJson(response, 201, await issueInvitation(actor.id, null, await readBody()));
      }
      const revoke = /^\/api\/platform\/team\/invitations\/([\w-]+)$/.exec(pathname);
      if (revoke && method === 'DELETE') return sendJson(response, 200, identity.revokeInvite(actor.id, null, revoke[1]) ?? { ok: true });
      const member = /^\/api\/platform\/team\/([\w-]+)$/.exec(pathname);
      if (member && method === 'PATCH') {
        return sendJson(response, 200, identity.updatePlatformUser(actor.id, member[1], await readBody()));
      }
      return missing();
    }
    const pdf = platformInvoiceRoute.exec(pathname);
    if (pdf && isGet(method)) {
      requireRole(['owner', 'finance', 'viewer'], role);
      const company = organization(url.searchParams.get('company'));
      const { invoice, seller } = findInvoice(billing, company, pdf[1]);
      return sendInvoice(response, invoice, seller, company);
    }
    const documentMatch = platformDocumentRoute.exec(pathname);
    if (documentMatch && isGet(method)) {
      requireRole(['owner', 'finance', 'viewer'], role);
      const company = organization(url.searchParams.get('company'));
      return sendDocument(response, billing.document(company.id, documentMatch[1], { includeRevoked: true }));
    }
    if (pathname === '/api/platform/support/stream' && isGet(method)) {
      return sendNotificationStream(response, () => {
        const live = identity.session(request, 'platform')?.user;
        if (!live) throw new RequestError(401, 'Войдите в админ-панель.');
        requireRole(platformSupportReaders, live.platformRole);
        return { revision: support.platformRevision() };
      }, { event: 'support', intervalMs: 5_000 });
    }
    if (pathname === '/api/platform/support' || pathname.startsWith('/api/platform/support/')) {
      const limit = method === 'POST' && supportBodyLimit(pathname.slice('/api/platform/'.length), { allowCreate: false });
      if (limit) requireRole(['owner', 'support'], role);
      const body = ['POST', 'PATCH', 'PUT'].includes(method) ? await readBody(limit || 1024 * 1024) : {};
      const result = support.platform({ path: pathname, method, body, actor });
      if (result === undefined) return missing();
      if (result.attachment) return sendSupportAttachment(response, result.attachment);
      return sendJson(response, 200, result);
    }
    const bodyLimit = pathname === '/api/platform/payments/import' ? 3 * 1024 * 1024 : 1024 * 1024;
    if (deliver && method === 'POST' && billingMailRoute.test(pathname) && allowed(['owner', 'finance'], role)) {
      requestLimits.check('billing_mail', { user: actor.id, global: 'all' });
    }
    const body = ['POST', 'PATCH', 'PUT'].includes(method) ? await readBody(bodyLimit) : {};
    const result = await billing.handle({ path: pathname, method, body, actor });
    if (result === undefined) return missing();
    if (!isGet(method)) wakeNotificationStreams();
    return sendJson(response, 200, result);
  }

  async function tenantWorkspace(request, response, url, slug, match) {
    const [, branchId, tail] = match;
    const method = request.method;
    const isExport = tail === '/export';
    const workplaceSettings = tail === '/workplaces';
    const noticeStream = isGet(method) && tail === '/notifications/stream';
    const workspaceUpdateStream = tail === '/updates/stream';
    const washStaffPhoto = washStaffOrderPhotoRoute.exec(tail ?? '');
    const washStaffRoute = tail === '/staff' || tail === '/staff/stream' || Boolean(washStaffPhoto);
    const washStaffAccess = /^\/staff-access\/([\w-]{1,100})$/.exec(tail ?? '');
    const branchStaffMotivation = tail === '/staff-motivation';
    if ((workspaceUpdateStream || washStaffRoute) && !isGet(method)) return methodError();
    if (workplaceSettings && !['GET', 'PUT'].includes(method)) return methodError();
    if (washStaffAccess && !['GET', 'PATCH', 'POST'].includes(method)) return methodError();
    const inboxMatch = workspaceNoticeRoute.exec(tail ?? '');
    const canMarkNotice = method === 'PATCH' && (inboxMatch || photoNoticeRoute.test(tail ?? ''));
    const requireContext = () => {
      const context = currentTenant(request, slug);
      if (context.role === 'accountant') throw new RequestError(403, 'Для вашей роли доступен раздел подписки.');
      if (context.tenant.status !== 'active') throw new RequestError(403, 'Доступ к рабочему пространству приостановлен.');
      const access = billing.access(context.tenant.id);
      if (!access.canRead) throw new RequestError(403, 'Рабочее пространство ограничено. Проверьте подписку.');
      const branch = washStaffRoute
        ? workspaces.forWashStaff(context.tenant.id, branchId, context)
        : workplaceSettings ? workspaces.forWorkplaces(context.tenant.id, branchId, context)
          : workspaces.forUser(context.tenant.id, branchId, context);
      if (workspaceUpdateStream && branch.enterprise === 'service') requireRole(inspectionHandoffRoles, context.role);
      if (washStaffAccess && !['wash', 'service', 'detailing'].includes(branch.enterprise)) return missing();
      if (washStaffAccess) requireRole(privileged, context.role);
      if (branchStaffMotivation) requireRole(washOperationsRoles, context.role);
      if (workspaceUpdateStream && branch.enterprise === 'wash') requireRole(washOperationsRoles, context.role);
      if (context.role === 'administrator' && branchFinancialRoute.test(tail ?? '')) {
        requireRole(privileged, context.role);
      }
      if (branch.enterprise === 'wash' && !isGet(method) && washBoxCatalogRoute.test(tail ?? '')) {
        throw new RequestError(403, 'Откройте «Настройки → Боксы» в этом филиале, чтобы изменить боксы.', 'WASH_BOXES_PLATFORM_ONLY');
      }
      if (context.role === 'photo_staff' && !workplaceSettings) {
        const readOnlyRoute = isGet(method) && ['/photo-orders', '/assignment-notices', '/notifications', '/notifications/stream'].includes(tail);
        const canAccessPhoto = photoRoutes.test(tail ?? '') && (isGet(method) || (method === 'POST' && tail.endsWith('/photos')));
        if (!readOnlyRoute && !canAccessPhoto && !canMarkNotice) {
          throw new RequestError(403, 'Для вашей роли доступна фотосъёмка по назначенным нарядам.');
        }
      }
      if (context.role === 'receptionist' && url.searchParams.get('enterprise') === 'wash') {
        throw new RequestError(403, 'Приёмщику доступен автосервис.');
      }
      if (url.searchParams.has('enterprise') && url.searchParams.get('enterprise') !== branch.enterprise &&
          !(branch.enterprise === 'detailing' && url.searchParams.get('enterprise') === 'service')) {
        throw new RequestError(404, 'Раздел недоступен в этом филиале.');
      }
      if (isExport) requireRole(['owner'], context.role);
      else if (!isGet(method) && !canMarkNotice) {
        if (!access.canWrite) throw new RequestError(403, 'Сервис открыт в режиме чтения. Проверьте подписку.');
        if (workspaceOwnerOnly.test(`/api${tail}`) || tail?.endsWith('/edit-access') || tail?.startsWith('/inventory/')) {
          requireRole(privileged, context.role);
        }
        if (method === 'DELETE' && /^\/(?:clients|organizations)\/[\w-]+$/.test(tail ?? '')) requireRole(privileged, context.role);
      }
      if (/^\/employees\/[^/]+\/documents(?:\/|$)/.test(tail ?? '')) requireRole(privileged, context.role);
      return { context, branch, access };
    };
    const { branch, context } = requireContext();
    if (workplaceSettings) {
      const authorize = (workspace) => {
        const { context: live, access } = requireContext();
        if (live.role === 'photo_staff' || (live.role === 'staff' && branch.enterprise === 'wash')) {
          const employeeId = live.employeeLinks?.[branch.id];
          if (!employeeId || !workspace.hasEmployee(employeeId)) {
            throw new RequestError(403, 'Доступ сотрудника к этому филиалу закрыт.');
          }
        }
        return { actorId: live.user.id, canWrite: access.canWrite };
      };
      if (isGet(method)) {
        const settings = await workspaces.withWorkspace(branch, (workspace) => {
          const { canWrite } = authorize(workspace);
          return { ...workspace.readWorkplaces(), canWrite };
        });
        return sendJson(response, 200, settings);
      }
      await workspaces.withWorkspace(branch, authorize);
      requestLimits.check('crm_forms', { user: context.user.id });
      const input = await requestBody(request, 1024 * 1024);
      const saved = await workspaces.withWorkspace(branch, (workspace) => {
        const { actorId, canWrite } = authorize(workspace);
        return { ...workspace.saveWorkplaces(input, actorId), canWrite };
      });
      return sendJson(response, 200, saved);
    }
    const inspectionManagement = /^\/inspection-device\/(account(?:\/password)?|handoff)$/.exec(tail ?? '');
    if (inspectionManagement) {
      if (!supportsVehicleInspection(branch.enterprise)) return missing();
      const reveal = inspectionManagement[1] === 'account/password';
      if (reveal && branch.enterprise !== 'service') return missing();
      const account = inspectionManagement[1] === 'account';
      const authorize = () => {
        const { context: live } = requireContext();
        requireRole(account || reveal ? privileged : inspectionHandoffRoles, live.role);
      };
      authorize();
      if (reveal) {
        if (!isGet(method)) return methodError();
        requestLimits.check('crm_forms', { user: context.user.id });
        const password = await workspaces.withWorkspace(branch, ({ inspectionDevice: device }) => {
          authorize();
          return device.readPassword();
        });
        if (password !== null) identity.audit(context.user.id, context.tenant.id, 'inspection.password_viewed', { branchId });
        return sendJson(response, 200, { password });
      }
      if (isGet(method)) return sendJson(response, 200, await workspaces.withWorkspace(branch, ({ inspectionDevice: device }) =>
        account ? device.account() : device.readHandoff()));
      if (method !== (account ? 'PUT' : 'POST')) return methodError();
      requestLimits.check('crm_forms', { user: context.user.id });
      const input = await requestBody(request, 2048);
      authorize();
      if (!account && input.orderId !== null && (typeof input.orderId !== 'string' || !/^[\w-]{1,100}$/.test(input.orderId))) {
        throw new RequestError(400, 'Выберите наряд для осмотра.');
      }
      const saved = await workspaces.withWorkspace(branch, ({ inspectionDevice: device }) =>
        account ? device.saveAccount(input, authorize) : device.handoff(input.orderId));
      if (account) wakeNotificationStreams();
      return sendJson(response, 200, saved);
    }
    const websiteLeadsOnly = branch.enterprise === 'wash' && url.searchParams.get('kind') === 'website_leads';
    const branchNoticeExtras = (live, includeSupport) => ({
      ...(websiteLeadsOnly ? { websiteLeadsOnly } : tenantNotificationExtras(live, includeSupport)),
      pluginNotices: websiteLeadNotices({ tenantId: live.tenant.id, branchId }, live.user.id, live.role),
    });
    const hasSandboxPayments = isDemoPaymentBranch(context.tenant, branch);
    const demoPaymentsEnabled = !production && hasSandboxPayments;
    const demoDetailing = !production && isDetailingDemoBranch(context.tenant, branch);
    if (demoPaymentRoute.test(tail ?? '')) {
      if (!hasSandboxPayments) return missing();
      requireRole(privileged, context.role);
    }
    function pluginContext() {
      const { context: live, branch: current } = requireContext();
      return { live, current, scope: { tenantId: live.tenant.id, branchId: current.id } };
    }
    async function readPluginContext() {
      const { live, current } = pluginContext();
      const providers = await providerStates(live.tenant, current);
      return { ...pluginContext(), providers };
    }
    function mayConfigurePlugins({ live, scope }) {
      return allowed(privileged, live.role) && billing.access(scope.tenantId).canWrite;
    }
    function pluginView({ live, scope, providers }) {
      return {
        ...branchPlugins.list(scope, providers),
        canManage: mayConfigurePlugins({ live, scope }),
      };
    }
    function operationProviderStates(key, live, current, providers) {
      return supportsBranchPluginNotifications(key) ? communicationProviderStates(live.tenant, current) : providers;
    }
    const branchPluginAccess = branchPlugins && {
      emulator: demoPaymentsEnabled,
      recoverSandboxPayments: production && hasSandboxPayments,
      get canConfigure() { return mayConfigurePlugins(pluginContext()); },
      authorizeConfiguration() {
        requireRole(privileged, pluginContext().live.role);
        return requireServiceSession();
      },
      list(providers) {
        const { scope } = pluginContext();
        return branchPlugins.list(scope, providers);
      },
      requireAvailable(key, providers) {
        const { live, current, scope } = pluginContext();
        const states = operationProviderStates(key, live, current, providers);
        const plugin = branchPlugins.list(scope, states).plugins.find((entry) => entry.key === key);
        if (!plugin?.available) throw new RequestError(403, 'Плагин недоступен для этого филиала.', 'BRANCH_PLUGIN_UNAVAILABLE');
        return plugin;
      },
      requireNewOperation(key, providers) {
        const { live, current, scope } = pluginContext();
        return branchPlugins.requireNewOperation(scope, key, operationProviderStates(key, live, current, providers));
      },
    };
    const avitoRoute = avitoWorkspaceRoute.exec(tail ?? '');
    if (avito && avitoRoute) {
      requireRole(privileged, context.role);
      branchPluginAccess?.requireAvailable('messenger');
      const [, action, accountId] = avitoRoute;
      const binding = { tenantId: context.tenant.id, branchId, userId: context.user.id };
      if (method === 'GET' && !action && !accountId) return sendJson(response, 200, avito.status(binding));
      if (method === 'GET' && action === 'events') return sendJson(response, 200, avito.events(binding));
      const connect = method === 'POST' && action === 'connect';
      if (!connect && !(method === 'DELETE' && accountId)) return methodError();
      const hasBody = request.headers['content-type'] || Number(request.headers['content-length']) > 0 || request.headers['transfer-encoding'];
      const { connectionId } = connect && hasBody ? await requestBody(request, 1024) : {};
      if (connectionId !== undefined && (typeof connectionId !== 'string' || !avitoConnectionId.test(connectionId))) {
        throw new RequestError(400, 'Не удалось определить аккаунт Avito.');
      }
      const session = identity.session(request, 'tenant', { includeFingerprint: true });
      if (!session) throw new RequestError(401, 'Войдите в сервис.');
      const activeBinding = { ...binding, sessionHash: session.sessionFingerprint };
      requireRole(privileged, pluginContext().live.role);
      branchPluginAccess?.requireAvailable('messenger');
      return sendJson(response, 200, connect
        ? avito.start(activeBinding, request, connectionId)
        : await avito.disconnect(activeBinding, accountId));
    }
    if (isFormSubmission(method)) requestLimits.check('crm_forms', { user: context.user.id });
    if (branchPlugins && tail === '/plugins/stream' && isGet(method)) {
      return sendNotificationStream(response, async () => pluginView(await readPluginContext()), { event: 'plugins' });
    }
    const pluginMatch = branchPluginRoute.exec(tail ?? '');
    if (branchPlugins && pluginMatch) {
      const [, key] = pluginMatch;
      if (key && !isBranchPluginKey(key)) return missing();
      if (isGet(method) && !key) return sendJson(response, 200, pluginView(await readPluginContext()));
      if (method !== 'PATCH' || !key) return methodError();
      requireRole(['owner'], context.role);
      const changes = await requestBody(request, 1024);
      if (Object.hasOwn(changes, 'enabled')) {
        throw new RequestError(403, 'Включать и выключать плагины можно только в админ-панели SOLVE.', 'BRANCH_PLUGIN_PLATFORM_ONLY');
      }
      return methodError();
    }
    const websiteWebhookSettings = websiteLeads && branchPluginAccess && websiteWebhookSettingsRoute.exec(tail ?? '');
    if (websiteWebhookSettings) {
      const [, id, rotation] = websiteWebhookSettings;
      const methodAllowed = id && !rotation ? method === 'PATCH' : method === 'POST';
      if (!methodAllowed) return methodError();
      const scope = { tenantId: context.tenant.id, branchId };
      requireRole(privileged, context.role);
      branchPluginAccess.requireAvailable('website_leads');
      const input = rotation ? undefined : await requestBody(request, 4096);
      const { context: live } = requireContext();
      requireRole(privileged, live.role);
      branchPluginAccess.requireAvailable('website_leads');
      if (rotation) return sendJson(response, 200, websiteLeads.rotateWebhookKey(scope, id));
      if (id) return sendJson(response, 200, websiteLeads.updateWebhook(scope, id, input));
      return sendJson(response, 201, websiteLeads.createWebhook(scope, input));
    }
    const websiteMatch = websiteLeads && branchPluginAccess && websiteLeadsRoute.exec(tail ?? '');
    if (websiteMatch) {
      const [, action] = websiteMatch;
      if (production && action === 'test') return missing();
      const key = 'website_leads';
      const scope = { tenantId: context.tenant.id, branchId };
      const settings = action === 'settings' || action === 'settings/form-key' || action === 'test';
      requireRole(settings ? privileged : messengerRoles, context.role);
      branchPluginAccess.requireAvailable(key);
      if (isGet(method) && !action) return sendJson(response, 200, websiteLeads.list(scope, { before: url.searchParams.get('before') }));
      if (isGet(method) && action === 'settings') return sendJson(response, 200, websiteLeads.settings(scope));
      if (isGet(method) && !settings) return sendJson(response, 200, websiteLeads.details(scope, action));
      if (!(method === 'PATCH' && (action === 'settings' || !settings && action)) &&
          !(method === 'POST' && ['settings/form-key', 'test'].includes(action))) return methodError();
      const input = action === 'settings/form-key' ? {} : await requestBody(request, 4096);
      const { context: live } = requireContext();
      requireRole(settings ? privileged : messengerRoles, live.role);
      branchPluginAccess.requireAvailable(key);
      if (action === 'settings') return sendJson(response, 200, websiteLeads.saveSettings(scope, input));
      if (action === 'settings/form-key') return sendJson(response, 200, websiteLeads.rotateFormKey(scope));
      if (action === 'test') {
        branchPluginAccess.requireNewOperation(key);
        return sendJson(response, 200, websiteLeads.testSubmit(scope, { input }));
      }
      return sendJson(response, 200, websiteLeads.update(scope, action, input, live.user.id));
    }
    if (branchPluginAccess && tail === '/telephony/authorize-call') {
      if (method !== 'POST') return methodError();
      requireRole(messengerRoles, context.role);
      branchPluginAccess.requireNewOperation('telephony');
      return sendJson(response, 200, { allowed: true });
    }
    if (isExport) {
      if (!isGet(method)) return methodError();
      identity.audit(context.user.id, context.tenant.id, 'branch.exported', { branchId });
      return workspaces.withWorkspace(branch, (workspace) => sendWorkspaceExport(response, workspace, branch));
    }
    if (washStaffAccess) {
      const employeeId = washStaffAccess[1];
      const smsEnabled = Boolean(washStaffSms?.enabled(branch.id));
      if (isGet(method)) {
        const deliveryOnly = url.searchParams.get('delivery') === '1';
        const { access, campaignId, ...delivery } = await workspaces.withWorkspace(branch, workspace => ({
          access: workspace.washStaffAccess(employeeId),
          ...workspace.washStaffSmsDelivery(employeeId, Boolean(washStaffSms?.deliveryStatus)),
        }));
        const [smsAvailable, status] = await Promise.all([
          !deliveryOnly && smsEnabled && washStaffSms.ready(branch.id),
          campaignId ? washStaffSms.deliveryStatus(branch.id, campaignId) : null,
        ]);
        const latestDelivery = campaignId ? await workspaces.withWorkspace(requireContext().branch,
          workspace => workspace.updateWashStaffSmsDelivery(employeeId, campaignId, status)) : delivery;
        return sendJson(response, 200, deliveryOnly ? latestDelivery : { ...access, ...(smsAvailable && { smsAvailable }), ...latestDelivery });
      }
      const input = await requestBody(request, 2048);
      if (method === 'POST') {
        if (!smsEnabled) throw new RequestError(503, 'Отправка SMS для этого филиала не настроена.', 'WASH_STAFF_SMS_UNAVAILABLE');
        if (Object.keys(input).length) {
          throw new RequestError(400, 'Проверьте данные запроса.');
        }
        const pin = String(randomInt(1_000_000)).padStart(6, '0');
        const access = await workspaces.withWorkspace(branch, workspace => workspace.setWashStaffPin(employeeId, pin, requireContext,
          async (phone, verifyPending) => {
            const employeeKey = `${branch.id}:${employeeId}`;
            const text = staffSmsMessage(workspaces.staffSmsAlias(branch.id), phone, pin);
            const receipt = await washStaffSms.sendSms({
              branchId: branch.id, phone, text,
              beforeSend() {
                verifyPending();
                requestLimits.check('wash_staff_sms', {
                  employeeCooldown: employeeKey, accountCooldown: 'sms4b', employee: employeeKey, branch: branch.id, global: 'sms4b',
                });
              },
            });
            if (typeof receipt?.id !== 'string' || !receipt.id.trim()) {
              throw new RequestError(502, 'Нет подтверждения приёма SMS. Доступ сотрудника не изменён.', 'SMS4B_SEND_UNCERTAIN');
            }
            if (/^[A-Za-z0-9._-]{1,128}$/.test(receipt.id)) {
              console.info('staff_sms_accepted', JSON.stringify({ branchId: branch.id, campaignId: receipt.id }));
            }
            return washStaffSms.deliveryStatus ? receipt.id : undefined;
          }));
        wakeNotificationStreams();
        return sendJson(response, 200, { ...access, smsAvailable: true, sent: true,
          ...(washStaffSms.deliveryStatus && { smsDeliveryPending: true }) });
      }
      if (Object.keys(input).some((key) => key !== 'pin')) throw new RequestError(400, 'Проверьте данные запроса.');
      const access = await workspaces.withWorkspace(branch, workspace => workspace.setWashStaffPin(employeeId, input.pin, requireContext));
      wakeNotificationStreams();
      return sendJson(response, 200, access);
    }
    if (workspaceUpdateStream) return sendNotificationStream(response, () => {
      const { branch: current } = requireContext();
      return workspaces.withWorkspace(current, (workspace) =>
        current.enterprise === 'wash' ? workspace.washRevision() : workspace.inspectionRevision());
    }, { event: 'workspace' });
    if (washStaffPhoto) {
      const orderId = decodeWashPhotoOrderId(washStaffPhoto[1]);
      return workspaces.withWorkspace(branch, (workspace) =>
        workspace.sendWashStaffOrderPhoto(response, context.employeeLinks[branchId], orderId, url.searchParams.get('v')));
    }
    if (washStaffRoute) {
      const snapshot = () => {
        const { context: live, branch: current } = requireContext();
        return workspaces.withWorkspace(current, (workspace) => workspace.washStaffSnapshot(live.employeeLinks[branchId]));
      };
      return tail === '/staff/stream'
        ? sendNotificationStream(response, snapshot, { event: 'workspace' })
        : sendJson(response, 200, await workspaces.withWorkspace(branch, (workspace) =>
          readWashStaffView(workspace, context.employeeLinks[branchId], url.searchParams)));
    }
    if (noticeStream) return sendNotificationStream(response, () => {
      const { context: live, branch: current } = requireContext();
      return workspaces.withWorkspace(current, (workspace) => workspace.notificationFeed({
        employeeId: live.employeeLinks[branchId], accountId: live.user.id, photoOnly: live.role === 'photo_staff',
        ...branchNoticeExtras(live, false),
      }));
    });
    if (!tail || tail.startsWith('/service-auth/') || tail.startsWith('/subscription')) return missing();
    const expectedRole = url.searchParams.get('offlineRole');
    if (tail === '/state' && expectedRole !== null && expectedRole !== context.role) {
      throw new RequestError(403, 'Доступ к филиалу изменился. Откройте рабочее пространство заново.', 'OFFLINE_ACCOUNT_CHANGED');
    }
    const transform = new URL(`/api${tail}${url.search}`, 'http://localhost');
    if (branch.enterprise === 'detailing' && transform.searchParams.get('enterprise') === 'detailing') {
      transform.searchParams.set('enterprise', 'service');
    }
    const mayViewFinancials = () => allowed(privileged, requireContext().context.role);
    const isBranchAdministrator = () => requireContext().context.role === 'administrator';
    const seniorPayrollAccess = (live = requireContext().context) => live.role === 'manager'
      ? new Set(identity.seniorPayrollEmployeeIds?.(live.tenant.id, branchId) ?? [])
      : null;
    const workspaceManagerIds = (live = requireContext().context) => new Set(identity.members(live.tenant.id)
      .filter((member) => member.role === 'manager' && member.status === 'active' && member.branchIds.includes(branchId))
      .map((member) => member.employeeLinks[branchId]).filter(Boolean));
    function branchMotivationAccess() {
      const { context: live, access } = requireContext();
      const administrator = live.role === 'administrator';
      const protectedIds = new Set(identity.seniorPayrollEmployeeIds(live.tenant.id, branchId));
      if (administrator) {
        for (const member of identity.members(live.tenant.id)) {
          if (member.role === 'administrator' && member.employeeLinks[branchId]) protectedIds.add(member.employeeLinks[branchId]);
        }
      }
      return { administrator, protectedIds, canWrite: access.canWrite, ownEmployeeId: live.employeeLinks[branchId] ?? null };
    }
    const requireServiceSession = () => {
      const live = requireContext().context;
      const session = identity.session(request, 'tenant', { includeFingerprint: true });
      if (!session) throw new RequestError(401, 'Войдите в сервис.');
      const editScope = `${branchId}:${live.user.id}:${session.sessionFingerprint}:`;
      return { account: live.user, editScope, expires: Date.parse(session.expiresAt),
        canCoordinateServiceShift: live.role !== 'receptionist',
        canEditClosedOrders: allowed(privileged, live.role), canUseMessenger: allowed(messengerRoles, live.role),
        canManageMessengers: allowed(privileged, live.role), canUseTelephony: allowed(messengerRoles, live.role),
        canManageTelephony: allowed(privileged, live.role) };
    };
    async function confirmOrderPassword(session, password) {
      if (!(await identity.verifyPassword(session.account.id, password, request))) {
        throw new RequestError(403, 'Проверьте пароль вашей учётной записи.');
      }
      const active = requireServiceSession();
      if (active.editScope !== session.editScope) throw new RequestError(401, 'Войдите в сервис повторно.');
      if (!active.canEditClosedOrders) throw new RequestError(403, 'Недостаточно прав для этого действия.');
      return active;
    }
    return workspaces.withWorkspace(branch, (workspace) => workspace.handle(request, response, transform, {
      tenant: true,
      terminalDeviceUrl: `/api/terminal-checkout/${context.tenant.slug}/${branch.id}/device`,
      branchPlugins: branchPluginAccess,
      demoDetailing,
      messengerChannels: messengerIntegrations.map(integration => integration.forScope({ tenantId: context.tenant.id, branchId: branch.id })),
      demoPayments: hasSandboxPayments ? {
        canView: allowed(privileged, context.role),
        canConfigure: context.role === 'owner',
        recoveryOnly: production,
        authorize(configure) {
          const { context: live, branch: current } = requireContext();
          if (!isDemoPaymentBranch(live.tenant, current)) return missing();
          requireRole(configure ? ['owner'] : privileged, live.role);
          return requireServiceSession();
        },
      } : undefined,
      requireServiceSession,
      seniorPayrollAccess,
      workspaceManagerIds,
      isWorkspaceManager: (employeeId) => workspaceManagerIds().has(employeeId),
      branchMotivationAccess: branchStaffMotivation ? branchMotivationAccess : undefined,
      limitMessengerAction: (action) => requestLimits.check(action, { user: context.user.id, branch: branch.id, company: context.tenant.id }),
      limitTelephonyAction: () => requestLimits.check('exolve_settings', { user: context.user.id, branch: branch.id, company: context.tenant.id }),
      limitTelephonyCall: () => requestLimits.check('telephony_outbound', { user: context.user.id, branch: branch.id, company: context.tenant.id }),
      telephonyOutboundAccounts() {
        const { context: live } = requireContext();
        return identity.members(live.tenant.id)
          .filter(({ status, role, branchIds }) => status === 'active' && allowed(messengerRoles, role) &&
            (role === 'owner' || branchIds.includes(branchId)) && (role !== 'receptionist' || branch.enterprise !== 'wash'))
          .map(({ id, name, email }) => ({ id, name: name || email }));
      },
      exolveLive: exolveLive?.forScope(branch.tenantId, branch.id),
      confirmOrderPassword,
      limitExternalLookup: () => requestLimits.check('dadata', { user: context.user.id, company: context.tenant.id, global: 'all' }),
      photoEmployeeId() {
        const live = requireContext().context;
        if (live.role !== 'photo_staff' && !(live.role === 'staff' && tail === '/photo-orders')) return undefined;
        return live.employeeLinks[branchId] ?? null;
      },
      get employeeId() { return requireContext().context.employeeLinks[branchId]; },
      get canViewFinancials() { return mayViewFinancials(); },
      notificationExtras: () => {
        const { context: live } = requireContext();
        return branchNoticeExtras(live, branch.enterprise === 'wash');
      },
      presentOrder(order) {
        if (mayViewFinancials()) return order;
        return order.enterprise === 'service' || isBranchAdministrator() ? withoutFinancialFields(order) : withoutWashCompensation(order);
      },
      presentDrafts(drafts) {
        return mayViewFinancials() ? drafts : drafts.map((draft) => ({ ...draft, form: withoutFinancialFields(draft.form) }));
      },
      checkWrite(pathname, method, input) {
        const { context: live } = requireContext();
        if (pathname === '/api/orders' && input.inspectionHandoff === true) requireRole(inspectionHandoffRoles, live.role);
        const editingClosed = method === 'PATCH' && pathname.startsWith('/api/orders/') && input.editToken;
        if (pathname === '/api/expenses' || editingClosed) requireRole(privileged, live.role);
        if (live.role === 'receptionist' && input.enterprise === 'wash') {
          throw new RequestError(403, 'Приёмщику доступен автосервис.');
        }
        if (live.role === 'administrator' || (input.enterprise === 'service' && !allowed(privileged, live.role))) {
          if (orderMoneyRoute.test(pathname) || input.payment != null) requireRole(privileged, live.role);
          for (const key of Object.keys(input)) {
            if (financialField.test(key)) delete input[key];
          }
          if (Array.isArray(input.items)) input.items = withoutFinancialFields(input.items);
        }
      },
      async authorizeOrderEdit(session, order, password) {
        return workspace.issueOrderEditGrant(await confirmOrderPassword(session, password), order);
      },
      presentState(state) {
        const { context: live } = requireContext();
        if (!allowed(privileged, live.role)) {
          state.expenses = [];
          if (state.inventory) state.inventory.supplierReturns = [];
          state.employeeShifts = [];
          state.employees = state.employees.map(({ id, name, position, dismissed }) => ({ id, name, position, dismissed }));
          state.staffGroups = [];
          state.employeePayouts = [];
          state.employeeMotivationAccruals = [];
          if (isBranchAdministrator()) {
            if (state.washCheckoutSettings) delete state.washCheckoutSettings.payment;
            return withoutFinancialFields(state);
          }
          if (state.enterprise === 'service') return withoutFinancialFields(state);
          state.orders = state.orders.map(withoutWashCompensation);
        }
        const seniorIds = seniorPayrollAccess(live);
        const workspaceManagers = allowed(privileged, live.role) ? workspaceManagerIds(live) : new Set();
        if (seniorIds || workspaceManagers.size) {
          const protectedSchemes = new Set();
          if (seniorIds) state.canManageSeniorPayroll = false;
          state.employees = state.employees.map((employee) => {
            const workspaceManaged = workspaceManagers.has(employee.id);
            if (!workspaceManaged && !(seniorIds && (seniorIds.has(employee.id) || isSeniorPayrollPosition(employee.position)))) return employee;
            if (employee.motivationId) protectedSchemes.add(employee.motivationId);
            return { ...employee, payrollRestricted: true, ...(workspaceManaged && { workspaceManaged }) };
          });
          state.staffGroups = state.staffGroups.map((group) => group.kind === 'motivation' && protectedSchemes.has(group.id)
            ? { ...group, payrollRestricted: true } : group);
        }
        return state;
      },
    }));
  }

  async function tenantRouteHandler(request, response, url, match) {
    const [, slug, tail = ''] = match;
    const method = request.method;
    const branchMatch = branchCrmRoute.exec(tail);
    if (branchMatch) {
      const inspection = matchDetailingInspectionDevice(branchMatch[2]);
      if (inspection) return inspectionDevice(request, response, url, slug, branchMatch[1], inspection);
      return tenantWorkspace(request, response, url, slug, branchMatch);
    }
    const context = currentTenant(request, slug);
    const company = context.tenant;
    if (isFormSubmission(method)) requestLimits.check('crm_forms', { user: context.user.id });
    if (tail === 'team-roster' && isGet(method)) {
      requireRole(memberEditors, context.role);
      return sendJson(response, 200, await workspaces.roster(company.id));
    }
    if (tail === 'staff-payroll') {
      requireRole(memberEditors, context.role);
      if (!['GET', 'POST'].includes(method)) return methodError();
      function payrollContext() {
        const live = currentTenant(request, slug);
        requireRole(memberEditors, live.role);
        const access = billing.access(live.tenant.id);
        if (live.tenant.status !== 'active' || !access.canRead || method === 'POST' && !access.canWrite) {
          throw new RequestError(403, 'Выплаты управляющим недоступны. Проверьте подписку.');
        }
        return { live, canRecord: access.canWrite };
      }
      function managerAssignments(tenantId) {
        const members = identity.members(tenantId).filter(({ status }) => status === 'active');
        const key = (branchId, employeeId) => `${branchId}:${employeeId}`;
        const linkCount = new Map();
        for (const { branchIds, employeeLinks } of members) {
          for (const branchId of new Set(branchIds)) {
            const employeeId = employeeLinks[branchId];
            if (!employeeId) continue;
            const id = key(branchId, employeeId);
            linkCount.set(id, (linkCount.get(id) ?? 0) + 1);
          }
        }
        return members.filter(({ role }) => role === 'manager').map(({ id: memberId, name, branchIds, employeeLinks }) => ({
          memberId, name, assignments: new Map(branchIds.map((branchId) => {
            const employeeId = employeeLinks[branchId] ?? null;
            return [branchId, { employeeId, conflict: Boolean(employeeId && linkCount.get(key(branchId, employeeId)) > 1) }];
          })),
        }));
      }
      if (isGet(method)) {
        const { live } = payrollContext();
        const managers = managerAssignments(live.tenant.id);
        const branches = workspaces.branches(live.tenant.id).filter(({ status }) => status === 'active');
        const now = new Date().toISOString();
        const byBranch = new Map();
        for (const branch of branches) {
          const employeeIds = managers.flatMap(({ assignments }) => {
            const assignment = assignments.get(branch.id);
            return assignment?.employeeId && !assignment.conflict ? [assignment.employeeId] : [];
          });
          if (!employeeIds.length) continue;
          payrollContext();
          const balances = await workspaces.withWorkspace(branch, (workspace) => workspace.teamPayrollBalances(employeeIds, now));
          byBranch.set(branch.id, new Map(balances.map((balance) => [balance.employeeId, balance])));
        }
        const { canRecord } = payrollContext();
        return sendJson(response, 200, { canRecord, managers: managers.map(({ memberId, name, assignments }) => ({
          memberId, name, branches: branches.filter(({ id }) => assignments.has(id)).map(({ id, name }) => {
            const { employeeId, conflict } = assignments.get(id);
            const balance = conflict ? null : byBranch.get(id)?.get(employeeId);
            return { branchId: id, branchName: name,
              ...(balance ?? { employeeId: null, accruedKopecks: 0, paidKopecks: 0, amountKopecks: 0 }) };
          }),
        })) });
      }
      const input = await requestBody(request, 2048);
      const { memberId, branchId, employeeId, expectedKopecks, amountKopecks, requestId } = input;
      const validId = (id) => typeof id === 'string' && /^[\w-]{1,100}$/.test(id);
      if (Object.keys(input).some((key) => !['memberId', 'branchId', 'employeeId', 'expectedKopecks', 'amountKopecks', 'requestId'].includes(key)) ||
          ![memberId, branchId, employeeId, requestId].every(validId)) {
        throw new RequestError(400, 'Проверьте сотрудника, филиал и сумму выплаты.');
      }
      const authorizeLink = () => {
        const { live } = payrollContext();
        const branch = workspaces.forUser(live.tenant.id, branchId, live);
        const manager = managerAssignments(live.tenant.id).find((row) => row.memberId === memberId);
        const assignment = manager?.assignments.get(branchId);
        if (!assignment || assignment.employeeId !== employeeId) {
          throw new RequestError(404, 'Карточка не связана с действующим управляющим в этом филиале.');
        }
        if (assignment.conflict) {
          throw new RequestError(409, 'Карточка связана с несколькими сотрудниками команды. Уточните связь перед выплатой.', 'STAFF_PAYROLL_LINK_CONFLICT');
        }
        return branch;
      };
      const branch = authorizeLink();
      const record = await workspaces.withWorkspace(branch, (workspace) =>
        workspace.settleTeamPayroll({ employeeId, expectedKopecks, amountKopecks, requestId },
          { id: context.user.id, name: context.user.name }, authorizeLink));
      return sendJson(response, 201, record);
    }
    if (tail === 'staff-schedule') {
      requireRole(memberEditors, context.role);
      if (!['GET', 'POST'].includes(method)) return methodError();
      const readId = (value) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
      const now = new Date();
      const query = new URLSearchParams(url.searchParams);
      if (!query.has('to')) {
        const monthEnd = new Date(`${dateKey.format(now).slice(0, 7)}-01T00:00:00Z`);
        monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0);
        query.set('to', monthEnd.toISOString().slice(0, 10));
      }
      const range = reportRange(query, now);
      if (Date.parse(range.to) - Date.parse(range.from) >= 366 * 86_400_000) {
        throw new RequestError(400, 'Выберите период не более 366 дней.');
      }

      const read = method === 'GET';
      const input = read ? { memberId: query.get('memberId'), branchId: query.get('branchId') } : await requestBody(request, 8192);
      const { memberId, branchId, employeeId, action } = input;
      if (![memberId, branchId].every(readId) || (read && (query.getAll('memberId').length !== 1 || query.getAll('branchId').length !== 1))) {
        throw new RequestError(400, 'Выберите сотрудника и филиал.');
      }
      if (!read) {
        const timeFields = ['startsAt', 'endsAt', 'note'];
        const revisionFields = ['shiftId', 'expectedStartsAt', 'expectedEndsAt'];
        const actionFields = new Map([
          ['schedule', timeFields], ['schedule-range', ['startDate', 'endDate', 'weekdays', 'startTime', 'endTime', 'note']],
          ['update', [...revisionFields, ...timeFields]], ['cancel', revisionFields], ['confirm', [...revisionFields, 'ruleId', 'rate']],
          ['accrual', ['ruleId', 'rate', 'quantity', 'note', 'requestId']],
        ]).get(action);
        if (!readId(employeeId) || !actionFields || Object.keys(input).some((key) =>
          !['memberId', 'branchId', 'employeeId', 'action', ...actionFields].includes(key)) ||
          (actionFields.includes('shiftId') && (!readId(input.shiftId) || typeof input.expectedStartsAt !== 'string' || typeof input.expectedEndsAt !== 'string')) ||
          (actionFields.includes('startsAt') && (typeof input.startsAt !== 'string' || typeof input.endsAt !== 'string')) ||
          (action === 'confirm' && ((input.ruleId != null) !== (input.rate != null) || (input.ruleId != null && !readId(input.ruleId)))) ||
          (action === 'accrual' && (!readId(input.ruleId) || !readId(input.requestId)))) {
          throw new RequestError(400, 'Проверьте данные смены или начисления.');
        }
      }

      const authorizeLink = () => {
        const live = currentTenant(request, slug);
        requireRole(memberEditors, live.role);
        const access = billing.access(live.tenant.id);
        if (live.tenant.status !== 'active' || (read ? !access.canRead : !access.canWrite)) {
          throw new RequestError(403, 'График управляющего недоступен. Проверьте подписку.');
        }
        const branch = workspaces.forUser(live.tenant.id, branchId, live);
        const members = identity.members(live.tenant.id).filter(({ status }) => status === 'active');
        const member = members.find(({ id, role }) => id === memberId && role === 'manager');
        const cardId = member?.employeeLinks[branchId];
        if (!cardId || !member.branchIds.includes(branchId) || (!read && cardId !== employeeId)) {
          throw new RequestError(404, 'Действующий управляющий не связан с этой карточкой в филиале.');
        }
        if (members.some((other) => other.id !== memberId && other.branchIds.includes(branchId) && other.employeeLinks[branchId] === cardId)) {
          throw new RequestError(409, 'Карточка связана с несколькими сотрудниками команды. Уточните связь перед изменением графика.',
            'STAFF_MOTIVATION_LINK_CONFLICT');
        }
        return { branch, cardId, canWrite: access.canWrite };
      };
      const { branch } = authorizeLink();
      const actor = { id: context.user.id, name: context.user.name };
      const schedule = await workspaces.withWorkspace(branch, (workspace) => {
        const { cardId, canWrite } = authorizeLink();
        const result = read ? workspace.teamSchedule(cardId, range, now) : workspace.postTeamSchedule(input, range, actor, authorizeLink);
        return { ...result, canWrite };
      });
      return sendJson(response, 200, schedule);
    }
    if (tail === 'staff-motivation') {
      requireRole(memberEditors, context.role);
      if (!['GET', 'PATCH', 'POST'].includes(method)) return methodError();
      const readId = (value) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
      const nullableId = (value) => value === null || readId(value);
      const editable = (member) => member.role === 'manager';
      const sharedLink = (members, member, branchId, employeeId) => members.some((other) =>
        other.id !== member.id && other.status === 'active' && other.branchIds.includes(branchId) && other.employeeLinks[branchId] === employeeId);
      function staffMember(memberId) {
        const live = currentTenant(request, slug);
        requireRole(memberEditors, live.role);
        const access = billing.access(live.tenant.id);
        if (live.tenant.status !== 'active' || (isGet(method) ? !access.canRead : !access.canWrite)) {
          throw new RequestError(403, 'Мотивация сотрудников недоступна. Проверьте подписку.');
        }
        const members = identity.members(live.tenant.id);
        const member = members.find(({ id, status }) => id === memberId && status === 'active');
        if (!member) throw new RequestError(404, 'Действующий сотрудник компании не найден.');
        return { live, member, members, canWrite: access.canWrite };
      }
      if (isGet(method)) {
        const [memberId, extraId] = url.searchParams.getAll('memberId');
        if (!readId(memberId) || extraId !== undefined) throw new RequestError(400, 'Выберите сотрудника компании.');
        const { member, members, canWrite } = staffMember(memberId);
        const linked = workspaces.branches(company.id).filter((branch) => branch.status === 'active' &&
          member.branchIds.includes(branch.id) && Object.hasOwn(member.employeeLinks, branch.id));
        const records = await Promise.all(linked.map((branch) => workspaces.withWorkspace(branch, (workspace) => {
          const employeeId = member.employeeLinks[branch.id];
          const record = workspace.memberMotivation(employeeId);
          const canAssign = canWrite && editable(member) && !sharedLink(members, member, branch.id, employeeId);
          return record && { branchId: branch.id, enterprise: branch.enterprise, canAssign, canEdit: canAssign, ...record };
        })));
        return sendJson(response, 200, { branches: records.filter(Boolean) });
      }
      const savingScheme = method === 'POST';
      const input = await requestBody(request, savingScheme ? 32 * 1024 : 2048);
      const { memberId, branchId, employeeId, motivationId, expectedMotivationId, schemeId, expectedSchemeRevision } = input;
      const fields = ['memberId', 'branchId', 'employeeId', 'expectedMotivationId', ...(savingScheme
        ? ['schemeId', 'expectedSchemeRevision', 'name', 'rules', 'compensation'] : ['motivationId'])];
      if (Object.keys(input).some((key) => !fields.includes(key)) || ![memberId, branchId, employeeId].every(readId) ||
          !nullableId(expectedMotivationId) || (!savingScheme && !nullableId(motivationId)) || (savingScheme && (
            !nullableId(schemeId) || (schemeId === null ? expectedSchemeRevision !== null
              : typeof expectedSchemeRevision !== 'string' || !/^[a-f\d]{64}$/.test(expectedSchemeRevision)) ||
            (Object.hasOwn(input, 'rules') && !Array.isArray(input.rules))))) {
        throw new RequestError(400, 'Проверьте сотрудника, филиал и программу мотивации.');
      }
      const linkedBranch = () => {
        const { live, member, members } = staffMember(memberId);
        const branch = workspaces.forUser(live.tenant.id, branchId, live);
        if (!member.branchIds.includes(branch.id) || member.employeeLinks[branch.id] !== employeeId) {
          throw new RequestError(404, 'Карточка сотрудника не связана с этой учётной записью в филиале.');
        }
        if (!editable(member)) {
          throw new RequestError(403, 'В рабочем пространстве владелец настраивает мотивацию управляющего.');
        }
        if (sharedLink(members, member, branch.id, employeeId)) {
          throw new RequestError(409, 'Карточка связана с несколькими сотрудниками команды. Уточните связь перед изменением мотивации.',
            'STAFF_MOTIVATION_LINK_CONFLICT');
        }
        return { branch, canEdit: editable(member) };
      };
      const { branch, canEdit } = linkedBranch();
      const actor = { id: context.user.id, name: context.user.name };
      const result = await workspaces.withWorkspace(branch, (workspace) => savingScheme
        ? workspace.saveMemberMotivationScheme(input, actor, linkedBranch)
        : workspace.saveMemberMotivation(employeeId, motivationId, expectedMotivationId, actor, linkedBranch));
      return sendJson(response, savingScheme && (schemeId === null || result.copied) ? 201 : 200,
        { branchId, enterprise: branch.enterprise, canAssign: true, canEdit, ...result });
    }
    if (tail === 'notifications/stream' && isGet(method)) {
      return sendNotificationStream(response, () => companyNotificationFeed(tenantNotificationExtras(currentTenant(request, slug))));
    }
    const inbox = workspaceNoticeRoute.exec('/' + tail);
    if (inbox && (method === 'PATCH' || (isGet(method) && !inbox[1]))) {
      const extras = tenantNotificationExtras(context);
      const current = companyNotificationFeed(extras);
      if (isGet(method)) return sendJson(response, 200, current);
      const selected = inbox[1] ? current.notices.filter(({ id }) => id === inbox[1]) : current.notices;
      if (inbox[1] && !selected.length) throw new RequestError(404, 'Уведомление не найдено.');
      const unread = selected.filter(({ readAt }) => !readAt).map(({ id }) => id);
      if (unread.length) {
        extras.announcements.markRead(unread, new Date().toISOString());
        wakeNotificationStreams();
      }
      return sendJson(response, 200, companyNotificationFeed(extras));
    }
    if (tail === 'support' || tail.startsWith('support/')) {
      if (method === 'POST' && supportMessageRoute.test(tail)) {
        requestLimits.check('support_message', { user: context.user.id, company: company.id });
      }
      const body = method === 'POST' ? await requestBody(request, supportBodyLimit(tail)) : {};
      const result = support.tenant({ tail, method, context: currentTenant(request, slug), body });
      if (result === undefined) return missing();
      if (result.attachment) return sendSupportAttachment(response, result.attachment);
      return sendJson(response, 200, result);
    }
    if (tail === 'finance/payroll/stream') {
      if (!isGet(method)) return methodError();
      return sendNotificationStream(response, () => {
        const live = currentTenant(request, slug);
        requireRole(['owner', 'manager'], live.role);
        if (live.tenant.status !== 'active' || !billing.access(live.tenant.id).canRead) {
          throw new RequestError(403, 'Финансовая сводка компании недоступна.');
        }
        const allowed = live.role === 'manager' ? new Set(live.branchIds) : undefined;
        return readOwnerWashPayoutRevision(workspaces, live.tenant.id, allowed);
      }, { event: 'payroll', intervalMs: 5_000 });
    }
    const branchReport = financeBranchReports.get(tail);
    if (tail === 'finance' || tail === 'finance/payouts' || tail === 'finance/accruals' || tail === 'finance/expenses' || branchReport) {
      if (!isGet(method)) return methodError();
      const managerSummary = tail === 'finance' && context.role === 'manager';
      requireRole(tail === 'finance' ? ['owner', 'manager'] : ['owner'], context.role);
      if (company.status !== 'active' || !billing.access(company.id).canRead) {
        throw new RequestError(403, 'Финансовая сводка компании недоступна.');
      }
      if (managerSummary) {
        const branches = new Set(workspaces.branches(company.id)
          .filter((branch) => branch.status === 'active' && context.branchIds.includes(branch.id))
          .map(({ id }) => id));
        return sendJson(response, 200, readOwnerFinance(workspaces, company.id, url.searchParams, new Date(), [], branches));
      }
      if (branchReport) return sendJson(response, 200, branchReport(workspaces, company.id, url.searchParams));
      const memberReports = {
        'finance/payouts': readOwnerPayoutJournal, 'finance/accruals': readOwnerAccrualJournal, 'finance/expenses': readOwnerExpenseJournal,
      };
      const report = memberReports[tail] ?? readOwnerFinance;
      return sendJson(response, 200, report(workspaces, company.id, url.searchParams, new Date(), identity.members(company.id)));
    }
    if (tail === 'billing' && isGet(method)) {
      requireRole(payers, context.role);
      return sendJson(response, 200, billing.customer(company.id));
    }
    const pdfMatch = customerInvoiceRoute.exec(tail);
    if (pdfMatch && isGet(method)) {
      requireRole(payers, context.role);
      const { invoice, seller } = findInvoice(billing, company, pdfMatch[1]);
      return sendInvoice(response, invoice, seller, company);
    }
    const documentMatch = customerDocumentRoute.exec(tail);
    if (documentMatch && isGet(method)) {
      requireRole(payers, context.role);
      return sendDocument(response, billing.document(company.id, documentMatch[1]));
    }
    const section = memberRoute.exec(tail);
    if (section) {
      requireRole(memberEditors, context.role);
      const [, name, item] = section;
      if (name === 'branches') {
        if (isGet(method) && !item) return sendJson(response, 200, workspaces.branches(company.id, { includeRequisites: true }));
        return methodError();
      }
      if (isGet(method) && !item) {
        return sendJson(response, 200, name === 'members' ? identity.members(company.id) : identity.invites(company.id));
      }
      if (name === 'members' && item && method === 'PATCH') {
        const body = await requestBody(request);
        requireRole(memberEditors, currentTenant(request, slug).role);
        return sendJson(response, 200, await updateMember(context.user.id, company.id, item, body));
      }
      if (name === 'invitations' && !item && method === 'POST') {
        const body = await requestBody(request);
        requireRole(memberEditors, currentTenant(request, slug).role);
        const { email, name: inviteeName, role, branchIds } = body;
        if (typeof role !== 'string' || !Object.hasOwn(teamInvitationRoles, role)) {
          throw new RequestError(400, 'Выберите роль «Управляющий», «Администратор» или «Приёмщик».');
        }
        if (!Array.isArray(branchIds) || !branchIds.length) throw new RequestError(400, 'Выберите хотя бы один филиал.');
        return sendJson(response, 201, await issueInvitation(context.user.id, company, { email, name: inviteeName, role, branchIds }, {
          captureName: true,
        }));
      }
      if (name === 'invitations' && item && method === 'DELETE') {
        return sendJson(response, 200, accessChanged(identity.revokeInvite(context.user.id, company.id, item) ?? { ok: true }));
      }
    }
    return missing();
  }

  return async function handle(request, response, url, { adminOnly = false } = {}) {
    const { pathname } = url;
    const method = request.method;
    const requiredRealm = adminOrigin ? (adminOnly ? 'platform' : 'tenant') : undefined;
    const device = terminalDeviceRoute.exec(pathname);
    if (device && !adminOnly && branchPlugins) {
      if (method !== 'POST') return methodError();
      const token = terminalDeviceToken(request.headers.authorization);
      if (!token) throw new RequestError(401, 'Кассовое рабочее место не подключено.', 'TERMINAL_DEVICE_UNAUTHORIZED');
      const [, slug, branchId] = device;
      const company = identity.organizationByReservedSlug(slug);
      const branch = company && workspaces.branches(company.id).find(({ id }) => id === branchId);
      if (!branch || !existsSync(workspaces.pathFor(branch))) return missing();
      requestLimits.check('terminal_device', { branch: branch.id });
      const input = await requestBody(request, 8192);
      const result = await workspaces.withWorkspace(branch, (workspace) =>
        workspace.terminalDevice(token, request.headers['x-solve-terminal-device'], input));
      return sendJson(response, 200, result);
    }
    if (pathname === '/api/tenant/password/start' && method === 'POST') {
      const { email, realm } = await requestBody(request);
      if (requiredRealm === 'tenant' && realm === 'platform') return missing();
      const resetRealm = adminOnly || realm === 'platform' ? 'platform' : 'tenant';
      const reset = identity.startPasswordReset(request, { email, realm: resetRealm });
      sendJson(response, 200, { ok: true });
      const linkOrigin = resetRealm === 'platform' ? adminOrigin ?? origin : crmOrigin;
      if (reset && deliver && linkOrigin) {
        void deliver({
          recipient: reset.email,
          subject: 'Восстановление пароля SOLVE',
          text: `Установите новый пароль в течение 30 минут: ${new URL(reset.link, linkOrigin).href}`,
        }).catch(() => console.error('Password recovery email failed'));
      }
      return;
    }
    if (pathname === '/api/tenant/password/finish' && method === 'POST') {
      return sendJson(response, 200, await identity.finishPasswordReset(request, await requestBody(request), { requiredRealm }));
    }
    if (pathname.startsWith('/api/platform/')) return platformRoute(request, response, url);
    if (pathname === '/api/tenant/session' && isGet(method)) {
      return sendJson(response, 200, tenantSession(request, url.searchParams.get('slug'), url.searchParams.get('branch')));
    }
    if (pathname === '/api/tenant/session/stream' && isGet(method)) {
      const slug = url.searchParams.get('slug');
      const branchId = url.searchParams.get('branch');
      return sendNotificationStream(response, () => tenantSession(request, slug, branchId), {
        event: 'session', intervalMs: 5_000, closeWhen: ({ status }) => status === 'signed_out',
      });
    }
    if (pathname === '/api/tenant/login' && method === 'POST') {
      const body = await requestBody(request);
      const result = await identity.login(request, response, 'tenant', body);
      // Resolve on the next request after the browser has installed the cookie.
      return sendJson(response, 200, result);
    }
    if (pathname === '/api/tenant/logout' && method === 'POST') {
      await identity.logout(request, response, 'tenant');
      return sendJson(response, 200, accessChanged({ user: null }));
    }
    if (pathname === '/api/tenant/invitations/details' && method === 'POST') {
      const { token } = await requestBody(request, 4096);
      return sendJson(response, 200, identity.invitationDetails(request, token, requiredRealm));
    }
    if (pathname === '/api/tenant/invitations/accept' && method === 'POST') {
      const accepted = await identity.acceptInvite(request, response, await requestBody(request), {
        requiredRealm,
        beforeMembership({ tenantId, email, branchIds, employeeLinks, role }) {
          try {
            validateAssignments(tenantId, branchIds, employeeLinks, role);
          } catch (error) {
            if (!(error instanceof RequestError) || error.status !== 400) throw error;
            if (error.code === 'ADMINISTRATOR_SINGLE_BRANCH_REQUIRED') {
              throw new RequestError(400, 'В приглашении администратора должен быть один филиал. Попросите владельца отправить новое приглашение.', 'INVITE_ASSIGNMENT_UNAVAILABLE');
            }
            throw new RequestError(400, 'Филиал или карточка сотрудника из приглашения стали недоступны. Попросите администратора компании обновить доступ.', 'INVITE_ASSIGNMENT_UNAVAILABLE');
          }
          assertSeat(tenantId, email);
        },
      });
      return sendJson(response, 200, accessChanged(accepted));
    }
    const tenant = tenantRoute.exec(pathname);
    if (tenant) return tenantRouteHandler(request, response, url, tenant);
    return missing();
  };
}
