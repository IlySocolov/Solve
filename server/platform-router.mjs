import { randomInt } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isBranchPluginKey, supportsBranchPluginNotifications } from '../shared/branch-plugins.mjs';
import { dashboardSources } from '../shared/dashboard.mjs';
import { dateKey, payoutAccruals } from '../shared/payout-accruals.mjs';
import { supportsVehicleInspection } from '../shared/detailing-intake.mjs';
import { readLegacyBranchPluginProviders } from './branch-plugin-providers.mjs';
import { dashboardStatusInput } from './branch-dashboard.mjs';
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
import { readOwnerFinance, readOwnerWashPayoutRevision, reportBranchScope, reportPagination, reportRange } from './owner-finance.mjs';
import { readOwnerPayoutJournal } from './owner-payout-journal.mjs';
import { readOwnerAccrualJournal } from './owner-accrual-journal.mjs';
import { readOwnerExpenseDetail, readOwnerOrderDetail } from './owner-finance-details.mjs';
import { readOwnerExpenseJournal, readOwnerIncomeJournal, readOwnerRefundJournal } from './owner-finance-journal.mjs';
import { assignedPayrollBranches, personalPayrollScope, subordinatePayrollCards, subordinatePayrollScope, supervisesPayrollMember } from './workspace-payroll-access.mjs';
import { terminalDeviceToken } from './branch-terminal-connection.mjs';
import { sberCallbackPath } from './sber-connection.mjs';
import { branchEnterprise, canUseBranch, canUseWashStaffBranch } from './workspaces.mjs';
import { decodeWashPhotoOrderId, washStaffOrderPhotoRoute } from './wash-vehicle-photo.mjs';
import { readWashStaffView } from './wash-staff-router.mjs';
import { companyAssignableRoles, isCompanyRoleBranchEligible, teamInvitationRoles } from '../shared/team-invitation.mjs';
import { tenantInvitationMail } from './tenant-invitation-mail.mjs';

const privileged = ['owner', 'manager'];
const branchOperationsRoles = [...privileged, 'administrator'];
const inspectionHandoffRoles = [...branchOperationsRoles, 'receptionist'];
const messengerRoles = branchOperationsRoles;
const payers = ['owner', 'accountant'];
const companyEditors = ['owner', 'support'];
const memberEditors = ['owner'];
const personalPayrollRoles = ['manager', 'administrator', 'receptionist'];
const workspacePayrollId = /^[\w-]{1,100}$/;
const financeBranchReports = new Map([
  ['finance/income', (workspaces, tenantId, query, scope) => readOwnerIncomeJournal(workspaces, tenantId, query, undefined, scope)],
  ['finance/refunds', (workspaces, tenantId, query, scope) => readOwnerRefundJournal(workspaces, tenantId, query, undefined, scope)],
  ['finance/order-detail', readOwnerOrderDetail],
  ['finance/expense-detail', readOwnerExpenseDetail],
]);
const platformSupportReaders = ['owner', 'support', 'viewer'];
const photoRoutes = /^\/orders\/[\w-]+\/photos(?:\/[\w-]+)?$/;
const photoNoticeRoute = /^\/assignment-notices\/[\w-]+$/;
const orderMoneyRoute = /^\/api\/orders\/[\w-]+\/(?:payments|refunds)$/;
const receptionRestrictedRoute = /^\/(?:dashboard|marketing|messengers|telephony|website-leads|inventory|employees|employee-shifts|staff-groups|staff-motivation|employee-payouts|expenses|finance|plugins|branch-plugins|terminal-checkout|workplaces|enterprise-profile|staff-access|demo-payments|catalog|orders\/[\w-]+\/(?:payments|refunds|sbp-checkout|terminal-checkout|stock-issue))(?:\/|$)/;
const financialField = /(?:cost|profit|margin|compensation|pieceworkAccrued|motivation(?:Accruals|Snapshots))|^(?:payments|refunds|voidedPayments|rateOverrides|purchasePriceKopecks)$/i;
const payrollField = /(?:payroll|salary|compensation|piecework|motivation|rateOverrides)/i;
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
const workspaceOwnerOnly = /^\/api\/(?:employee-shifts|staff-groups|employee-payouts|enterprise-profile|employees\/[^/]+\/documents|catalog|inventory\/warehouses)(?:\/|$)/;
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

function withoutFinancialFields(value, hiddenFields = financialField) {
  if (Array.isArray(value)) return value.map((field) => withoutFinancialFields(field, hiddenFields));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !hiddenFields.test(key))
    .map(([key, field]) => [key, withoutFinancialFields(field, hiddenFields)]));
}

function withoutWashCompensation({ motivationSnapshots, motivationAccruals, ...order }) {
  return order;
}

function withoutOrderPayroll(order, hiddenFields = payrollField) {
  const view = withoutFinancialFields(order, hiddenFields);
  if (Array.isArray(view?.detailPerformers)) {
    view.detailPerformers = view.detailPerformers.map(({ employeeId, payMode }) => ({
      employeeId, percent: 0, ...(payMode && { payMode }),
    }));
  }
  return view;
}

function scopedOrderPayroll(order, eligible) {
  const allowedPayroll = ({ employeeId }) => eligible.has(employeeId);
  return {
    ...order,
    ...(Array.isArray(order.items) && { items: order.items.map((item) =>
      eligible.has(item.employeeId || order.employeeId) ? item : withoutFinancialFields(item, payrollField)) }),
    ...(Array.isArray(order.detailPerformers) && { detailPerformers: order.detailPerformers.map((member) =>
      allowedPayroll(member) ? member : { employeeId: member.employeeId, percent: 0 }) }),
    ...(Array.isArray(order.motivationSnapshots) && { motivationSnapshots: order.motivationSnapshots.map((snapshot) =>
      ({ ...snapshot, participants: (snapshot.participants ?? []).filter(allowedPayroll) })) }),
    ...(Array.isArray(order.motivationAccruals) && { motivationAccruals: order.motivationAccruals.filter(allowedPayroll) }),
  };
}

function payrollTotalsByDay({ orders, employeeMotivationAccruals }) {
  const totals = new Map();
  for (const { stamp, amount } of payoutAccruals(orders, { monthly: employeeMotivationAccruals })) {
    const date = dateKey.format(stamp);
    totals.set(date, (totals.get(date) ?? 0) + Math.round(amount * 100));
  }
  return Array.from(totals, ([date, kopecks]) => ({ date, amount: kopecks / 100 }));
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
  automaticWashPayrollOnly = new Set(),
  clientIp = (request) => request.socket.remoteAddress, secureCookies = production,
  messengerIntegrations = [avito?.messenger].filter(Boolean),
  pluginProviderStates = (tenant, branch) => workspaces.withWorkspace(branch, (workspace) =>
    workspace.branchPluginProviderStates?.({ emulator: !production && isDemoPaymentBranch(tenant, branch) }) ??
    readLegacyBranchPluginProviders(workspaces.pathFor(branch), {
      demoPayments: !production && isDemoPaymentBranch(tenant, branch),
    })),
}) {
  const inspectionDevice = createDetailingInspectionRouter({ workspaces, identity, billing, requestLimits, clientIp, secureCookies });
  const usesAutomaticWashPayrollOnly = (branch) => branch.enterprise === 'wash' && automaticWashPayrollOnly.has(branch.id);

  function requireManualWashPayroll(branch) {
    if (usesAutomaticWashPayrollOnly(branch)) {
      throw new RequestError(403, 'Ручная фиксация выплат в этом филиале отключена.', 'WASH_MANUAL_PAYROLL_DISABLED');
    }
  }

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
      if (branchStaffMotivation) requireRole(privileged, context.role);
      if (workspaceUpdateStream && branch.enterprise === 'wash') requireRole(branchOperationsRoles, context.role);
      if (context.role === 'receptionist' && receptionRestrictedRoute.test(tail ?? '')) {
        requireRole(branchOperationsRoles, context.role);
      }
      if (context.role === 'administrator' && workplaceSettings && method === 'PUT') requireRole(privileged, context.role);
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
        if (workspaceOwnerOnly.test(`/api${tail}`)) requireRole(privileged, context.role);
        if (tail?.endsWith('/edit-access') || tail?.startsWith('/inventory/') ||
            (method === 'DELETE' && /^\/(?:clients|organizations)\/[\w-]+$/.test(tail ?? ''))) {
          requireRole(branchOperationsRoles, context.role);
        }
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
        return { actorId: live.user.id, canWrite: access.canWrite && live.role !== 'administrator' };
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
      requireRole(branchOperationsRoles, context.role);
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
    function requireAvailableBranchPlugin(key, providers) {
      const { live, current, scope } = pluginContext();
      const states = operationProviderStates(key, live, current, providers);
      const plugin = branchPlugins.list(scope, states).plugins.find((entry) => entry.key === key);
      if (!plugin?.available) throw new RequestError(403, 'Плагин недоступен для этого филиала.', 'BRANCH_PLUGIN_UNAVAILABLE');
      return plugin;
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
      requireAvailable: requireAvailableBranchPlugin,
      requireEnabled(key, providers) {
        const plugin = requireAvailableBranchPlugin(key, providers);
        if (!plugin.enabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED');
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
      branchPluginAccess?.requireEnabled('messenger');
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
      branchPluginAccess?.requireEnabled('messenger');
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
    const dashboardStream = tail === '/dashboard/stream';
    if (branchPlugins && (tail === '/dashboard' || dashboardStream)) {
      if (!isGet(method) && (dashboardStream || method !== 'PATCH')) return methodError();
      function authorizeDashboard(source) {
        const { live, current, scope } = pluginContext();
        requireRole(messengerRoles, live.role);
        branchPlugins.requireNewOperation(scope, 'dashboard');
        const plugins = branchPlugins.list(scope, communicationProviderStates(live.tenant, current)).plugins;
        const sources = dashboardSources.filter(key => plugins.some(plugin => plugin.key === key && plugin.enabled));
        if (source && !sources.includes(source)) {
          throw new RequestError(403, 'Источник карточки недоступен в этом филиале.', 'DASHBOARD_SOURCE_DISABLED');
        }
        return { current, scope, sources, actorId: live.user.id };
      }
      const readDashboard = () => {
        const { current, sources } = authorizeDashboard();
        return workspaces.withWorkspace(current, workspace => ({ items: workspace.dashboard().list(sources) }));
      };
      const wakeKey = `dashboard:${context.tenant.id}:${branch.id}`;
      if (dashboardStream) return sendNotificationStream(response, readDashboard, { event: 'dashboard', wakeKey });
      if (isGet(method)) return sendJson(response, 200, await readDashboard());

      authorizeDashboard();
      const input = dashboardStatusInput(await requestBody(request, 4096));
      const authorizeSource = () => authorizeDashboard(input.source);
      const { current: writingBranch, scope } = authorizeSource();
      const item = await workspaces.withWorkspace(writingBranch, async workspace => {
        const dashboard = workspace.dashboard();
        let summary;
        if (input.status !== null && !dashboard.get(input.source, input.itemId)) {
          if (input.source === 'website_leads') {
            if (!websiteLeads) return missing();
            const lead = websiteLeads.get(scope, input.itemId);
            summary = { title: lead.name || lead.phone || lead.email, detail: lead.message || lead.sourceName, sourceCreatedAt: lead.createdAt };
          } else if (input.source === 'telephony') {
            summary = await workspace.dashboardCall(input, { demoDetailing });
            if (!summary) throw new RequestError(409, 'Обновите журнал звонков и повторите.', 'DASHBOARD_CALL_REFRESH');
          } else {
            const channels = messengerIntegrations.map(integration => integration.forScope(scope));
            const channel = channels.find(entry => (!input.provider || entry.provider === input.provider) && entry.owns(input.itemId));
            if (channel?.readLimit) requestLimits.check(channel.readLimit, { user: context.user.id, branch: scope.branchId, company: scope.tenantId });
            const demoScope = demoDetailing ? requireServiceSession().editScope : undefined;
            const conversation = channel ? await channel.contactConversation?.(input.itemId, authorizeSource)
              : workspace.dashboardConversation(input.itemId, demoScope);
            if (!conversation || (input.provider && conversation.provider !== input.provider)) {
              throw new RequestError(404, 'Переписка не найдена.');
            }
            summary = { provider: conversation.provider, title: conversation.name, detail: conversation.preview,
              sourceCreatedAt: conversation.lastMessageAt || conversation.updatedAt };
          }
        }
        const { actorId } = authorizeSource();
        return dashboard.change(input, summary, actorId);
      });
      wakeNotificationStreams(wakeKey);
      return sendJson(response, 200, { item });
    }
    function authorizeWebsiteLeads(settings) {
      const { live, scope } = pluginContext();
      requireRole(settings ? privileged : messengerRoles, live.role);
      if (settings) branchPluginAccess.requireEnabled('website_leads');
      else branchPluginAccess.requireAvailable('website_leads');
      return { scope, actorId: live.user.id };
    }
    const websiteWebhookSettings = websiteLeads && branchPluginAccess && websiteWebhookSettingsRoute.exec(tail ?? '');
    if (websiteWebhookSettings) {
      const [, id, rotation] = websiteWebhookSettings;
      const methodAllowed = id && !rotation ? method === 'PATCH' : method === 'POST';
      if (!methodAllowed) return methodError();
      const { scope } = authorizeWebsiteLeads(true);
      if (rotation) return sendJson(response, 200, websiteLeads.rotateWebhookKey(scope, id));
      const input = await requestBody(request, 4096);
      const { scope: currentScope } = authorizeWebsiteLeads(true);
      if (id) return sendJson(response, 200, websiteLeads.updateWebhook(currentScope, id, input));
      return sendJson(response, 201, websiteLeads.createWebhook(currentScope, input));
    }
    const websiteMatch = websiteLeads && branchPluginAccess && websiteLeadsRoute.exec(tail ?? '');
    if (websiteMatch) {
      const [, action] = websiteMatch;
      if (production && action === 'test') return missing();
      const key = 'website_leads';
      const settings = action === 'settings' || action === 'settings/form-key' || action === 'test';
      const { scope } = authorizeWebsiteLeads(settings);
      if (isGet(method) && !action) return sendJson(response, 200, websiteLeads.list(scope, { before: url.searchParams.get('before') }));
      if (isGet(method) && action === 'settings') return sendJson(response, 200, websiteLeads.settings(scope));
      if (isGet(method) && !settings) return sendJson(response, 200, websiteLeads.details(scope, action));
      if (!(method === 'PATCH' && (action === 'settings' || !settings && action)) &&
          !(method === 'POST' && ['settings/form-key', 'test'].includes(action))) return methodError();
      if (action === 'settings/form-key') return sendJson(response, 200, websiteLeads.rotateFormKey(scope));
      const input = await requestBody(request, 4096);
      const { scope: currentScope, actorId } = authorizeWebsiteLeads(settings);
      if (action === 'settings') return sendJson(response, 200, websiteLeads.saveSettings(currentScope, input));
      if (action === 'test') {
        branchPluginAccess.requireNewOperation(key);
        return sendJson(response, 200, websiteLeads.testSubmit(currentScope, { input }));
      }
      return sendJson(response, 200, websiteLeads.update(currentScope, action, input, actorId));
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
            const text = staffSmsMessage(phone, pin);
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
    const manualWashPayrollDisabled = usesAutomaticWashPayrollOnly(branch);
    const mayViewFinancials = () => allowed(branchOperationsRoles, requireContext().context.role);
    const mayViewPayroll = () => allowed(privileged, requireContext().context.role);
    function payrollEmployeeIds(workspace, live, members = identity.members(live.tenant.id)) {
      return new Set(subordinatePayrollCards(workspace.branchPayrollCards({ includeDismissed: true }),
        members, branchId, live.user.id).map(({ employeeId }) => employeeId));
    }
    function presentOrder(workspace, order, live = requireContext().context) {
      if (live.role === 'manager') return scopedOrderPayroll(order, payrollEmployeeIds(workspace, live));
      if (live.role === 'administrator') return withoutOrderPayroll(order);
      if (live.role === 'owner') return order;
      return order.enterprise === 'service' ? withoutOrderPayroll(order, financialField) : withoutWashCompensation(order);
    }
    function seniorPayrollAccess(workspace, live = requireContext().context) {
      if (live.role !== 'manager') return null;
      const members = identity.members(live.tenant.id);
      const eligible = payrollEmployeeIds(workspace, live, members);
      return new Set(members.map((member) => member.employeeLinks[branchId])
        .filter((employeeId) => employeeId && !eligible.has(employeeId)));
    }
    const workspaceManagerIds = (live = requireContext().context) => new Set(identity.members(live.tenant.id)
      .filter((member) => member.role === 'manager' && member.status === 'active' && member.branchIds.includes(branchId))
      .map((member) => member.employeeLinks[branchId]).filter(Boolean));
    function branchMotivationAccess(workspace) {
      const { context: live, access } = requireContext();
      const administrator = live.role === 'administrator';
      const protectedIds = seniorPayrollAccess(workspace, live) ?? new Set(identity.seniorPayrollEmployeeIds(live.tenant.id, branchId));
      if (administrator) {
        for (const member of identity.members(live.tenant.id)) {
          if (member.role === 'administrator' && member.employeeLinks[branchId]) protectedIds.add(member.employeeLinks[branchId]);
        }
      }
      return { administrator, protectedIds, canWrite: access.canWrite, ownEmployeeId: live.employeeLinks[branchId] ?? null };
    }
    function requireServiceSession() {
      const live = requireContext().context;
      const session = identity.session(request, 'tenant', { includeFingerprint: true });
      if (!session) throw new RequestError(401, 'Войдите в сервис.');
      const editScope = `${branchId}:${live.user.id}:${session.sessionFingerprint}:`;
      return { account: live.user, editScope, expires: Date.parse(session.expiresAt),
        canCoordinateServiceShift: live.role !== 'receptionist',
        canEditClosedOrders: allowed(branchOperationsRoles, live.role), canUseMessenger: allowed(messengerRoles, live.role),
        canManageMessengers: allowed(privileged, live.role), canUseTelephony: allowed(messengerRoles, live.role),
        canManageTelephony: allowed(privileged, live.role) };
    }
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
        canView: allowed(branchOperationsRoles, context.role),
        canConfigure: context.role === 'owner',
        recoveryOnly: production,
        authorize(configure) {
          const { context: live, branch: current } = requireContext();
          if (!isDemoPaymentBranch(live.tenant, current)) return missing();
          requireRole(configure ? ['owner'] : branchOperationsRoles, live.role);
          return requireServiceSession();
        },
      } : undefined,
      requireServiceSession,
      seniorPayrollAccess: () => seniorPayrollAccess(workspace),
      workspaceManagerIds,
      isWorkspaceManager: (employeeId) => workspaceManagerIds().has(employeeId),
      verifyBranchPayrollEmployee(employeeId) {
        const live = requireContext().context;
        if (employeeId && live.role === 'manager' && !payrollEmployeeIds(workspace, live).has(employeeId)) {
          throw new RequestError(403, 'У вас нет доступа к кадровым данным этого сотрудника.');
        }
      },
      branchMotivationAccess: branchStaffMotivation ? () => branchMotivationAccess(workspace) : undefined,
      limitMessengerAction: (action) => requestLimits.check(action, { user: context.user.id, branch: branch.id, company: context.tenant.id }),
      limitTelephonyAction: () => requestLimits.check('exolve_settings', { user: context.user.id, branch: branch.id, company: context.tenant.id }),
      limitTelephonyCall: () => requestLimits.check('telephony_outbound', { user: context.user.id, branch: branch.id, company: context.tenant.id }),
      telephonyOutboundAccounts() {
        const { context: live } = requireContext();
        return identity.members(live.tenant.id)
          .filter(({ status, role, branchIds }) => status === 'active' && allowed(messengerRoles, role) &&
            (role === 'owner' || branchIds.includes(branchId)))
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
      get canViewPayroll() { return mayViewPayroll(); },
      notificationExtras: () => {
        const { context: live } = requireContext();
        return branchNoticeExtras(live, branch.enterprise === 'wash');
      },
      presentOrder: (order) => presentOrder(workspace, order),
      presentOrderHistory(history) {
        return requireContext().context.role === 'owner' ? history : withoutFinancialFields(history, payrollField);
      },
      presentDrafts(drafts) {
        const live = requireContext().context;
        if (live.role === 'owner') return drafts;
        if (live.role === 'manager') {
          const eligible = payrollEmployeeIds(workspace, live);
          return drafts.map((draft) => ({ ...draft, form: scopedOrderPayroll(draft.form, eligible) }));
        }
        return drafts.map((draft) => ({
          ...draft, form: withoutOrderPayroll(draft.form, live.role === 'administrator' ? payrollField : financialField),
        }));
      },
      presentEmployee(record) {
        const live = requireContext().context;
        return live.role === 'manager' && !payrollEmployeeIds(workspace, live).has(record.id)
          ? withoutFinancialFields(record, payrollField) : record;
      },
      checkWrite(pathname, method, input) {
        const { context: live } = requireContext();
        if (method === 'POST' && (pathname === '/api/employee-payouts' || pathname === '/api/employee-payouts/settle')) {
          requireManualWashPayroll(branch);
        }
        if (pathname === '/api/orders' && input.inspectionHandoff === true) requireRole(inspectionHandoffRoles, live.role);
        const editingClosed = method === 'PATCH' && pathname.startsWith('/api/orders/') && input.editToken;
        if (pathname === '/api/expenses' || editingClosed) requireRole(branchOperationsRoles, live.role);
        if (live.role === 'receptionist' && input.enterprise === 'wash') {
          throw new RequestError(403, 'Приёмщику доступен автосервис.');
        }
        if (!allowed(privileged, live.role)) {
          if (orderMoneyRoute.test(pathname) || input.payment != null) requireRole(branchOperationsRoles, live.role);
          const hiddenFields = live.role === 'administrator' ? payrollField : financialField;
          for (const key of Object.keys(input)) {
            if (hiddenFields.test(key)) delete input[key];
          }
          if (Array.isArray(input.items)) input.items = withoutFinancialFields(input.items, hiddenFields);
        }
      },
      async authorizeOrderEdit(session, order, password) {
        return workspace.issueOrderEditGrant(await confirmOrderPassword(session, password), order);
      },
      presentState(state) {
        const { context: live } = requireContext();
        if (manualWashPayrollDisabled) state.manualWashPayrollDisabled = true;
        const members = identity.members(live.tenant.id);
        const linkedAccounts = new Set(members
          .filter((member) => member.status === 'active' && inspectionHandoffRoles.includes(member.role))
          .map((member) => member.employeeLinks[branchId]).filter(Boolean));
        if (linkedAccounts.size) state.employees = state.employees.map((employee) => linkedAccounts.has(employee.id)
          ? { ...employee, workforceAccount: true } : employee);
        if (!allowed(privileged, live.role)) {
          if (live.role === 'administrator') {
            if (state.enterprise === 'wash') state.payrollTotalsByDay = payrollTotalsByDay(state);
            state.employeeShifts = [];
            state.staffGroups = [];
            state.employeePayouts = [];
            state.employeeMotivationAccruals = [];
            state.employees = withoutFinancialFields(state.employees, payrollField);
            state.orders = state.orders.map((order) => presentOrder(workspace, order, live));
            if (state.washCheckoutSettings) state.washCheckoutSettings = withoutFinancialFields(state.washCheckoutSettings, payrollField);
            return state;
          }
          state.expenses = [];
          if (live.role === 'receptionist') {
            delete state.branchPlugins;
            delete state.inventory;
            const assignedEmployees = new Set(state.orders.flatMap(({ employeeId, detailPerformers, items }) => [
              employeeId, ...(detailPerformers ?? []).map((member) => member.employeeId), ...(items ?? []).map((item) => item.employeeId),
            ]));
            state.employees = state.employees.filter(({ id }) => assignedEmployees.has(id));
          } else if (state.inventory) state.inventory.supplierReturns = [];
          state.employeeShifts = [];
          state.employees = state.employees.map(({ id, name, position, dismissed, workforceAccount }) => ({
            id, name, position, dismissed, ...(workforceAccount && { workforceAccount }),
          }));
          state.staffGroups = [];
          state.employeePayouts = [];
          state.employeeMotivationAccruals = [];
          state.orders = state.orders.map((order) => presentOrder(workspace, order, live));
          if (state.enterprise === 'service') return withoutFinancialFields(state);
        }
        const restrictSenior = live.role === 'manager';
        const workspaceManagers = allowed(privileged, live.role) ? workspaceManagerIds(live) : new Set();
        if (restrictSenior || workspaceManagers.size) {
          const protectedSchemes = new Set();
          if (restrictSenior) state.canManageSeniorPayroll = false;
          const eligible = restrictSenior && payrollEmployeeIds(workspace, live, members);
          const visibleSchemes = new Set();
          state.employees = state.employees.map((employee) => {
            const workspaceManaged = workspaceManagers.has(employee.id);
            if (!workspaceManaged && (!eligible || eligible.has(employee.id))) {
              if (employee.motivationId) visibleSchemes.add(employee.motivationId);
              return employee;
            }
            if (employee.motivationId) protectedSchemes.add(employee.motivationId);
            const record = eligible ? withoutFinancialFields(employee, payrollField) : employee;
            return { ...record, payrollRestricted: true, ...(workspaceManaged && { workspaceManaged }) };
          });
          if (eligible) {
            const visible = ({ employeeId }) => eligible.has(employeeId);
            if (state.enterprise === 'wash') state.payrollTotalsByDay = payrollTotalsByDay(state);
            state.orders = state.orders.map((order) => scopedOrderPayroll(order, eligible));
            state.employeePayouts = state.employeePayouts.filter(visible);
            state.employeeMotivationAccruals = state.employeeMotivationAccruals.filter(visible);
            state.employeePayrollBalances = state.employeePayrollBalances?.filter(visible);
            if (state.employeeShifts) state.employeeShifts = state.employeeShifts.filter(visible);
          }
          state.staffGroups = state.staffGroups.map((group) => group.kind === 'motivation' && protectedSchemes.has(group.id)
            ? eligible && !visibleSchemes.has(group.id)
              ? { id: group.id, kind: group.kind, name: group.name, rules: [], compensation: null, payrollRestricted: true }
              : { ...group, payrollRestricted: true }
            : group);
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
    if (tail === 'staff-payroll' && context.role === 'manager') {
      if (!['GET', 'POST'].includes(method)) return methodError();
      const read = isGet(method);
      function subordinateContext() {
        const live = currentTenant(request, slug);
        requireRole(['manager'], live.role);
        const access = billing.access(live.tenant.id);
        if (live.tenant.status !== 'active' || !access.canRead || !read && !access.canWrite) {
          throw new RequestError(403, 'Выплаты сотрудникам недоступны. Проверьте подписку.');
        }
        return { live, canRecord: access.canWrite };
      }
      function subordinateCards(live, workspace, branchId) {
        return subordinatePayrollCards(workspace.branchPayrollCards(), identity.members(live.tenant.id), branchId, live.user.id);
      }
      if (read) {
        const { live } = subordinateContext();
        const branchIds = assignedPayrollBranches(workspaces, live);
        const { selectedBranches } = reportBranchScope(workspaces, live.tenant.id, url.searchParams, branchIds);
        const now = new Date().toISOString();
        const byBranch = new Map();
        for (const { id, name } of selectedBranches) {
          const current = subordinateContext().live;
          const branch = workspaces.forUser(current.tenant.id, id, current);
          const result = await workspaces.withWorkspace(branch, (workspace) => {
            const cards = workspace.branchPayrollCards();
            const authorized = subordinateContext().live;
            workspaces.forUser(authorized.tenant.id, id, authorized);
            const allowed = subordinatePayrollCards(cards, identity.members(authorized.tenant.id), id, authorized.user.id);
            return { cards, balances: workspace.teamPayrollBalances(allowed.map(({ employeeId }) => employeeId), now) };
          });
          byBranch.set(id, { name, ...result, automaticOnly: usesAutomaticWashPayrollOnly(branch) });
        }
        const { live: latest, canRecord } = subordinateContext();
        const latestBranches = assignedPayrollBranches(workspaces, latest);
        const members = identity.members(latest.tenant.id);
        const employees = new Map();
        for (const [branchId, { name, cards, balances, automaticOnly }] of byBranch) {
          if (!latestBranches.has(branchId)) continue;
          const byEmployee = new Map(balances.map((balance) => [balance.employeeId, balance]));
          for (const card of subordinatePayrollCards(cards, members, branchId, latest.user.id)) {
            const { employeeId, ...details } = card;
            const balance = byEmployee.get(employeeId);
            if (!balance) continue;
            if (!employees.has(card.employeeKey)) employees.set(card.employeeKey, { ...details, branches: [] });
            employees.get(card.employeeKey).branches.push({ branchId, branchName: name, status: 'active', ...balance,
              ...(automaticOnly && card.role === 'executor' && { manualWashPayrollDisabled: true }) });
          }
        }
        for (const member of members) {
          if (!supervisesPayrollMember(latest, member)) continue;
          const employeeKey = `member:${member.id}`;
          const absent = member.branchIds.filter((branchId) => latestBranches.has(branchId) && byBranch.has(branchId) &&
            !employees.get(employeeKey)?.branches.some((branch) => branch.branchId === branchId));
          if (!absent.length) continue;
          if (!employees.has(employeeKey)) employees.set(employeeKey, {
            employeeKey, memberId: member.id, name: member.name, role: member.role, email: member.email,
            branches: [],
          });
          for (const branchId of absent) {
            employees.get(employeeKey).branches.push({ branchId, branchName: byBranch.get(branchId).name, status: 'active',
              employeeId: null, accruedKopecks: 0, paidKopecks: 0, amountKopecks: 0 });
          }
        }
        return sendJson(response, 200, { canRecord, managers: [...employees.values()] });
      }
      const input = await requestBody(request, 2048);
      const { memberId, employeeKey, branchId, employeeId, expectedKopecks, amountKopecks, requestId } = input;
      if (Object.keys(input).some((key) => !['memberId', 'employeeKey', 'branchId', 'employeeId', 'expectedKopecks', 'amountKopecks', 'requestId'].includes(key)) ||
          ![branchId, employeeId, requestId].every((id) => typeof id === 'string' && workspacePayrollId.test(id)) ||
          typeof employeeKey !== 'string' || employeeKey.length > 206) {
        throw new RequestError(400, 'Проверьте сотрудника, филиал и сумму выплаты.');
      }
      const { live } = subordinateContext();
      const branch = workspaces.forUser(live.tenant.id, branchId, live);
      const record = await workspaces.withWorkspace(branch, (workspace) =>
        workspace.settleTeamPayroll({ employeeId, expectedKopecks, amountKopecks, requestId },
          { id: live.user.id, name: live.user.name }, () => {
            const latest = subordinateContext().live;
            workspaces.forUser(latest.tenant.id, branchId, latest);
            const card = subordinateCards(latest, workspace, branchId)
              .find((entry) => entry.employeeId === employeeId && entry.employeeKey === employeeKey);
            if (!card || (memberId !== undefined && memberId !== card.memberId)) {
              throw new RequestError(404, 'Карточка сотрудника в доступном филиале не найдена.');
            }
            if (card.role === 'executor') requireManualWashPayroll(branch);
          }));
      return sendJson(response, 201, record);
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
      requireRole(privileged, context.role);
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

      const authorizeLink = (workspace) => {
        const live = currentTenant(request, slug);
        requireRole(privileged, live.role);
        const access = billing.access(live.tenant.id);
        if (live.tenant.status !== 'active' || (read ? !access.canRead : !access.canWrite)) {
          throw new RequestError(403, 'График сотрудника недоступен. Проверьте подписку.');
        }
        const branch = workspaces.forUser(live.tenant.id, branchId, live);
        const members = identity.members(live.tenant.id);
        const member = members.find(({ id }) => id === memberId);
        const cardId = member?.employeeLinks[branchId];
        if (!supervisesPayrollMember(live, member) || !cardId || !member.branchIds.includes(branchId) || (!read && cardId !== employeeId)) {
          throw new RequestError(404, 'Доступный сотрудник не связан с этой карточкой в филиале.');
        }
        if (members.some((other) => other.id !== memberId && other.employeeLinks[branchId] === cardId)) {
          throw new RequestError(409, 'Карточка связана с несколькими сотрудниками команды. Уточните связь перед изменением графика.',
            'STAFF_MOTIVATION_LINK_CONFLICT');
        }
        if (workspace && live.role === 'manager' && !subordinatePayrollCards(workspace.branchPayrollCards(), members, branchId, live.user.id)
          .some((card) => card.employeeId === cardId && card.memberId === memberId)) {
          throw new RequestError(404, 'Доступный сотрудник не связан с этой карточкой в филиале.');
        }
        return { branch, cardId, canWrite: access.canWrite };
      };
      const { branch } = authorizeLink();
      const actor = { id: context.user.id, name: context.user.name };
      const schedule = await workspaces.withWorkspace(branch, (workspace) => {
        const { cardId, canWrite } = authorizeLink(workspace);
        const result = read ? workspace.teamSchedule(cardId, range, now)
          : workspace.postTeamSchedule(input, range, actor, () => authorizeLink(workspace));
        return { ...result, canWrite };
      });
      return sendJson(response, 200, schedule);
    }
    if (tail === 'staff-motivation') {
      requireRole(privileged, context.role);
      if (!['GET', 'PATCH', 'POST'].includes(method)) return methodError();
      const readId = (value) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
      const nullableId = (value) => value === null || readId(value);
      const sharedLink = (members, member, branchId, employeeId) => members.some((other) =>
        other.id !== member.id && other.employeeLinks[branchId] === employeeId);
      function staffMember(memberId) {
        const live = currentTenant(request, slug);
        requireRole(privileged, live.role);
        const access = billing.access(live.tenant.id);
        if (live.tenant.status !== 'active' || (isGet(method) ? !access.canRead : !access.canWrite)) {
          throw new RequestError(403, 'Мотивация сотрудников недоступна. Проверьте подписку.');
        }
        const members = identity.members(live.tenant.id);
        const member = members.find(({ id, status }) => id === memberId && status === 'active');
        if (!member) throw new RequestError(404, 'Доступный сотрудник компании не найден.');
        if (!(isGet(method) && live.role === 'owner') && !supervisesPayrollMember(live, member)) {
          throw new RequestError(403, 'У вас нет доступа к мотивации этого сотрудника.');
        }
        return { live, member, members, canWrite: access.canWrite };
      }
      function presentMemberMotivation(workspace, record, { live, members, member }, branchId) {
        if (!record || live.role === 'owner') return record;
        const cards = workspace.branchPayrollCards({ includeDismissed: true });
        const eligible = subordinatePayrollCards(cards, members, branchId, live.user.id);
        if (!eligible.some((card) => card.employeeId === record.employeeId && card.memberId === member.id)) return null;
        const visibleEmployeeIds = new Set(eligible.map(({ employeeId }) => employeeId));
        const visibleAssignments = new Map();
        const restricted = new Set();
        for (const { id, motivationId } of cards) {
          if (!motivationId || id === record.employeeId) continue;
          if (visibleEmployeeIds.has(id)) visibleAssignments.set(motivationId, (visibleAssignments.get(motivationId) ?? 0) + 1);
          else restricted.add(motivationId);
        }
        return { ...record, schemes: record.schemes.filter(({ id }) => !restricted.has(id) || id === record.motivationId)
          .map((scheme) => ({ ...scheme, usedByOthers: visibleAssignments.get(scheme.id) ?? 0 })) };
      }
      if (isGet(method)) {
        const [memberId, extraId] = url.searchParams.getAll('memberId');
        if (!readId(memberId) || extraId !== undefined) throw new RequestError(400, 'Выберите сотрудника компании.');
        const { live, member } = staffMember(memberId);
        const linked = workspaces.branches(company.id).filter((branch) => branch.status === 'active' &&
          (live.role === 'owner' || live.branchIds.includes(branch.id)) &&
          member.branchIds.includes(branch.id) && Object.hasOwn(member.employeeLinks, branch.id));
        const records = await Promise.all(linked.map((branch) => workspaces.withWorkspace(branch, (workspace) => {
          const current = staffMember(memberId);
          workspaces.forUser(current.live.tenant.id, branch.id, current.live);
          const employeeId = current.member.employeeLinks[branch.id];
          if (!employeeId) return null;
          const conflict = sharedLink(current.members, current.member, branch.id, employeeId);
          if (conflict && current.live.role === 'manager') return null;
          const record = presentMemberMotivation(workspace, workspace.memberMotivation(employeeId), current, branch.id);
          const canAssign = !conflict && current.canWrite && supervisesPayrollMember(current.live, current.member);
          return record && { branchId: branch.id, enterprise: branch.enterprise, canAssign, canEdit: canAssign, ...record };
        })));
        const latest = staffMember(memberId);
        return sendJson(response, 200, { branches: records.filter((record) => record &&
          (latest.live.role === 'owner' || latest.live.branchIds.includes(record.branchId)) &&
          latest.member.branchIds.includes(record.branchId) && latest.member.employeeLinks[record.branchId] === record.employeeId &&
          (latest.live.role === 'owner' || !sharedLink(latest.members, latest.member, record.branchId, record.employeeId))) });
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
      const linkedBranch = (workspace) => {
        const current = staffMember(memberId);
        const { live, member, members } = current;
        const branch = workspaces.forUser(live.tenant.id, branchId, live);
        if (!member.branchIds.includes(branch.id) || member.employeeLinks[branch.id] !== employeeId) {
          throw new RequestError(404, 'Карточка сотрудника не связана с этой учётной записью в филиале.');
        }
        if (sharedLink(members, member, branch.id, employeeId)) {
          throw new RequestError(409, 'Карточка связана с несколькими сотрудниками команды. Уточните связь перед изменением мотивации.',
            'STAFF_MOTIVATION_LINK_CONFLICT');
        }
        if (workspace && live.role === 'manager') {
          const record = presentMemberMotivation(workspace, workspace.memberMotivation(employeeId), current, branchId);
          if (!record) throw new RequestError(404, 'Доступный сотрудник не связан с этой карточкой в филиале.');
          if (!savingScheme && motivationId !== null && !record.schemes.some(({ id }) => id === motivationId)) {
            throw new RequestError(400, 'Выберите доступную мотивацию филиала.');
          }
        }
        return { branch };
      };
      const { branch } = linkedBranch();
      const actor = { id: context.user.id, name: context.user.name };
      const result = await workspaces.withWorkspace(branch, (workspace) => {
        const authorize = () => linkedBranch(workspace);
        const record = savingScheme ? workspace.saveMemberMotivationScheme(input, actor, authorize)
          : workspace.saveMemberMotivation(employeeId, motivationId, expectedMotivationId, actor, authorize);
        return presentMemberMotivation(workspace, record, staffMember(memberId), branchId);
      });
      return sendJson(response, savingScheme && (schemeId === null || result.copied) ? 201 : 200,
        { branchId, enterprise: branch.enterprise, canAssign: true, canEdit: true, ...result });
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
    if (tail === 'finance/personal') {
      if (!isGet(method)) return methodError();
      const personalContext = () => {
        const live = currentTenant(request, slug);
        requireRole(personalPayrollRoles, live.role);
        if (live.tenant.status !== 'active' || !billing.access(live.tenant.id).canRead) {
          throw new RequestError(403, 'Личные финансы недоступны. Проверьте подписку.');
        }
        return live;
      };
      const query = new URLSearchParams(url.searchParams);
      const [kind = 'accruals', extra] = query.getAll('kind');
      if (extra !== undefined || !['accruals', 'payouts'].includes(kind) || query.has('employee')) {
        throw new RequestError(400, 'Выберите начисления или выплаты.');
      }
      const live = personalContext();
      const initialScope = personalPayrollScope(workspaces, live, identity.members(live.tenant.id));
      const { selectedBranches } = reportBranchScope(workspaces, live.tenant.id, query, initialScope.branchIds);
      const now = new Date();
      reportRange(query, now);
      reportPagination(query);
      const balances = [];
      for (const { id, path } of selectedBranches) {
        const employeeId = initialScope.employeeIdsByBranch.get(id)?.values().next().value;
        if (!path || !employeeId) continue;
        const current = personalContext();
        const branch = workspaces.forUser(current.tenant.id, id, current);
        const rows = await workspaces.withWorkspace(branch, (workspace) => {
          const current = personalContext();
          const scope = personalPayrollScope(workspaces, current, identity.members(current.tenant.id));
          return scope.employeeIdsByBranch.get(id)?.has(employeeId) ? workspace.teamPayrollBalances([employeeId], now.toISOString()) : [];
        });
        if (rows[0]) balances.push({ branchId: id, ...rows[0] });
      }
      const latest = personalContext();
      const members = identity.members(latest.tenant.id);
      const scope = personalPayrollScope(workspaces, latest, members);
      query.set('employee', `member:${latest.user.id}`);
      const report = kind === 'accruals' ? readOwnerAccrualJournal : readOwnerPayoutJournal;
      const result = report(workspaces, latest.tenant.id, query, now, members, scope);
      const balance = { accruedKopecks: 0, paidKopecks: 0, amountKopecks: 0 };
      for (const { branchId, employeeId, ...row } of balances) {
        if (!scope.employeeIdsByBranch.get(branchId)?.has(employeeId)) continue;
        for (const key of Object.keys(balance)) balance[key] += row[key];
      }
      return sendJson(response, 200, { ...result, kind, balance });
    }
    const branchReport = financeBranchReports.get(tail);
    if (tail === 'finance' || tail === 'finance/payouts' || tail === 'finance/accruals' || tail === 'finance/expenses' || branchReport) {
      if (!isGet(method)) return methodError();
      requireRole(privileged, context.role);
      if (company.status !== 'active' || !billing.access(company.id).canRead) {
        throw new RequestError(403, 'Финансовая сводка компании недоступна.');
      }
      const branches = context.role === 'manager' ? assignedPayrollBranches(workspaces, context) : undefined;
      if (branchReport) return sendJson(response, 200, branchReport(workspaces, company.id, url.searchParams, { branchIds: branches }));
      const members = identity.members(company.id);
      const scope = branches && subordinatePayrollScope(workspaces, context, members, url.searchParams, branches);
      if (tail === 'finance') return sendJson(response, 200, readOwnerFinance(workspaces, company.id, url.searchParams, new Date(),
        scope ? [] : members, branches, scope?.employeeIdsByBranch));
      const memberReports = {
        'finance/payouts': readOwnerPayoutJournal, 'finance/accruals': readOwnerAccrualJournal, 'finance/expenses': readOwnerExpenseJournal,
      };
      return sendJson(response, 200, memberReports[tail](workspaces, company.id, url.searchParams, new Date(), members, scope));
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
