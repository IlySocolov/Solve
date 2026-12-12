import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseCalendarTime } from '../shared/calendar-time.mjs';
import { detailingClientIssue, detailingGeneralPhotos, detailingIntakeIssue, detailingTeamPayBasis, detailingTeamShare,
  readDetailingDefects, readDetailingPerformers, supportsVehicleInspection, withoutDetailingPhoto } from '../shared/detailing-intake.mjs';
import { isEmployeePositionAllowed, isSeniorPayrollPosition } from '../shared/employee-positions.mjs';
import { dateKey, payoutAccruals } from '../shared/payout-accruals.mjs';
import { confirmedMotivationRules, confirmedShiftDurationLabel } from '../shared/staff-motivation-confirmation.mjs';
import { overlaps, serviceBookingCanConflict, serviceBookingCanOverlap, serviceBookingRange, serviceBookingTimeAllowed } from '../shared/service-booking.mjs';
import { primaryServiceCompanyId, serviceCompanyOptions, serviceDocumentCompany } from '../shared/service-document-profile.mjs';
import { withServiceDocumentFooters } from '../shared/service-document-footers.mjs';
import { serviceReadinessMode } from '../shared/service-readiness.mjs';
import { serviceStartAssignmentIssue } from '../shared/service-start-assignments.mjs';
import { hasWashWorkPlan, washBookingConflictRange, washBookingTimeAllowed } from '../shared/wash-booking.mjs';
import { selectableWashCategories } from '../shared/wash-catalog.mjs';
import { pendingWashSplitPayment, washPaymentBalanceKopecks } from '../shared/wash-payment.mjs';
import { clientLookupQuery, createClientLookup } from './client-lookup.mjs';
import { employeePayrollBalances, employeePayrollFinance } from './payroll-balances.mjs';
import { createDemoPayments } from './demo-payments.mjs';
import { createBranchCameraPlugin } from './branch-camera-plugin.mjs';
import { createBranchDashboard } from './branch-dashboard.mjs';
import { createBranchSbpCheckout } from './branch-sbp-checkout.mjs';
import { createBranchSbpSettings, readBranchSbpChange } from './branch-sbp-settings.mjs';
import { createBranchTerminalCheckout } from './branch-terminal-checkout.mjs';
import { demoData, enterprises, serviceBodyOperations, serviceBodyParts, washServiceId, washVehicleCategories } from './demo.mjs';
import { createDetailingInspectionAuth } from './detailing-inspection-auth.mjs';
import { createEmployeeDocuments } from './employee-documents.mjs';
import { fileMasterKey } from './exolve-connection.mjs';
import { exolveJournalDay } from './exolve-inspection.mjs';
import { createExolveWorkspaceRoute } from './exolve-workspace-route.mjs';
import { createTelephonyCallbackResolutions, telephonyCallbackResolutionPath } from './telephony-callback-resolutions.mjs';
import { createTelephonyProviderRoute } from './telephony-provider-route.mjs';
import { detailingDemoCalls, handleDetailingDemoTelephony } from './demo-service-telephony.mjs';
import { createInventory } from './inventory.mjs';
import { createOfflineOperations, draftPhotoBucket, offlineAccount, offlineOperation } from './offline-operations.mjs';
import { createOrganizations } from './organizations.mjs';
import { createOrderPhotos, ORDER_PHOTO_JSON_LIMIT } from './order-photos.mjs';
import { createServiceOrderActions, orderActor } from './service-order-actions.mjs';
import { createProcurement } from './procurement.mjs';
import { finalReceiptItems } from './receipt-order-items.mjs';
import { connectMax } from './max-messenger-transport.mjs';
import { createServiceMaxConnection } from './service-max-connection.mjs';
import { createServiceMessenger } from './service-messenger.mjs';
import { createMessengerContacts } from './messenger-contacts.mjs';
import { createDetailingDemoMessenger, isDetailingDemoConversation } from './service-messenger-demo.mjs';
import { createServiceRecords } from './service-records.mjs';
import { createServiceStaff } from './service-staff.mjs';
import { createWashSetup } from './wash-setup.mjs';
import { createWashLive } from './wash-live.mjs';
import { createWashHours } from './wash-hours.mjs';
import { createWashStaffAuth } from './wash-staff-auth.mjs';
import { createWashCheckoutSettings, presentWashCheckout, readWashCheckoutQr, washCheckoutBodyLimit } from './wash-checkout.mjs';
import { createMotivationMonths } from './service-motivation-months.mjs';
import { detailingOrderEarnings, markDailyWorkCompletion, syncOrderMotivation } from './service-motivation-accruals.mjs';
import { compensationField, createServiceSettings, employeeWorkdays } from './service-settings.mjs';
import { canEditClosedOrder, consumeOrderEditGrant, createOrderEditGrant, createOrderEditStorage } from './order-edit.mjs';
import { requestBody, sendGzipJson, sendInternalError, sendJson, sendRequestError } from './http.mjs';
import { readWashPlateJpeg, washPlateRequestLimit } from './wash-plate-image.mjs';
import { readWashVehiclePhoto, washVehiclePhotoBucket, washVehiclePhotoOrderBodyLimit } from './wash-vehicle-photo.mjs';
import { createWorkspaceRevision, wakeNotificationStreams } from './notification-stream.mjs';
import { workspaceNoticeRoute } from './platform-announcements.mjs';
import {
  changeWashPaymentMethod,
  correctDeliveredWashServices,
  durationMinutes,
  isDeliveryPaymentRetry,
  normalizedPlate,
  optionalCostPrice,
  optionalText,
  paidAmount,
  voidPayment,
  plateKey,
  positiveAmount,
  readProductionYear,
  recordPayment,
  recordRefund,
  RequestError,
  requireText,
  saveOrderFields,
  serviceItemKind,
  storedDurationMinutes,
  storedOrderStatus,
  validatedInspectionChecklist,
  withEstimateSnapshot,
} from './orders.mjs';

const bookingStatus = "json_extract(document, '$.status') IN ('scheduled', 'queued', 'in_progress', 'waiting')";
const washCalendarDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
const photoStatus = "COALESCE(json_extract(document, '$.status'), '') NOT IN ('delivered', 'cancelled', 'closed')";
const washStockRoute = /^\/api\/inventory\/(?:warehouses|products|movements)(?:\/[\w-]+)?$/;
const washBranchRoute = /^\/api\/(?:health|state|expenses|notifications(?:\/[\w-]+)?|clients(?:\/[\w-]+)?|plate-recognition|orders(?:\/[\w-]+(?:\/(?:payments(?:\/[\w-]+)?|vehicle-photo|services|corrections))?)?|catalog\/(?:wash-setup|wash-hours|wash-checkout-settings|wash-checkout-qr|(?:bays|employees|services|vehicle-categories)(?:\/[\w-]+)?))$/;
const washStaffRoute = /^\/api\/(?:(?:staff-groups|employee-payouts)(?:\/[\w-]+)?|staff-motivation|employees\/[\w-]+\/documents(?:\/[\w-]+)?)$/;
const demoPaymentsPath = /^\/api\/demo-payments(?:\/|$)/;
const demoPaymentsRoute = /^\/api\/demo-payments(?:\/(check|shift|operations)(?:\/([a-f\d-]{36}))?)?$/i;
const branchPluginDetailsRoute = /^\/api\/branch-plugins(?:\/(camera_monitoring|fiscal_receipts|sbp)(?:\/(check|events))?)?$/;
const sbpCheckoutSettingsRoute = /^\/api\/branch-plugins\/sbp\/checkout(?:\/(check))?$/;
const sbpCheckoutOrderRoute = /^\/api\/orders\/([\w-]{1,100})\/sbp-checkout$/;
const paymentPlugins = { kkt: 'fiscal_receipts', card: 'fiscal_receipts', sbp: 'sbp' };
const washClientFields = 'id, name, phone, plate, vehicle, note, wash_vehicle_category_id AS vehicleCategoryId, wash_discount_id AS washDiscountId';

function hasCatalogDuplicate(entries, enterprise, type, item) {
  const name = item.name.toLocaleLowerCase('ru');
  return entries.some((entry) => entry.id !== item.id && entry.bodyPartId === item.bodyPartId &&
    entry.vehicleCategoryId === item.vehicleCategoryId &&
    (type !== 'body-parts' || (entry.parentId ?? null) === item.parentId) &&
    (type !== 'services' || enterprise !== 'service' || (entry.kind ?? 'service') === (item.kind ?? 'service')) &&
    entry.name.toLocaleLowerCase('ru') === name);
}

const maxConnectionRoute = /^\/api\/messengers\/max-connection(?:\/pairing\/([a-f\d-]{36})|\/accounts\/max(?::|%3[aA])([a-f\d]{64}))?$/;
const maxAccountIdPattern = /^max:[a-f\d]{64}$/;
const messengerRoutePattern = /^\/api\/messengers(?:\/(tagged)|\/conversations\/([^/]+)(?:\/(read|messages|tags|contact))?)?$/;
const messengerSendBodyLimit = Math.ceil(8 * 1024 * 1024 / 3) * 4 + 32 * 1024;
const messengerProfileHosts = {
  avito: ['avito.ru', 'www.avito.ru'],
  max: ['max.ru'],
  telegram: ['t.me'],
  whatsapp: ['wa.me', 'www.whatsapp.com', 'api.whatsapp.com'],
};

function messengerLink(value, provider) {
  const url = typeof value === 'string' && value.length <= 512 && URL.parse(value);
  const allowedHosts = Object.hasOwn(messengerProfileHosts, provider) ? messengerProfileHosts[provider] : [];
  if (!url || url.protocol !== 'https:' || !allowedHosts.includes(url.hostname) ||
      url.username || url.password || url.port) return undefined;
  return url.href;
}

function messengerContactRef({ provider, id, threadKey = id, externalPeerId }) {
  return {
    provider, threadKey,
    contactKey: externalPeerId ? 'peer:' + externalPeerId : 'thread:' + threadKey,
  };
}

function messengerContactView(conversation, tags) {
  const { threadKey, externalPeerId, profileUrl, callUrl, ...visible } = conversation;
  const profile = messengerLink(profileUrl, visible.provider);
  const call = typeof callUrl === 'string' && /^tel:\+?[1-9]\d{6,14}$/.test(callUrl)
    ? callUrl : messengerLink(callUrl, visible.provider);
  return { ...visible, ...(tags.length && { tags }), ...(profile && { profileUrl: profile }), ...(call && { callUrl: call }) };
}

function maxConnectionView(view) {
  const { accounts, pairing } = view;
  if (pairing.status !== 'idle') return { ...pairing, ...view };
  if (accounts.length === 1) {
    const { id: _id, ...account } = accounts[0];
    return { ...account, ...view };
  }
  return accounts.length ? { status: 'error', error: 'Обновите страницу для управления аккаунтами MAX.', ...view }
    : { status: 'idle', ...view };
}

export function createWorkspace(databasePath, {
  demo = false, companyProfile, branchEnterprise: branchType, branchSellerInn, maxRuntime, sbpFetch, serviceStaffPinKey, seniorPayrollEmployeeIds,
} = {}) {
  const detailing = branchType === 'detailing';
  const branchEnterprise = detailing ? 'service' : branchType;
  const inspectionEnabled = supportsVehicleInspection(branchType);
  if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true });
  const orderEditScope = databasePath === ':memory:' ? Symbol('in-memory orders') : resolve(databasePath);

  const db = new DatabaseSync(databasePath);
  let dashboard;
  const getDashboard = () => dashboard ??= createBranchDashboard(db);
  const callbackResolutions = createTelephonyCallbackResolutions(db, branchEnterprise);
  const exolve = createExolveWorkspaceRoute(db, databasePath, branchEnterprise, { callbackResolutions });
  const telephonyProviders = createTelephonyProviderRoute(db, databasePath, branchEnterprise, {
    callbackResolutions,
    exolveConnected: () => Boolean(exolve.profile()?.connectedAt),
  });
  async function dashboardCall({ itemId, sourceCreatedAt }, { demoDetailing = false } = {}) {
    const source = /^\d{1,20}$/u.test(itemId) ? 'exolve' : /^([a-z0-9-]+):[A-Za-z0-9_-]{43}$/u.exec(itemId)?.[1];
    if (!source) return null;
    const now = new Date();
    const day = exolveJournalDay(null, sourceCreatedAt ? new Date(sourceCreatedAt) : now);
    const call = demoDetailing && source === 'demo' ? detailingDemoCalls(day, now).find(entry => entry.id === itemId)
      : source === 'exolve' ? await exolve.cachedCall(day, itemId) : await telephonyProviders.cachedCall(source, day, itemId);
    return call && { provider: source, title: call.phone, detail: call.providerLabel ?? 'МТС Exolve', sourceCreatedAt: call.createdAt };
  }
  let demoPaymentStore;
  let demoPaymentKey;
  const getDemoPayments = () => demoPaymentStore ??= createDemoPayments(db, {
    secretKey: () => demoPaymentKey ??= databasePath === ':memory:'
      ? randomBytes(32) : fileMasterKey(`${databasePath}.demo-payments.key`, true),
  });
  let branchCamera;
  let branchCameraKey;
  const getBranchCamera = () => branchCamera ??= createBranchCameraPlugin(db, {
    secretKey: () => branchCameraKey ??= databasePath === ':memory:'
      ? randomBytes(32) : fileMasterKey(`${databasePath}.branch-camera.key`, true),
  });
  let branchPaymentAvailability;
  function paymentAvailability() {
    if (branchPaymentAvailability) return branchPaymentAvailability;
    db.exec(`CREATE TABLE IF NOT EXISTS branch_payment_availability (plugin_key TEXT PRIMARY KEY, checked_at TEXT NOT NULL)`);
    branchPaymentAvailability = {
      select: db.prepare('SELECT plugin_key AS plugin, checked_at AS checkedAt FROM branch_payment_availability'),
      write: db.prepare(`INSERT INTO branch_payment_availability VALUES (?, ?)
        ON CONFLICT(plugin_key) DO UPDATE SET checked_at = excluded.checked_at`),
    };
    return branchPaymentAvailability;
  }
  let serviceMessenger;
  let messengerContacts;
  let detailingDemoMessenger;
  let maxConnection;
  const getServiceMessenger = () => serviceMessenger ??= createServiceMessenger(db);
  const getMessengerContacts = () => messengerContacts ??= createMessengerContacts(db);
  const getMaxConnection = () => maxConnection ??= createServiceMaxConnection(db, databasePath, {
    ...maxRuntime, messenger: getServiceMessenger(), connectMax,
  });
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS enterprise_settings (
      enterprise TEXT PRIMARY KEY CHECK (enterprise IN ('wash', 'service')),
      next_number INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS catalog (
      enterprise TEXT NOT NULL CHECK (enterprise IN ('wash', 'service')),
      type TEXT NOT NULL CHECK (type IN ('bays', 'employees', 'services')),
      id TEXT NOT NULL,
      document TEXT NOT NULL,
      deleted_at TEXT,
      sort_rank INTEGER,
      PRIMARY KEY (enterprise, type, id)
    );
    CREATE TABLE IF NOT EXISTS wash_vehicle_categories (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK (type IN ('sedan', 'suv', 'pickup')),
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      enterprise TEXT NOT NULL CHECK (enterprise IN ('wash', 'service')),
      id TEXT NOT NULL,
      number INTEGER NOT NULL,
      document TEXT NOT NULL,
      PRIMARY KEY (enterprise, id),
      UNIQUE (enterprise, number)
    );
    CREATE INDEX IF NOT EXISTS orders_active_at_bay ON orders (enterprise, json_extract(document, '$.bayId'), number) WHERE ${bookingStatus};
    CREATE INDEX IF NOT EXISTS service_open_photo_orders ON orders (enterprise, number) WHERE enterprise = 'service' AND ${photoStatus};
    CREATE TABLE IF NOT EXISTS service_deleted_orders (
      id TEXT PRIMARY KEY,
      number INTEGER NOT NULL,
      document TEXT NOT NULL,
      deleted_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clients (
      enterprise TEXT NOT NULL CHECK (enterprise IN ('wash', 'service')),
      plate_key TEXT NOT NULL,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      plate TEXT NOT NULL,
      vehicle TEXT NOT NULL,
      production_year INTEGER,
      note TEXT NOT NULL,
      vin TEXT NOT NULL DEFAULT '',
      touched_at TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (enterprise, plate_key)
    );
    CREATE TABLE IF NOT EXISTS service_body_parts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      parent_id TEXT,
      deleted_at TEXT,
      sort_rank INTEGER
    );
    CREATE TABLE IF NOT EXISTS expenses (
      enterprise TEXT NOT NULL CHECK (enterprise IN ('wash', 'service')),
      id TEXT NOT NULL,
      document TEXT NOT NULL,
      PRIMARY KEY (enterprise, id)
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      enterprise TEXT NOT NULL CHECK (enterprise IN ('wash', 'service')),
      event_at TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      event TEXT NOT NULL,
      details TEXT NOT NULL
    );
  `);

  transact(() => {
    const clientColumns = db.prepare('PRAGMA table_info(clients)').all();
    if (!clientColumns.some(({ name }) => name === 'vin')) {
      db.exec("ALTER TABLE clients ADD COLUMN vin TEXT NOT NULL DEFAULT ''");
    }
    if (!clientColumns.some(({ name }) => name === 'production_year')) {
      db.exec('ALTER TABLE clients ADD COLUMN production_year INTEGER');
    }
    if (!clientColumns.some(({ name }) => name === 'touched_at')) {
      db.exec("ALTER TABLE clients ADD COLUMN touched_at TEXT NOT NULL DEFAULT ''");
    }
    if (!clientColumns.some(({ name }) => name === 'owner_id')) {
      db.exec('ALTER TABLE clients ADD COLUMN owner_id TEXT');
    }
    if (!clientColumns.some(({ name }) => name === 'wash_vehicle_category_id')) {
      db.exec('ALTER TABLE clients ADD COLUMN wash_vehicle_category_id TEXT');
    }
    if (!clientColumns.some(({ name }) => name === 'wash_discount_id')) {
      db.exec('ALTER TABLE clients ADD COLUMN wash_discount_id TEXT');
    }
    db.exec('CREATE INDEX IF NOT EXISTS clients_by_activity ON clients (enterprise, touched_at)');
    if (branchEnterprise !== 'service') {
      db.exec("CREATE INDEX IF NOT EXISTS wash_clients_by_id ON clients (id) WHERE enterprise = 'wash'");
    }
    const categoryColumns = db.prepare('PRAGMA table_info(service_body_parts)').all();
    if (!categoryColumns.some(({ name }) => name === 'parent_id')) {
      db.exec('ALTER TABLE service_body_parts ADD COLUMN parent_id TEXT');
    }
    if (!categoryColumns.some(({ name }) => name === 'deleted_at')) {
      db.exec('ALTER TABLE service_body_parts ADD COLUMN deleted_at TEXT');
    }
    if (!categoryColumns.some(({ name }) => name === 'sort_rank')) {
      db.exec('ALTER TABLE service_body_parts ADD COLUMN sort_rank INTEGER');
    }
    const catalogColumns = db.prepare('PRAGMA table_info(catalog)').all();
    if (!catalogColumns.some(({ name }) => name === 'deleted_at')) {
      db.exec('ALTER TABLE catalog ADD COLUMN deleted_at TEXT');
    }
    if (!catalogColumns.some(({ name }) => name === 'sort_rank')) {
      db.exec('ALTER TABLE catalog ADD COLUMN sort_rank INTEGER');
    }
  });

  const washSetup = branchEnterprise === 'service' ? null : createWashSetup(db);
  const washCheckout = branchEnterprise === 'service' ? null : createWashCheckoutSettings(db);
  const branchSbp = branchEnterprise === 'service' ? createBranchSbpSettings(db) : null;
  const washHours = branchEnterprise === 'service' ? null : createWashHours(db);
  const statements = {
    enterprise: db.prepare('SELECT next_number FROM enterprise_settings WHERE enterprise = ?'),
    addEnterprise: db.prepare('INSERT INTO enterprise_settings (enterprise, next_number) VALUES (?, ?)'),
    motivationEmployees: db.prepare(`
      SELECT document FROM catalog WHERE enterprise = ? AND type = 'employees' AND deleted_at IS NULL
    `),
    assignedMotivation: db.prepare(`
      SELECT 1 FROM catalog WHERE enterprise = ? AND type = 'employees' AND deleted_at IS NULL
        AND json_extract(document, '$.motivationId') = ? LIMIT 1
    `),
    otherMotivationAssignments: db.prepare(`
      SELECT json_extract(document, '$.motivationId') AS id, COUNT(*) AS usedByOthers
      FROM catalog WHERE enterprise = ? AND type = 'employees' AND deleted_at IS NULL AND id <> ?
        AND json_type(document, '$.motivationId') = 'text' GROUP BY json_extract(document, '$.motivationId')
    `),
    clearEmployeeGroup: db.prepare(`
      UPDATE catalog SET document = json_set(document, ?, NULL)
      WHERE enterprise = ? AND type = 'employees' AND json_extract(document, ?) = ?
    `),
    incrementNumber: db.prepare('UPDATE enterprise_settings SET next_number = next_number + 1 WHERE enterprise = ? RETURNING next_number - 1 AS number'),
    catalog: db.prepare(`
      SELECT type, document FROM catalog WHERE enterprise = ? AND deleted_at IS NULL
      ORDER BY COALESCE(sort_rank, rowid), rowid
    `),
    managedBays: db.prepare(`
      SELECT id, document, deleted_at AS deletedAt FROM catalog WHERE enterprise = ? AND type = 'bays'
      AND (? OR json_type(document, '$.workplaceRemovedAt') IS NULL)
      ORDER BY COALESCE(sort_rank, rowid), rowid
    `),
    archivedBay: db.prepare(`
      SELECT document FROM catalog WHERE enterprise = ? AND type = 'bays' AND id = ? AND deleted_at IS NOT NULL
    `),
    putManagedBay: db.prepare(`
      INSERT INTO catalog (enterprise, type, id, document, deleted_at, sort_rank) VALUES (?, 'bays', ?, ?, ?, ?)
      ON CONFLICT(enterprise, type, id) DO UPDATE SET
        document = excluded.document, deleted_at = excluded.deleted_at, sort_rank = excluded.sort_rank
    `),
    removeServicePost: db.prepare(`
      UPDATE catalog SET deleted_at = COALESCE(deleted_at, ?), document = json_set(document, '$.workplaceRemovedAt', ?)
      WHERE enterprise = 'service' AND type = 'bays' AND id = ?
    `),
    selectCatalogItem: db.prepare('SELECT document FROM catalog WHERE enterprise = ? AND type = ? AND id = ? AND deleted_at IS NULL'),
    putCatalogItem: db.prepare(`
      INSERT INTO catalog (enterprise, type, id, document) VALUES (?, ?, ?, ?)
      ON CONFLICT(enterprise, type, id) DO UPDATE SET document = excluded.document
    `),
    insertCatalogItem: db.prepare('INSERT OR IGNORE INTO catalog (enterprise, type, id, document) VALUES (?, ?, ?, ?)'),
    serviceCatalogPosition: db.prepare(`
      SELECT document, deleted_at AS deletedAt FROM catalog WHERE enterprise = 'service' AND type = 'services' AND id = ?
    `),
    archiveCatalogPosition: db.prepare(`
      UPDATE catalog SET deleted_at = ? WHERE enterprise = 'service' AND type = 'services' AND id = ? AND deleted_at IS NULL
    `),
    nextCatalogPositionRank: db.prepare(`
      SELECT COALESCE(MAX(COALESCE(sort_rank, rowid)), 0) + 1 AS rank FROM catalog
      WHERE enterprise = 'service' AND type = 'services' AND deleted_at IS NULL AND json_extract(document, '$.bodyPartId') IS ?
    `),
    sortCatalogPosition: db.prepare(`
      UPDATE catalog SET sort_rank = ? WHERE enterprise = 'service' AND type = 'services' AND id = ? AND deleted_at IS NULL
    `),
    copyCatalogPosition: db.prepare(`
      INSERT INTO catalog (enterprise, type, id, document, sort_rank)
      SELECT enterprise, type, ?, json_patch(document, ?), ? FROM catalog
      WHERE enterprise = 'service' AND type = 'services' AND deleted_at IS NULL AND id = ?
    `),
    vehicleCategories: db.prepare('SELECT id, type, name FROM wash_vehicle_categories ORDER BY rowid'),
    insertVehicleCategory: db.prepare('INSERT OR IGNORE INTO wash_vehicle_categories (id, type, name) VALUES (?, ?, ?)'),
    legacyWashCatalog: db.prepare(`
      SELECT 1 FROM wash_vehicle_categories
      UNION ALL SELECT 1 FROM catalog WHERE enterprise = 'wash' AND type = 'services'
      UNION ALL SELECT 1 FROM orders WHERE enterprise = 'wash'
      UNION ALL SELECT 1 FROM clients WHERE enterprise = 'wash'
      LIMIT 1
    `),
    bodyParts: db.prepare(`
      SELECT id, name, parent_id AS parentId FROM service_body_parts WHERE deleted_at IS NULL
      ORDER BY COALESCE(sort_rank, rowid), rowid
    `),
    selectBodyPart: db.prepare('SELECT id, name, parent_id AS parentId FROM service_body_parts WHERE id = ? AND deleted_at IS NULL'),
    archivedBodyPart: db.prepare('SELECT id FROM service_body_parts WHERE id = ? AND deleted_at IS NOT NULL'),
    putBodyPart: db.prepare(`
      INSERT INTO service_body_parts (id, name, parent_id, sort_rank) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id,
        sort_rank = COALESCE(excluded.sort_rank, service_body_parts.sort_rank)
    `),
    insertBodyPart: db.prepare('INSERT OR IGNORE INTO service_body_parts (id, name) VALUES (?, ?)'),
    nextBodyPartRank: db.prepare(`
      SELECT COALESCE(MAX(COALESCE(sort_rank, rowid)), 0) + 1 AS rank FROM service_body_parts
      WHERE deleted_at IS NULL AND parent_id IS ?
    `),
    sortBodyPart: db.prepare('UPDATE service_body_parts SET sort_rank = ? WHERE id = ? AND deleted_at IS NULL'),
    moveBodyPartChild: db.prepare('UPDATE service_body_parts SET parent_id = ?, sort_rank = ? WHERE id = ? AND deleted_at IS NULL'),
    moveBodyPartPosition: db.prepare(`
      UPDATE catalog SET document = CASE WHEN ? IS NULL THEN json_remove(document, '$.bodyPartId')
        ELSE json_set(document, '$.bodyPartId', ?) END, sort_rank = ?
      WHERE enterprise = 'service' AND type = 'services' AND deleted_at IS NULL AND id = ?
    `),
    archiveBodyPart: db.prepare('UPDATE service_body_parts SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL'),
    washClients: db.prepare(`
      SELECT ${washClientFields} FROM clients WHERE enterprise = 'wash' ORDER BY rowid DESC
    `),
    washClientByPlate: db.prepare(`
      SELECT ${washClientFields} FROM clients WHERE enterprise = 'wash' AND plate_key = ?
    `),
    washClientById: db.prepare(`
      SELECT ${washClientFields} FROM clients WHERE enterprise = 'wash' AND id = ?
    `),
    deleteWashClient: db.prepare("DELETE FROM clients WHERE enterprise = 'wash' AND id = ?"),
    insertWashClient: db.prepare(`
      INSERT INTO clients (enterprise, plate_key, id, name, phone, plate, vehicle, note, touched_at, wash_vehicle_category_id, wash_discount_id)
      VALUES ('wash', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateWashClient: db.prepare(`
      UPDATE clients SET plate_key = ?, name = ?, phone = ?, plate = ?, vehicle = ?, note = ?,
        touched_at = ?, wash_vehicle_category_id = ?, wash_discount_id = ? WHERE enterprise = 'wash' AND id = ?
    `),
    unlinkedWashOrders: db.prepare(`
      SELECT id, json_extract(document, '$.plate') AS plate
      FROM orders WHERE enterprise = 'wash' AND json_extract(document, '$.clientId') IS NULL
    `),
    linkWashOrderClient: db.prepare(`
      UPDATE orders SET document = json_set(document, '$.clientId', ?) WHERE enterprise = 'wash' AND id = ?
    `),
    serviceClients: db.prepare(`
      SELECT id, name, phone, plate, vehicle, production_year AS productionYear, note, vin, owner_id AS ownerId
      FROM clients WHERE enterprise = ? ORDER BY touched_at DESC, rowid DESC
    `),
    clientOrders: db.prepare(`
      SELECT id, json_extract(document, '$.vin') AS vin, json_extract(document, '$.plate') AS plate,
        json_extract(document, '$.clientName') AS clientName, json_extract(document, '$.phone') AS phone,
        json_extract(document, '$.vehicle') AS vehicle, json_extract(document, '$.productionYear') AS productionYear,
        json_extract(document, '$.clientNote') AS clientNote, json_extract(document, '$.ownerId') AS ownerId,
        json_extract(document, '$.detailIntakePending') AS detailIntakePending
      FROM orders WHERE enterprise = 'service' ORDER BY number DESC
    `),
    clientOrderReferences: db.prepare(`
      SELECT json_extract(document, '$.clientId') AS clientId, json_extract(document, '$.ownerId') AS ownerId,
        json_extract(document, '$.plate') AS plate, json_extract(document, '$.vin') AS vin,
        json_extract(document, '$.phone') AS phone
      FROM (
        SELECT document FROM orders WHERE enterprise = ?
        UNION ALL SELECT document FROM service_deleted_orders WHERE ? = 'service'
      )
    `),
    upsertClient: db.prepare(`
      INSERT INTO clients (enterprise, plate_key, id, name, phone, plate, vehicle, production_year, note, vin, touched_at, owner_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(enterprise, plate_key) DO UPDATE SET
        id = CASE WHEN clients.vin <> '' AND excluded.vin <> '' AND clients.vin <> excluded.vin THEN excluded.id
          ELSE clients.id END,
        name = CASE WHEN clients.vin <> '' AND excluded.vin <> '' AND clients.vin <> excluded.vin THEN excluded.name
          ELSE COALESCE(NULLIF(excluded.name, ''), clients.name) END,
        phone = CASE WHEN clients.vin <> '' AND excluded.vin <> '' AND clients.vin <> excluded.vin THEN excluded.phone
          ELSE COALESCE(NULLIF(excluded.phone, ''), clients.phone) END,
        plate = excluded.plate,
        vehicle = CASE WHEN clients.vin <> '' AND excluded.vin <> '' AND clients.vin <> excluded.vin THEN excluded.vehicle
          ELSE COALESCE(NULLIF(excluded.vehicle, ''), clients.vehicle) END,
        production_year = CASE WHEN excluded.vin <> '' AND clients.vin <> excluded.vin THEN excluded.production_year
          ELSE COALESCE(excluded.production_year, clients.production_year) END,
        note = CASE WHEN clients.vin <> '' AND excluded.vin <> '' AND clients.vin <> excluded.vin THEN excluded.note
          ELSE COALESCE(NULLIF(excluded.note, ''), clients.note) END,
        owner_id = CASE WHEN clients.vin <> '' AND excluded.vin <> '' AND clients.vin <> excluded.vin THEN excluded.owner_id
          ELSE COALESCE(excluded.owner_id, clients.owner_id) END,
        vin = COALESCE(NULLIF(excluded.vin, ''), clients.vin),
        touched_at = excluded.touched_at
    `),
    orders: db.prepare('SELECT document FROM orders WHERE enterprise = ? ORDER BY number DESC'),
    cameraOrders: db.prepare(`SELECT id, number, json_extract(document, '$.status') AS status,
      json_extract(document, '$.bayId') AS bayId, json_extract(document, '$.plate') AS plate FROM orders
      WHERE enterprise = ? AND json_extract(document, '$.status') = 'in_progress' ORDER BY number DESC`),
    serviceBookingOrders: db.prepare(`
      SELECT id, number,
        json_extract(document, '$.status') AS status, json_extract(document, '$.deliveredAt') AS deliveredAt,
        json_extract(document, '$.createdAt') AS createdAt, json_extract(document, '$.updatedAt') AS updatedAt,
        json_extract(document, '$.scheduledAt') AS scheduledAt, json_extract(document, '$.promisedAt') AS promisedAt,
        json_extract(document, '$.startedAt') AS startedAt, json_extract(document, '$.receivedAt') AS receivedAt,
        json_extract(document, '$.bayAssignedAt') AS bayAssignedAt, json_extract(document, '$.bayId') AS bayId,
        json_extract(document, '$.clientName') AS clientName, json_extract(document, '$.clientOrganization.name') AS clientOrganizationName,
        json_extract(document, '$.vehicle') AS vehicle, json_extract(document, '$.productionYear') AS productionYear,
        json_extract(document, '$.plate') AS plate, json_extract(document, '$.phone') AS phone,
        json_extract(document, '$.notes') AS notes, json_extract(document, '$.waitReason') AS waitReason,
        (
          SELECT json_group_array(json_object(
            'id', json_extract(item.value, '$.id'),
            'name', json_extract(item.value, '$.name'),
            'kind', 'service',
            'approval', 'approved',
            'duration', json_extract(item.value, '$.duration'),
            'quantity', json_extract(item.value, '$.quantity')
          ))
          FROM json_each(document, '$.items') AS item
          WHERE COALESCE(json_extract(item.value, '$.kind'), 'service') = 'service'
            AND COALESCE(json_extract(item.value, '$.approval'), 'approved') = 'approved'
        ) AS bookingItems
      FROM orders WHERE enterprise = 'service' AND (
        json_extract(document, '$.scheduledAt') IS NOT NULL
        OR json_extract(document, '$.status') IN ('in_progress', 'waiting')
        OR (json_extract(document, '$.status') = 'queued' AND (
          json_extract(document, '$.promisedAt') IS NOT NULL ${detailing ? `OR EXISTS (
            SELECT 1 FROM json_each(document, '$.items') AS item
            WHERE COALESCE(json_extract(item.value, '$.kind'), 'service') = 'service'
              AND COALESCE(json_extract(item.value, '$.approval'), 'approved') = 'approved'
              AND json_extract(item.value, '$.duration') > 0
          )` : ''}
        ))
      )
      ORDER BY number DESC
    `),
    serviceBookingBays: db.prepare(`
      SELECT id, json_extract(document, '$.name') AS name
      FROM catalog WHERE enterprise = 'service' AND type = 'bays' AND deleted_at IS NULL
      ORDER BY COALESCE(sort_rank, rowid), rowid
    `),
    washOrdersAtBay: db.prepare(`
      SELECT document FROM orders
      WHERE enterprise = 'wash'
        AND json_extract(document, '$.bayId') = ?
        AND ${bookingStatus}
      ORDER BY number
    `),
    washCalendarOrders: db.prepare(`
      SELECT document FROM orders WHERE enterprise = 'wash' AND ${bookingStatus}
    `),
    serviceOrdersAtBay: db.prepare(`
      SELECT document FROM orders WHERE enterprise = 'service' AND json_extract(document, '$.bayId') = ? AND ${bookingStatus}
      ORDER BY number
    `),
    photoOrders: db.prepare(`SELECT document FROM orders WHERE enterprise = 'service' AND ${photoStatus} ORDER BY number DESC`),
    staffPhotoOrders: branchEnterprise === 'service' && db.prepare(`
      SELECT document FROM orders WHERE enterprise = 'service' AND ${photoStatus}
        AND (json_extract(document, '$.employeeId') = :employeeId
          OR EXISTS (SELECT 1 FROM json_each(document, '$.detailPerformers') AS performer
            WHERE performer.value ->> 'employeeId' = :employeeId)
          OR EXISTS (SELECT 1 FROM json_each(document, '$.items') AS item
            WHERE item.value ->> 'employeeId' = :employeeId))
      ORDER BY number DESC
    `),
    detailingStaffPayrollOrders: detailing && db.prepare(`
      SELECT document FROM orders WHERE enterprise = 'service'
        AND ((json_extract(document, '$.status') IN ('ready', 'delivered', 'closed')
          AND (json_extract(document, '$.employeeId') = :employeeId
            OR EXISTS (SELECT 1 FROM json_each(document, '$.items') AS item
              WHERE item.value ->> 'employeeId' = :employeeId)))
          OR EXISTS (SELECT 1 FROM json_each(document, '$.motivationAccruals') AS record
            WHERE record.value ->> 'employeeId' = :employeeId))
      ORDER BY number DESC
    `),
    findOrder: db.prepare('SELECT document FROM orders WHERE enterprise = ? AND id = ?'),
    findDeletedOrder: db.prepare('SELECT number FROM service_deleted_orders WHERE id = ?'),
    archiveOrder: db.prepare(`INSERT INTO service_deleted_orders (id, number, document, deleted_at)
      SELECT id, number, document, ? FROM orders WHERE enterprise = 'service' AND id = ?`),
    removeOrder: db.prepare("DELETE FROM orders WHERE enterprise = 'service' AND id = ?"),
    putOrder: db.prepare(`
      INSERT INTO orders (enterprise, id, number, document) VALUES (?, ?, ?, ?)
      ON CONFLICT(enterprise, id) DO UPDATE SET document = excluded.document
    `),
    expenses: db.prepare('SELECT document FROM expenses WHERE enterprise = ? ORDER BY rowid DESC'),
    addExpense: db.prepare('INSERT INTO expenses (enterprise, id, document) VALUES (?, ?, ?)'),
    audit: db.prepare('INSERT INTO audit_log (enterprise, event_at, entity_id, event, details) VALUES (?, ?, ?, ?, ?)'),
    stockIssueRetry: db.prepare(`SELECT 1 FROM audit_log
      WHERE enterprise = 'service' AND entity_id = ? AND event_at = ? AND event = 'stock.issued'
        AND json_extract(details, '$.itemId') = ? AND json_extract(details, '$.previousUpdatedAt') = ? LIMIT 1`),
    washCorrections: db.prepare(`SELECT rowid AS id, event_at AS createdAt, event, details FROM audit_log
      WHERE enterprise = 'wash' AND entity_id = ? AND event IN ('order.services_corrected', 'payment.method_changed')
      ORDER BY rowid DESC`),
  };

  function serviceEmployeeExists(id) {
    return Boolean(statements.selectCatalogItem.get('service', 'employees', id));
  }

  function washEmployeeExists(id) {
    return Boolean(statements.selectCatalogItem.get('wash', 'employees', id));
  }

  function washEmployeeProfile(id) {
    const row = statements.selectCatalogItem.get('wash', 'employees', id);
    return row && documentFromRow(row);
  }

  function serviceEmployeeProfile(id) {
    const row = statements.selectCatalogItem.get('service', 'employees', id);
    return row && documentFromRow(row);
  }

  function serviceEmployeeActive(id) {
    const employee = serviceEmployeeProfile(id);
    return Boolean(employee && !employee.dismissedAt);
  }

  function isMasterTask(line) {
    return (!line.kind || line.kind === 'service') && (!line.approval || line.approval === 'approved');
  }

  function assignedForPhotos(order, employeeId, masterOnly) {
    if (!employeeId || ['delivered', 'cancelled'].includes(storedOrderStatus(order))) return false;
    return order.employeeId === employeeId || order.detailPerformers?.some((performer) => performer.employeeId === employeeId) ||
      order.items?.some((line) => line.employeeId === employeeId && (masterOnly ? isMasterTask(line) : line.approval !== 'declined'));
  }

  const serviceRecords = createServiceRecords(db, branchEnterprise === 'wash' ? washEmployeeExists : serviceEmployeeExists, activeBranchEmployee);
  const serviceSettings = createServiceSettings(db, companyProfile, {
    inspectionChecklist: branchType === 'service',
    documentFooters: branchType === undefined || branchType === 'service',
    findDefaultWorkService: branchType !== 'wash' && !detailing && ((id) => {
      const row = statements.selectCatalogItem.get('service', 'services', id);
      return row && documentFromRow(row);
    }),
  });
  function orderIssuerInn(order) {
    const profile = serviceSettings.enterpriseProfile();
    const seller = serviceDocumentCompany(profile, serviceSettings.enterpriseCompanies(), order.issuerCompanyId);
    return seller?.inn?.trim();
  }
  let sbpSecretKey;
  const terminalCheckout = branchEnterprise && createBranchTerminalCheckout(db, {
    transact,
    order: (id) => getOrder(branchEnterprise, id),
    guardBeforeStart: (id) => sbpCheckout?.guard(id),
    issuerInn: orderIssuerInn,
    recordPayment(operation, bankReference) {
      const saved = applyPayment(branchEnterprise, operation.orderId, {
        method: 'card', amount: operation.amountKopecks / 100, requestId: operation.id,
      }, new Date().toISOString(), { account: operation.actor }, { source: 'terminal' });
      const payment = saved.payments.find(({ requestId }) => requestId === operation.id);
      if (!payment) throw new Error('The confirmed terminal sale is missing from the order.');
      audit(branchEnterprise, saved.id, 'payment.terminal_confirmed', { paymentId: payment.id, bankReference }, payment.createdAt);
      return payment.id;
    },
    afterPayment: wakeNotificationStreams,
  });
  const sbpCheckout = branchEnterprise && createBranchSbpCheckout(db, {
    secretKey: () => sbpSecretKey ??= databasePath === ':memory:'
      ? randomBytes(32) : fileMasterKey(`${databasePath}.sbp-checkout.key`, true),
    transact,
    getOrder: (id) => getOrder(branchEnterprise, id),
    issuerInn(order) {
      const inn = orderIssuerInn(order);
      const mainSeller = order.enterprise === 'wash' || order.issuerCompanyId === undefined || order.issuerCompanyId === primaryServiceCompanyId;
      return inn || (mainSeller ? branchSellerInn?.() : undefined);
    },
    guardBeforeStart: (id) => terminalCheckout?.guard(id),
    ...(sbpFetch && { fetcher: sbpFetch }),
    recordPayment(operation) {
      const { id, orderId, actor, provider, amountKopecks, bankPaymentId } = operation;
      const order = getOrder(branchEnterprise, orderId);
      const split = branchEnterprise === 'wash' && pendingWashSplitPayment(order);
      const saved = applyPayment(branchEnterprise, orderId, {
        method: 'sbp', amount: amountKopecks / 100, requestId: id,
        ...(split && { splitPart: 'remainder', splitFrom: split.id, expectedBalanceKopecks: washPaymentBalanceKopecks(order) }),
      }, new Date().toISOString(), { account: actor }, { source: 'sbp' });
      const payment = saved.payments.find(({ requestId }) => requestId === id);
      if (!payment) throw new Error('The confirmed SBP payment is missing from the order.');
      audit(branchEnterprise, orderId, 'payment.sbp_confirmed', { paymentId: payment.id, provider, bankPaymentId }, payment.createdAt);
      return payment.id;
    },
    afterPayment: wakeNotificationStreams,
  });
  const staffScopes = {
    service: {
      staff: createServiceStaff(db, serviceEmployeeExists),
      months: createMotivationMonths(db),
      documents: createEmployeeDocuments(db, serviceEmployeeExists),
    },
    wash: {
      staff: createServiceStaff(db, washEmployeeExists, { enterprise: 'wash' }),
      months: createMotivationMonths(db, { enterprise: 'wash' }),
      documents: createEmployeeDocuments(db, washEmployeeExists, { enterprise: 'wash' }),
    },
  };
  const inventory = transact(() => createInventory(db));
  const organizations = createOrganizations(db);
  const orderPhotos = createOrderPhotos(db);
  const offline = createOfflineOperations(db);
  const clientDraftReferences = db.prepare(`
    SELECT json_extract(form, '$.ownerId') AS ownerId, json_extract(form, '$.plate') AS plate,
      json_extract(form, '$.vin') AS vin, json_extract(form, '$.phone') AS phone
    FROM service_order_drafts WHERE deleted_at IS NULL
  `);
  const orderActions = createServiceOrderActions(db, { detailing });
  const orderEditStorage = createOrderEditStorage(db, orderEditScope);
  const procurement = createProcurement(db);
  const inspectionRevision = inspectionEnabled ? createWorkspaceRevision(db) : null;
  let localInspectionPasswordKey;
  const inspectionAuth = inspectionEnabled ? createDetailingInspectionAuth(db, transact, {
    ...(branchType === 'service' && {
      passwordKey: (create) => databasePath === ':memory:' ? (localInspectionPasswordKey ??= randomBytes(32))
        : fileMasterKey(`${databasePath}.inspection-password.key`, create),
    }),
  }) : null;
  const washLive = branchEnterprise === 'wash' ? createWashLive(db, washEmployeeProfile, washBoxes, orderPhotos,
    staffScopes.wash.staff.groups) : null;
  let localStaffPinKey;
  const staffAuth = washLive ? createWashStaffAuth(db, transact, washEmployeeProfile, wakeNotificationStreams)
    : branchType === 'service' ? createWashStaffAuth(db, transact, serviceEmployeeProfile, wakeNotificationStreams, {
      enterprise: 'service',
      pinKey: () => serviceStaffPinKey ?? (localStaffPinKey ??= databasePath === ':memory:'
        ? randomBytes(32) : fileMasterKey(`${databasePath}.service-staff-pin.key`, true)),
    }) : detailing ? createWashStaffAuth(db, transact, serviceEmployeeProfile, wakeNotificationStreams, { enterprise: 'service' }) : null;

  function transact(operation, { readOnly = false } = {}) {
    db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function enterpriseKey(value) {
    if (typeof value !== 'string' || !Object.hasOwn(enterprises, value)) {
      throw new RequestError(400, 'Выберите предприятие.');
    }
    if (branchEnterprise && value !== branchEnterprise) throw new RequestError(404, 'Раздел недоступен в этом филиале.');
    return value;
  }

  function catalogFor(enterprise) {
    const catalog = { bays: [], employees: [], services: [] };
    const { staff } = staffScopes[enterprise];
    const staffGroups = new Map(staff.groups().map((group) => [group.id, group]));
    for (const row of statements.catalog.all(enterprise)) {
      const item = JSON.parse(row.document);
      if (enterprise === 'service' && row.type === 'services') {
        if ((item.kind ?? 'service') === 'service') item.duration = storedDurationMinutes(item.duration);
        else delete item.duration;
      }
      if (row.type === 'employees') {
        item.phone ??= '';
        item.position ??= '';
        item.workdays ??= [];
      }
      catalog[row.type].push(row.type === 'employees' ? staff.decorateEmployee(item, staffGroups) : item);
    }
    if (enterprise === 'service') catalog.bodyParts = statements.bodyParts.all();
    else {
      const projection = washSetup?.view();
      if (projection) Object.assign(catalog, projection);
      else catalog.vehicleCategories = statements.vehicleCategories.all();
      catalog.washCheckoutSettings = washCheckout.view();
      catalog.washHours = washHours.view();
    }
    return catalog;
  }

  function documentFromRow({ document }) {
    return JSON.parse(document);
  }

  function managedBays(enterprise, { includeRemoved = false } = {}) {
    enterpriseKey(enterprise);
    return statements.managedBays.all(enterprise, Number(includeRemoved)).map(({ id, document, deletedAt }) => ({
      id, name: JSON.parse(document).name, active: !deletedAt,
    }));
  }

  function workplaceRevision(entries) {
    return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  }

  function servicePosts() {
    const posts = managedBays('service');
    return { posts, revision: workplaceRevision(posts) };
  }

  function requireVacantServicePost(id, name, removing = false) {
    const bookingOptions = { detailing, profile: detailing ? serviceSettings.enterpriseProfile() : undefined };
    const blocker = statements.serviceOrdersAtBay.all(id).map(orderFromRow).find((order) =>
      order.status === 'in_progress' || order.status === 'scheduled' || (removing && order.status === 'waiting') ||
      (order.status === 'queued' && serviceBookingRange(order, bookingOptions)));
    if (!blocker) return;
    const action = removing ? 'удалением' : 'отключением';
    const error = new RequestError(409, `На посту «${name}» есть запись или незавершённая работа по наряду № ${blocker.number}. Перенесите запись или завершите работу перед ${action} поста.`,
      'SERVICE_POST_HAS_BOOKINGS', { field: 'bayId', orderId: blocker.id, orderNumber: blocker.number });
    error.conflict = { bayId: id };
    throw error;
  }

  function saveManagedBays(enterprise, input, actorId, { requireRevision = enterprise === 'service', allowRemove = false } = {}) {
    enterpriseKey(enterprise);
    const service = enterprise === 'service';
    const entries = service ? input?.posts : input?.boxes;
    const genitive = service ? 'постов' : 'боксов';
    const itemName = service ? 'поста' : 'бокса';
    const changedCode = service ? 'SERVICE_POSTS_CHANGED' : 'WASH_BOXES_CHANGED';
    if (!Array.isArray(entries) || entries.length > 500) {
      throw new RequestError(400, `Передайте список из не более 500 ${genitive}.`);
    }
    const removedIds = input?.removedIds === undefined ? [] : input.removedIds;
    if (!Array.isArray(removedIds) || removedIds.length > 500 || (!allowRemove && removedIds.length) ||
        removedIds.some((id) => typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) || new Set(removedIds).size !== removedIds.length) {
      throw new RequestError(400, 'Проверьте список постов для удаления.');
    }
    const savedBoxes = transact(() => {
      if (requireRevision && input.revision !== workplaceRevision(managedBays(enterprise))) {
        throw new RequestError(409, service
          ? 'Список постов изменился. Откройте настройки постов снова и повторите сохранение.'
          : 'Список боксов изменился. Обновите его и повторите сохранение.', changedCode);
      }
      const current = new Map(statements.managedBays.all(enterprise, 0).map((row) => [row.id, row]));
      const seen = new Set(removedIds);
      for (const id of removedIds) {
        const row = current.get(id);
        if (!row) throw new RequestError(409, `Список ${genitive} изменился. Обновите его и повторите сохранение.`, changedCode);
        requireVacantServicePost(id, documentFromRow(row).name, true);
      }
      const names = new Set();
      const now = new Date().toISOString();
      const next = entries.map((box) => {
        if (!box || typeof box !== 'object' || Array.isArray(box) ||
            (box.id !== undefined && (typeof box.id !== 'string' || !/^[\w-]{1,100}$/.test(box.id))) ||
            (box.active !== undefined && typeof box.active !== 'boolean')) {
          throw new RequestError(400, `Проверьте данные ${itemName}.`);
        }
        const id = box.id ?? randomUUID();
        const previous = current.get(id);
        if (box.id !== undefined && !previous) throw new RequestError(409, `Список ${genitive} изменился. Обновите его и повторите сохранение.`, changedCode);
        if (seen.has(id)) throw new RequestError(400, `Каждый ${service ? 'пост' : 'бокс'} должен быть указан один раз.`);
        seen.add(id);
        const name = requireText(box.name, `название ${itemName}`, 160);
        const active = box.active ?? !previous?.deletedAt;
        const nameKey = name.toLocaleLowerCase('ru');
        if (active && names.has(nameKey)) {
          throw new RequestError(409, `Названия действующих ${genitive} должны различаться.`,
            service ? 'SERVICE_POST_NAME_DUPLICATE' : 'WASH_BOX_NAME_DUPLICATE');
        }
        if (active) names.add(nameKey);
        if (!active && previous && !previous.deletedAt) {
          if (service) {
            requireVacantServicePost(id, name);
          } else if (statements.washOrdersAtBay.get(id)) {
            throw new RequestError(409, `В боксе «${name}» есть запись или незавершённая работа. Перенесите или завершите её перед отключением бокса.`, 'WASH_BOX_HAS_BOOKINGS');
          }
        }
        return { id, name, active, previous };
      });
      if ([...current.keys()].some((id) => !seen.has(id))) {
        throw new RequestError(409, `Список ${genitive} изменился или неполный. Для отключения укажите неактивный статус ${itemName}.`, changedCode);
      }
      for (const id of removedIds) statements.removeServicePost.run(now, now, id);
      for (const [rank, { id, name, active, previous }] of next.entries()) {
        const item = { ...(previous ? documentFromRow(previous) : {}), id, name };
        statements.putManagedBay.run(enterprise, id, JSON.stringify(item), active ? null : previous?.deletedAt ?? now, rank + 1);
      }
      if (service) {
        const configuration = servicePosts();
        audit('service', 'bays', 'service.posts_updated', {
          actorId, posts: configuration.posts, ...(removedIds.length > 0 && { removedPostIds: removedIds }),
        }, now);
        return configuration;
      }
      const boxes = managedBays('wash');
      audit('wash', 'bays', 'wash.boxes_updated', { actorId, boxes }, now);
      return boxes;
    });
    if (washLive) wakeNotificationStreams();
    return savedBoxes;
  }

  function washBoxes() { return managedBays('wash'); }
  function saveWashBoxes(input, actorId, options) { return saveManagedBays('wash', input, actorId, options); }
  function saveServicePosts(input, actorId) { return saveManagedBays('service', input, actorId); }

  function readWorkplaces() {
    if (branchEnterprise === 'wash') {
      const workplaces = washBoxes();
      return { enterprise: branchType, workplaces, revision: workplaceRevision(workplaces) };
    }
    const { posts, revision } = servicePosts();
    return { enterprise: branchType, workplaces: posts, revision };
  }

  function saveWorkplaces({ revision, workplaces, removedIds }, actorId) {
    if (typeof revision !== 'string' || !/^[a-f\d]{64}$/.test(revision)) {
      throw new RequestError(400, 'Откройте текущий список рабочих мест перед сохранением.');
    }
    if (!Array.isArray(workplaces) || workplaces.length > 500 || workplaces.some((entry) => typeof entry?.active !== 'boolean')) {
      throw new RequestError(400, 'Передайте список рабочих мест с признаком активности каждого.');
    }
    if (branchEnterprise === 'wash') {
      const boxes = saveWashBoxes({ revision, boxes: workplaces, removedIds }, actorId, { requireRevision: true });
      return { enterprise: branchType, workplaces: boxes, revision: workplaceRevision(boxes) };
    }
    const saved = saveManagedBays('service', { revision, posts: workplaces, removedIds }, actorId, { allowRemove: true });
    wakeNotificationStreams();
    return { enterprise: branchType, workplaces: saved.posts, revision: saved.revision };
  }

  function orderFromRow(row) {
    const order = documentFromRow(row);
    if (order.enterprise === 'service') {
      order.status = storedOrderStatus(order);
      order.vin ??= '';
      order.productionYear = readProductionYear(order.productionYear);
      for (const item of order.items ?? []) {
        if ((item.kind ?? 'service') === 'service') item.duration = storedDurationMinutes(item.duration);
        else delete item.duration;
      }
    }
    return order;
  }

  function audit(enterprise, id, event, details, now) {
    statements.audit.run(enterprise, now, id, event, JSON.stringify(details));
  }

  function closeMotivationMonths(now, enterprise = 'service') {
    const { staff, months } = staffScopes[enterprise];
    if (!months.needsClose(now)) return;
    months.close(now, statements.motivationEmployees.all(enterprise).map(documentFromRow), staff.groups());
  }

  function washOrderPayrollKopecks(order) {
    const amounts = new Map();
    for (const { employeeId, amount } of order.motivationAccruals ?? []) {
      const kopecks = Math.round(amount * 100);
      if (employeeId && Number.isSafeInteger(kopecks)) amounts.set(employeeId, (amounts.get(employeeId) ?? 0) + kopecks);
    }
    return amounts;
  }

  function qualifiesForAutoWashPayroll(order, startsAt) {
    if (!Number.isFinite(startsAt) || order.washRetailSale || order.washPayrollClosedAt) return false;
    return !(Date.parse(order.completedAt) < startsAt) &&
      (order.motivationAccruals ?? []).every(({ stamp }) => Date.parse(stamp) >= startsAt);
  }

  function automaticWashPayrollPolicy() {
    return staffPayrollPolicy('wash', new Set(seniorPayrollEmployeeIds?.() ?? []));
  }

  function payrollBalancesForState(enterprise, snapshot, now) {
    const balances = employeePayrollBalances(snapshot, now);
    if (enterprise !== 'wash' || branchEnterprise !== 'wash') return balances;
    const startsAt = Date.parse(washCheckout.autoPayrollPayoutSince());
    if (!Number.isFinite(startsAt)) return balances;

    const pending = new Map();
    for (const order of snapshot.orders) {
      if (['delivered', 'cancelled'].includes(storedOrderStatus(order)) || !qualifiesForAutoWashPayroll(order, startsAt)) continue;
      for (const [employeeId, amount] of washOrderPayrollKopecks(order)) {
        if (amount > 0) pending.set(employeeId, (pending.get(employeeId) ?? 0) + amount);
      }
    }
    const policy = automaticWashPayrollPolicy();
    return balances.map((balance) => {
      const pendingKopecks = pending.get(balance.employeeId);
      return pendingKopecks && !policy.isSeniorEmployee(balance.employeeId)
        ? { ...balance, pendingAutoPayoutKopecks: pendingKopecks, amountKopecks: Math.max(0, balance.amountKopecks - pendingKopecks) }
        : balance;
    });
  }

  function readPayrollBalances(enterprise, now, employees) {
    const { staff, months } = staffScopes[enterprise];
    return payrollBalancesForState(enterprise, {
      orders: statements.orders.all(enterprise).map(orderFromRow),
      employeeMotivationAccruals: [...months.entries(), ...staff.accruals()],
      employeePayouts: staff.payouts(),
      employees,
    }, now);
  }

  function activeBranchEmployee(id) {
    if (branchEnterprise !== 'wash') return serviceEmployeeActive(id);
    const employee = washEmployeeProfile(id);
    return Boolean(employee && !employee.dismissedAt);
  }

  function teamPayrollBalances(employeeIds, now) {
    const enterprise = enterpriseKey(branchEnterprise);
    const readOnly = !staffScopes[enterprise].months.needsClose(now);
    return transact(() => {
      const activeIds = employeeIds.filter(activeBranchEmployee);
      if (!activeIds.length) return [];
      if (!readOnly) closeMotivationMonths(now, enterprise);
      const balances = readPayrollBalances(enterprise, now, activeIds.map((id) => ({ id })));
      const included = new Set(activeIds);
      return balances.filter(({ employeeId }) => included.has(employeeId));
    }, { readOnly });
  }

  function settleEmployeePayroll(enterprise, input, actor, seniorPayrollAccess, authorizeEmployee, workspaceManagerIds) {
    const { staff } = staffScopes[enterprise];
    const { expectedKopecks, amountKopecks = expectedKopecks } = input;
    const employeeId = requireText(input.employeeId, 'сотрудник', 100);
    const requestId = requireText(input.requestId, 'код выплаты', 100);
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestId) ||
        !Number.isSafeInteger(expectedKopecks) || !Number.isSafeInteger(amountKopecks) ||
        amountKopecks <= 0 || amountKopecks > expectedKopecks) {
      throw new RequestError(400, 'Проверьте сотрудника и сумму выплаты.');
    }
    const now = new Date().toISOString();
    const record = transact(() => {
      authorizeEmployee?.(employeeId);
      const policy = staffPayrollPolicy(enterprise, seniorPayrollAccess?.(), workspaceManagerIds?.());
      if (policy?.isSeniorEmployee(employeeId)) throw policy.denied();
      const previous = staff.findPayout(requestId);
      if (!previous) {
        closeMotivationMonths(now, enterprise);
        const balance = readPayrollBalances(enterprise, now).find((row) => row.employeeId === employeeId);
        if (balance?.amountKopecks !== expectedKopecks) {
          throw new RequestError(409, 'Сумма к выплате изменилась. Проверьте обновлённый остаток.', 'STAFF_PAYROLL_BALANCE_CHANGED');
        }
      }
      const { saved, changed } = staff.savePayout({
        employeeId, requestId, amount: amountKopecks / 100, kind: 'salary',
        paidOn: previous?.paidOn ?? dateKey.format(new Date(now)),
        note: amountKopecks < expectedKopecks ? 'Частичная выплата зарплаты' : 'Выплата начисленного остатка',
      }, now, actor, policy);
      if (changed) audit(enterprise, saved.id, 'staff.payout_recorded', { employeeId: saved.employeeId, actor }, now);
      return saved;
    });
    wakeNotificationStreams();
    return record;
  }

  function recordClosedWashPayroll(order, existing, now, actor) {
    if (branchEnterprise !== 'wash' || order.enterprise !== 'wash' || !existing || order.washPayrollClosedAt ||
        storedOrderStatus(order) !== 'delivered' || storedOrderStatus(existing) === 'delivered') return;
    const startsAt = Date.parse(washCheckout.autoPayrollPayoutSince());
    const eligible = Date.parse(now) >= startsAt && qualifiesForAutoWashPayroll(order, startsAt);
    order.washPayrollClosedAt = now;
    if (!eligible) return;

    const paidOn = dateKey.format(new Date(now));
    const payoutActor = actor?.id ? actor : { id: null, name: 'Автоматически при закрытии заказа' };
    const policy = automaticWashPayrollPolicy();
    for (const [employeeId, amountKopecks] of washOrderPayrollKopecks(order)) {
      if (amountKopecks <= 0 || !Number.isSafeInteger(amountKopecks) || policy.isSeniorEmployee(employeeId)) continue;
      const id = staffScopes.wash.staff.recordOrderPayout({ employeeId, amountKopecks, paidOn, orderNumber: order.number }, now, payoutActor);
      audit('wash', id, 'staff.payout_recorded', { employeeId, orderId: order.id, automatic: true, actor: payoutActor }, now);
    }
  }

  function applyOrderMotivation(order, existing, now, employees, actor) {
    const dailyCompletion = markDailyWorkCompletion(order, existing, now, { detailing });
    const mayAccrue = order.status === 'ready' || order.status === 'delivered' || (order.total > 0 && order.paid >= order.total);
    const hasJournal = mayAccrue || existing?.motivationSnapshots?.length || existing?.motivationAccruals?.length;
    const movesWork = !['delivered', 'cancelled'].includes(order.status) && existing?.status !== order.status;
    const checkAllocation = detailing && order.detailPayBasis === detailingTeamPayBasis && order.status !== 'cancelled' &&
      (existing?.detailPayBasis !== order.detailPayBasis || movesWork || existing?.total !== order.total ||
        JSON.stringify(existing?.detailPerformers) !== JSON.stringify(order.detailPerformers));
    if (!hasJournal && !checkAllocation) return;
    const { enterprise } = order;
    const { staff } = staffScopes[enterprise];
    const people = employees ?? statements.motivationEmployees.all(enterprise).map(documentFromRow);
    const schemes = staff.groups().filter(({ kind }) => kind === 'motivation');
    if (checkAllocation && detailingTeamShare(order.detailPerformers ?? [], people, schemes, existing?.motivationSnapshots) > 100) {
      throw new RequestError(400, 'Сумма процентов команды по заказу не может превышать 100%.',
        'DETAILING_TEAM_SHARE_EXCEEDED', { field: 'detailPerformers' });
    }
    if (!hasJournal) return;
    const employeeById = new Map(people.map((item) => [item.id, item]));
    const schemeById = new Map(schemes.map((item) => [item.id, item]));
    if (dailyCompletion) staff.recordDailyAccruals(order, dailyCompletion, employeeById, schemeById);
    const journal = syncOrderMotivation(order, existing, employeeById, schemeById, now, { enterprise, detailing });
    if (journal) {
      order.motivationSnapshots = journal.snapshots;
      order.motivationAccruals = journal.entries;
      if (journal.detailMotivationScope) order.detailMotivationScope = journal.detailMotivationScope;
    }
    recordClosedWashPayroll(order, existing, now, actor);
  }

  function hasIncompleteDetailingContact(order) {
    return detailing && order.detailIntakePending && Boolean(detailingClientIssue(order));
  }

  function storeOrder(order, refreshClient = true, previous = null) {
    const { enterprise, id, number, plate, clientName, phone, vehicle, productionYear, clientNote, vin, updatedAt, ownerId } = order;
    if (refreshClient && enterprise === 'wash' && !order.washRetailSale) syncWashOrderClient(order, previous);
    statements.putOrder.run(enterprise, id, number, JSON.stringify(order));
    if (refreshClient && enterprise === 'service' && !order.serviceInspectionPending && !hasIncompleteDetailingContact(order)) {
      if (plate) statements.upsertClient.run(enterprise, plateKey(plate), randomUUID(), clientName, phone, plate, vehicle, productionYear ?? null, clientNote, vin ?? '', updatedAt, ownerId ?? null);
      serviceRecords.fillOrderOwnerPhone(order, previous);
    }
    return order;
  }

  function syncWashOrderDurations(services, now) {
    const durations = new Map(services.map(({ id, duration }) => [id, duration]));
    if (!durations.size) return 0;
    let updated = 0;
    for (const row of statements.washCalendarOrders.all()) {
      const order = documentFromRow(row);
      if (storedOrderStatus(order) === 'delivered') continue;
      let changed = false;
      for (const item of order.items ?? []) {
        if (item.kind && item.kind !== 'service') continue;
        const duration = durations.get(item.serviceId);
        if (!Number.isInteger(duration) || item.duration === duration) continue;
        item.duration = duration;
        changed = true;
      }
      if (!changed) continue;
      order.updatedAt = nextOrderTime(now, order);
      storeOrder(order, false);
      updated++;
    }
    return updated;
  }

  function getOrder(enterprise, id) {
    const row = statements.findOrder.get(enterprise, id);
    if (!row) throw new RequestError(404, 'Заказ не найден в этом предприятии.');
    return orderFromRow(row);
  }

  function nextOrderTime(now, existing) {
    const updated = Date.parse(existing?.updatedAt);
    return Date.parse(now) <= updated ? new Date(updated + 1).toISOString() : now;
  }

  function rejectManualCardPayment(method) {
    if (method === 'card') {
      throw new RequestError(403, 'Оплату картой можно провести только через подключённые терминал и кассу.', 'CARD_TERMINAL_REQUIRED');
    }
  }

  function applyPayment(enterprise, orderId, input, now, session, { autoCloseWash = true, source = 'manual', authorizeSbpPayment } = {}) {
    if (source !== 'terminal') terminalCheckout?.guard(orderId);
    const order = getOrder(enterprise, orderId);
    const paidAt = nextOrderTime(now, order);
    const actor = orderActor(session);
    const saved = recordPayment(order, input, paidAt, {
      afterDelivery: enterprise === 'service' && order.status === 'delivered', actor,
    });
    if (saved === order) return order;
    if (source !== 'sbp') sbpCheckout?.guard(orderId);
    const payment = saved.payments.at(-1);
    if (source !== 'terminal' && source !== 'sandbox') rejectManualCardPayment(payment.method);
    if (payment.method === 'sbp') authorizeSbpPayment?.();
    audit(enterprise, saved.id, 'payment.recorded', payment, paidAt);
    if (autoCloseWash && enterprise === 'wash' && saved.status === 'ready' && saved.paid === saved.total &&
        !saved.items.some(({ approval }) => approval === 'pending')) {
      saved.status = 'delivered';
      saved.deliveredAt = paidAt;
      if (saved.washRetailSale) inventory.syncOrder(order, saved, paidAt, { issueAll: true });
      audit(enterprise, saved.id, 'order.delivered', { previousStatus: order.status, actor }, paidAt);
    }
    applyOrderMotivation(saved, order, paidAt, undefined, actor);
    return storeOrder(saved, false);
  }

  function rejectManualDemoPaymentChange(demoPayments, order, paymentId) {
    if (!demoPayments) return;
    const payment = order.payments?.find(({ id }) => id === paymentId);
    if (payment && demoPayments.isManagedPayment(order.id, payment)) {
      throw new RequestError(409, 'Проведите возврат тестовой оплаты через подключение оплаты.', 'DEMO_PAYMENT_MANAGED');
    }
  }

  function rejectPendingDemoPayment(demoPayments, orderId) {
    if (demoPayments?.hasPendingOrderOperation(orderId)) {
      throw new RequestError(409, 'По заказу есть незавершённая тестовая операция. Сначала проверьте её статус.', 'DEMO_PAYMENT_PENDING');
    }
  }

  function rejectManualPrepaymentSettlement(demoPayments, enterprise, orderId, closing) {
    if (!demoPayments) return;
    const order = getOrder(enterprise, orderId);
    if (closing && storedOrderStatus(order) === 'delivered') return;
    if (demoPayments.getSettlement(orderId, order).hasPrepayment) {
      throw new RequestError(409, 'Проведите оплату или закрытие в демо-кассе, чтобы учесть предоплату.', 'DEMO_SETTLEMENT_REQUIRED');
    }
  }

  function applyRefund(enterprise, orderId, input, now, session, demoPayments) {
    terminalCheckout?.guard(orderId, input.paymentId);
    sbpCheckout?.guard(orderId, input.paymentId);
    const order = getOrder(enterprise, orderId);
    rejectManualDemoPaymentChange(demoPayments, order, input.paymentId);
    rejectPendingDemoPayment(demoPayments, orderId);
    const refundedAt = nextOrderTime(now, order);
    const saved = recordRefund(order, input, refundedAt, orderActor(session));
    if (saved === order) return order;
    applyOrderMotivation(saved, order, refundedAt);
    audit(enterprise, saved.id, 'payment.refunded', saved.refunds.at(-1), refundedAt);
    return storeOrder(saved, false);
  }

  function requirePhotoRemovalAccess(authContext) {
    if (!inspectionEnabled) throw new RequestError(404, 'Удаление фотографий доступно в приёмке детейлинга.');
    if (authContext.photoEmployeeId?.() !== undefined) throw new RequestError(403, 'У вас нет права удалять фотографии приёмки.');
  }

  function requirePhotoRemovalOpen(order) {
    if (['delivered', 'cancelled'].includes(storedOrderStatus(order))) {
      throw new RequestError(409, 'Фотографии приёмки можно удалять только в открытом наряде.', 'ORDER_PHOTO_DELETE_CLOSED');
    }
  }

  function removeOrderIntakePhoto(orderId, photoId, version, now, session) {
    const order = getOrder('service', orderId);
    requirePhotoRemovalOpen(order);
    requireOrderVersion(order, version);
    if (order.items.some(({ approvalPhotoId }) => approvalPhotoId === photoId)) {
      throw new RequestError(409, 'Эта фотография используется для согласования работ.', 'ORDER_PHOTO_USED_FOR_APPROVAL');
    }
    const updatedAt = nextOrderTime(now, order);
    const archiveAt = orderActions.hasDocumentPhoto(orderId, photoId) ? updatedAt : undefined;
    orderPhotos.removeIntakePhoto(orderId, photoId, { archiveAt });
    const detailDefects = withoutDetailingPhoto(order.detailDefects, photoId);
    audit('service', orderId, 'order.photo_removed', { photoId, stage: 'intake', actor: orderActor(session) }, updatedAt);
    return storeOrder({ ...order, detailDefects, updatedAt }, false);
  }

  function requireOrderVersion(order, version) {
    if (version !== order.updatedAt) {
      const record = order.enterprise === 'wash' ? 'Заказ' : 'Наряд';
      throw new RequestError(409, record + ' изменился с момента открытия. Обновите данные и повторите действие.', 'ORDER_VERSION_CHANGED');
    }
  }

  async function confirmServiceOrderAction(request, authContext, { allowLegacyWithoutVersion = false } = {}) {
    const { requireServiceSession, confirmOrderPassword } = authContext;
    const session = requireServiceSession(request);
    const requirePermission = (active) => {
      if (active.canEditClosedOrders !== true) {
        throw new RequestError(403, 'Это действие доступно владельцу или управляющему.');
      }
    };
    const recheckSession = () => {
      const active = requireServiceSession(request);
      if (session.editScope ? active.editScope !== session.editScope : active !== session) {
        throw new RequestError(401, 'Войдите в сервис повторно.');
      }
      requirePermission(active);
      return active;
    };
    requirePermission(session);
    const input = await requestBody(request, 4096);
    if ((input.enterprise ?? 'service') !== 'service') throw new RequestError(404, 'Раздел доступен только в автосервисе.');
    const legacy = !Object.hasOwn(input, 'confirmed') && typeof input.password === 'string' && confirmOrderPassword;
    if (input.confirmed !== true && !legacy) {
      throw new RequestError(403, 'Подтвердите действие с заказ-нарядом.', 'ORDER_CONFIRMATION_REQUIRED');
    }
    const version = legacy && allowLegacyWithoutVersion && !Object.hasOwn(input, 'expectedUpdatedAt')
      ? null : requireText(input.expectedUpdatedAt, 'версию наряда', 100);
    const active = recheckSession();
    if (!legacy) return { active, version };
    await confirmOrderPassword(active, input.password, request);
    return { active: recheckSession(), version };
  }

  function deleteServiceOrder(id, version, now, session) {
    terminalCheckout?.guard(id);
    sbpCheckout?.guard(id);
    const archived = statements.findDeletedOrder.get(id);
    if (archived) return { ok: true, id, number: archived.number };
    const order = getOrder('service', id);
    requireOrderVersion(order, version);
    if (order.payments?.length || order.refunds?.length || order.paid > 0) {
      throw new RequestError(409, 'В наряде есть принятые платежи или возвраты. Такой наряд нельзя удалить.',
        'ORDER_DELETE_PAYMENTS_EXIST', { field: 'payments' });
    }
    const stockItems = inventory.issuedOrderStock(order);
    const purchased = order.items.filter(({ procurementStatus }) => ['received', 'issued'].includes(procurementStatus));
    if (stockItems.length || purchased.length) {
      const hasIssuedStock = stockItems.length > 0;
      const action = hasIssuedStock
        ? { field: 'stock', itemIds: stockItems.map(({ id }) => id), stockItems }
        : { field: 'procurement', itemIds: purchased.map(({ id }) => id) };
      const delivered = storedOrderStatus(order) === 'delivered';
      if (delivered) {
        // The active account has already confirmed deletion for this revision.
        action.editAccess = { ...createOrderEditGrant(orderEditSession(session), order, orderEditScope), updatedAt: order.updatedAt };
      }
      let message = 'В наряде есть полученные или выданные позиции закупки. Если запчасти фактически вернули поставщику, установите в выделенных строках статус закупки «Отменено», сохраните наряд и повторите удаление.';
      if (hasIssuedStock) {
        message = delivered
          ? 'В сохранённой версии наряда указанные позиции списаны со склада. Если материалы фактически вернулись, скорректируйте позиции и сохраните наряд перед удалением.'
          : 'По наряду уже выданы материалы. Если они фактически вернулись на склад, отмените заказ перед удалением.';
      }
      // Commit the edit grant while returning a conflict for the deletion itself.
      return new RequestError(409, message, hasIssuedStock ? 'ORDER_DELETE_STOCK_ISSUED' : 'ORDER_DELETE_PROCUREMENT_RECEIVED', action);
    }
    const accruals = new Map();
    for (const { employeeId, amount } of payoutAccruals([order])) {
      accruals.set(employeeId, (accruals.get(employeeId) ?? 0) + Math.round(amount * 100));
    }
    if ([...accruals.values()].some((amount) => amount > 0)) {
      throw new RequestError(409, 'В наряде есть начисления сотрудникам. Скорректируйте начисления в наряде перед удалением.',
        'ORDER_DELETE_ACCRUALS_EXIST');
    }

    now = nextOrderTime(now, order);
    const actor = orderActor(session);
    statements.archiveOrder.run(now, id);
    // Keep the stock rows on the cancellation snapshot so the same reservation logic can release them.
    const cancelled = { ...order, status: 'cancelled' };
    inventory.syncOrder(order, cancelled, now);
    procurement.syncOrder(order, cancelled, now, { actor });
    orderActions.revokeOrderLinks(id);
    for (const bucket of offline.discardOrderDrafts(id, now)) orderPhotos.remove(bucket);
    statements.removeOrder.run(id);
    audit('service', id, 'order.deleted', { actor, number: order.number, previousStatus: order.status }, now);
    return { ok: true, id, number: order.number };
  }

  function voidServicePayment(id, paymentId, version, now, session, demoPayments) {
    terminalCheckout?.guard(id, paymentId);
    sbpCheckout?.guard(id, paymentId);
    const order = getOrder('service', id);
    rejectManualDemoPaymentChange(demoPayments, order, paymentId);
    rejectPendingDemoPayment(demoPayments, id);
    if (!order.voidedPayments?.some((payment) => payment.id === paymentId)) requireOrderVersion(order, version);
    now = nextOrderTime(now, order);
    const actor = orderActor(session);
    const saved = voidPayment(order, paymentId, now, actor);
    if (saved === order) return order;
    applyOrderMotivation(saved, order, now);
    const { amount, method } = saved.voidedPayments.at(-1);
    audit('service', id, 'payment.voided', { paymentId, amount, method, actor }, now);
    return storeOrder(saved, false);
  }

  function migrateWashCatalog() {
    for (const category of washVehicleCategories) statements.insertVehicleCategory.run(category.id, category.type, category.name);
    for (const service of catalogFor('wash').services) {
      if (service.vehicleCategoryId) continue;
      for (const category of washVehicleCategories) {
        const id = washServiceId(service.id, category.id);
        const categorized = { ...service, id, vehicleCategoryId: category.id, repeatable: false };
        const statement = id === service.id ? statements.putCatalogItem : statements.insertCatalogItem;
        statement.run('wash', 'services', id, JSON.stringify(categorized));
      }
    }
  }

  function seed() {
    for (const [enterprise, catalog] of Object.entries(enterprises)) {
      if (branchEnterprise && enterprise !== branchEnterprise) continue;
      transact(() => {
        const initialized = statements.enterprise.get(enterprise);
        if (!initialized) {
          statements.addEnterprise.run(enterprise, 1001);
          for (const [type, entries] of Object.entries(catalog)) {
            if (!demo && type !== 'bays') continue;
            if (!demo && branchEnterprise === 'wash' && type === 'bays') continue;
            for (const entry of entries) statements.putCatalogItem.run(enterprise, type, entry.id, JSON.stringify(entry));
          }
        }
        if (enterprise === 'wash') {
          const setup = washSetup.view();
          if (setup) {
            const now = new Date().toISOString();
            const orderCount = syncWashOrderDurations(setup.services, now);
            if (orderCount) audit(enterprise, 'wash-setup', 'catalog.wash_durations_synced', { orderCount, version: setup.washSetup.version }, now);
          } else if (branchEnterprise === 'wash' && !demo && !initialized && !statements.legacyWashCatalog.get()) {
            washSetup.initialize([], []);
          } else {
            migrateWashCatalog();
            const legacy = catalogFor('wash');
            washSetup.initialize(legacy.vehicleCategories, legacy.services);
          }
        }
        if (initialized || !demo) return;
        const orderCatalog = enterprise === 'wash' ? catalogFor('wash') : catalog;
        const samples = demoData(enterprise);
        for (const input of samples.orders) {
          const number = statements.incrementNumber.get(enterprise).number;
          const { payment, status, startedAt, completedAt, deliveredAt, notifiedAt, ...fields } = input;
          const order = {
            ...saveOrderFields(null, status === 'scheduled' ? { ...fields, status } : fields, enterprise, orderCatalog, input.createdAt),
            id: `${enterprise}-${number}`,
            number,
            status,
            startedAt: startedAt ?? null,
            completedAt: completedAt ?? null,
            deliveredAt: deliveredAt ?? null,
            notifiedAt: notifiedAt ?? null,
            updatedAt: deliveredAt ?? completedAt ?? startedAt ?? input.createdAt,
          };
          order.payments = payment ? [{ ...payment, id: randomUUID() }] : [];
          order.paid = paidAmount(order.payments);
          if (enterprise === 'service') order.estimateHistory = withEstimateSnapshot(order, input.createdAt);
          storeOrder(order);
        }
        for (const item of samples.expenses) {
          const expense = { ...item, id: randomUUID(), createdAt: new Date().toISOString() };
          statements.addExpense.run(enterprise, expense.id, JSON.stringify(expense));
        }
      });
    }
  }

  seed();

  // Keep the sample bodywork catalog available in demo workspaces.
  if (demo) transact(() => {
    for (const part of serviceBodyParts) statements.insertBodyPart.run(part.id, part.name);
    const activeFolders = new Set(statements.bodyParts.all().map(({ id }) => id));
    for (const operation of serviceBodyOperations) {
      if (!activeFolders.has(operation.bodyPartId)) continue;
      statements.insertCatalogItem.run('service', 'services', operation.id, JSON.stringify(operation));
    }
  });

  function addPreviousPlate(client, plate) {
    const key = plateKey(plate);
    if (key !== plateKey(client.plate) && !client.previousPlates.some((previous) => plateKey(previous) === key)) {
      client.previousPlates.push(plate);
    }
  }

  function clientsFor(enterprise, orders) {
    if (enterprise !== 'service') return statements.washClients.all();
    const clientOrders = detailing ? orders.filter((order) => !hasIncompleteDetailingContact(order)) : orders;
    const clients = [];
    const byVin = new Map();
    for (const row of statements.serviceClients.all(enterprise)) {
      const current = byVin.get(row.vin);
      if (current) {
        addPreviousPlate(current, row.plate);
        current.productionYear ??= row.productionYear;
        current.ownerId ??= row.ownerId;
        continue;
      }
      const client = { ...row, id: row.vin ? `vin-${row.vin}` : row.id, previousPlates: [] };
      if (client.vin) byVin.set(client.vin, client);
      clients.push(client);
    }
    for (const order of clientOrders) {
      if (!order.vin && (!detailing || order.plate)) continue;
      const current = byVin.get(order.vin);
      if (current) {
        addPreviousPlate(current, order.plate);
        current.productionYear ??= order.productionYear;
        current.ownerId ??= order.ownerId;
        continue;
      }
      const client = {
        id: order.vin ? `vin-${order.vin}` : `booking-${order.id}`,
        name: order.clientName,
        phone: order.phone,
        plate: order.plate,
        vehicle: order.vehicle,
        productionYear: order.productionYear,
        note: order.clientNote,
        vin: order.vin,
        ownerId: order.ownerId,
        previousPlates: [],
        ...(!order.vin && { orderIds: [order.id] }),
      };
      if (order.vin) byVin.set(order.vin, client);
      clients.push(client);
    }
    return serviceRecords.mergeClients(clients, clientOrders);
  }

  const directoryChanges = db.prepare('SELECT total_changes() AS count');
  const directoryVersion = db.prepare('PRAGMA data_version');
  let clientDirectory;
  function serviceClientDirectory(orders) {
    const changes = directoryChanges.get().count;
    const version = directoryVersion.get().data_version;
    if (clientDirectory?.changes === changes && clientDirectory.version === version) return clientDirectory;
    const clientOrders = orders ?? statements.clientOrders.all().map((order) => ({
      ...order, vin: order.vin ?? '', productionYear: readProductionYear(order.productionYear),
    }));
    const clients = clientsFor('service', clientOrders);
    clientDirectory = { changes, version, clients, lookup: createClientLookup(clients) };
    return clientDirectory;
  }

  function state(enterprise) {
    const orders = statements.orders.all(enterprise).map(orderFromRow);
    const { staff, months } = staffScopes[enterprise];
    return {
      enterprise,
      ...catalogFor(enterprise),
      clients: enterprise === 'service' ? serviceClientDirectory(orders).clients : clientsFor(enterprise, orders),
      orders,
      expenses: statements.expenses.all(enterprise).map(documentFromRow),
      staffGroups: staff.groups(),
      employeePayouts: staff.payouts(),
      employeeMotivationAccruals: [...months.entries(), ...staff.accruals()],
      ...(branchEnterprise === 'wash' ? {
        archivedBays: washBoxes().filter(({ active }) => !active),
        inventory: inventoryState(),
      } : {}),
      ...(enterprise === 'service' ? {
        archivedBays: managedBays('service', { includeRemoved: true }).filter(({ active }) => !active),
        employeeShifts: serviceRecords.listShifts(),
        enterpriseProfile: serviceSettings.enterpriseProfile(),
        enterpriseCompanies: serviceSettings.enterpriseCompanies(),
        inventory: inventoryState(),
        organizations: organizations.getState(),
      } : {}),
    };
  }

  function serviceBookingState() {
    const orders = statements.serviceBookingOrders.all().map(({ bookingItems, clientOrganizationName, deliveredAt, ...order }) => ({
      ...order,
      enterprise: 'service',
      status: storedOrderStatus({ status: order.status, deliveredAt }),
      productionYear: readProductionYear(order.productionYear),
      clientOrganization: clientOrganizationName ? { name: clientOrganizationName } : null,
      items: JSON.parse(bookingItems).map(item => ({ ...item, duration: storedDurationMinutes(item.duration) })),
    }));
    const { opensAt, closesAt } = serviceSettings.enterpriseProfile();
    return { orders, bays: statements.serviceBookingBays.all(), enterpriseProfile: { opensAt, closesAt } };
  }

  function insertWashClient({ id, name, phone, plate, vehicle, note, vehicleCategoryId, washDiscountId = null }, now) {
    statements.insertWashClient.run(plateKey(plate), id, name, phone, plate, vehicle, note, now, vehicleCategoryId, washDiscountId);
  }

  function updateWashClient({ id, name, phone, plate, vehicle, note, vehicleCategoryId, washDiscountId }, now) {
    statements.updateWashClient.run(plateKey(plate), name, phone, plate, vehicle, note, now, vehicleCategoryId, washDiscountId, id);
  }

  function saveWashClient(id, input, now) {
    const existing = id ? statements.washClientById.get(id) : null;
    if (id && !existing) throw new RequestError(404, 'Клиент автомойки не найден.');
    const plate = normalizedPlate(Object.hasOwn(input, 'plate') ? input.plate : existing?.plate);
    const key = plateKey(plate);
    const matching = statements.washClientByPlate.get(key);
    if (!id && matching) return { ...matching, matchedExisting: true };
    if (matching && matching.id !== id) {
      throw new RequestError(409, 'Автомобиль с таким госномером уже есть в списке клиентов.', 'WASH_CLIENT_PLATE_EXISTS');
    }

    const vehicleCategoryId = Object.hasOwn(input, 'vehicleCategoryId')
      ? optionalText(input.vehicleCategoryId, 'класс автомобиля', 100) || null
      : existing?.vehicleCategoryId ?? null;
    if (vehicleCategoryId && vehicleCategoryId !== existing?.vehicleCategoryId &&
        !selectableWashCategories(catalogFor('wash').vehicleCategories).some(({ id }) => id === vehicleCategoryId)) {
      throw new RequestError(400, 'Выберите действующий класс или подкласс автомобиля.');
    }
    const washDiscountId = Object.hasOwn(input, 'washDiscountId')
      ? optionalText(input.washDiscountId, 'скидка клиента', 100) || null
      : existing?.washDiscountId ?? null;
    if (washDiscountId && washDiscountId !== existing?.washDiscountId &&
        !washCheckout.view().discounts.some(({ id: discountId }) => discountId === washDiscountId)) {
      throw new RequestError(400, 'Выберите скидку клиента из действующего списка.');
    }
    const text = (field, label, max) => Object.hasOwn(input, field)
      ? optionalText(input[field], label, max) : existing?.[field] ?? '';
    const profile = {
      id: id ?? randomUUID(),
      name: text('name', 'имя клиента', 160),
      phone: text('phone', 'телефон', 48),
      plate,
      vehicle: text('vehicle', 'марка и модель', 160),
      note: text('note', 'заметка', 2000),
      vehicleCategoryId,
      washDiscountId,
    };
    if (existing) {
      const oldKey = plateKey(existing.plate);
      if (key !== oldKey) {
        for (const order of statements.unlinkedWashOrders.all()) {
          if (typeof order.plate === 'string' && plateKey(order.plate) === oldKey) {
            statements.linkWashOrderClient.run(id, order.id);
          }
        }
      }
      updateWashClient(profile, now);
    } else {
      insertWashClient(profile, now);
    }
    audit('wash', profile.id, existing ? 'client.updated' : 'client.created', {}, now);
    return profile;
  }

  function deleteClient(enterprise, id, now, actor) {
    const orders = statements.clientOrderReferences.iterate(enterprise, enterprise);
    if (enterprise === 'wash') {
      const current = statements.washClientById.get(id);
      if (!current) throw new RequestError(404, 'Клиент автомойки не найден.');
      const key = plateKey(current.plate);
      for (const { clientId, plate } of orders) {
        if (clientId === id || (!clientId && plate && plateKey(plate) === key)) {
          throw new RequestError(409, 'Карточка клиента связана с заказом.', 'CLIENT_IN_USE');
        }
      }
      statements.deleteWashClient.run(id);
    } else {
      const current = serviceClientDirectory().clients.find((client) => client.id === id);
      serviceRecords.deleteClient(id, current, orders, clientDraftReferences.iterate());
    }
    audit(enterprise, id, 'client.deleted', { actor }, now);
    return { id };
  }

  function syncWashOrderClient(order, previous) {
    const key = plateKey(order.plate);
    const plateChanged = previous && key !== plateKey(previous.plate);
    const linked = !plateChanged && order.clientId ? statements.washClientById.get(order.clientId) : null;
    const client = linked ?? statements.washClientByPlate.get(key);
    if (!client) {
      order.clientId = randomUUID();
      insertWashClient({
        id: order.clientId, name: order.clientName, phone: order.phone, plate: order.plate,
        vehicle: order.vehicle, note: order.clientNote, vehicleCategoryId: order.vehicleCategoryId ?? null,
      }, order.updatedAt);
      return;
    }

    order.clientId = client.id;
    const updateField = (field, current) => order[field] && (!previous || plateChanged || order[field] !== previous[field])
      ? order[field] : current;
    const name = updateField('clientName', client.name);
    const phone = updateField('phone', client.phone);
    const vehicle = updateField('vehicle', client.vehicle);
    const note = updateField('clientNote', client.note);
    if (name !== client.name || phone !== client.phone || vehicle !== client.vehicle || note !== client.note) {
      updateWashClient({ ...client, name, phone, vehicle, note }, order.updatedAt);
    }
  }

  function washClientDiscount(input, existing, discounts) {
    const addingFirstServices = !existing || (
      ['scheduled', 'queued'].includes(existing.status) && !existing.startedAt &&
      !(existing.items ?? []).some((item) => !item.stockProductId && (!item.kind || item.kind === 'service')) &&
      !Object.hasOwn(existing, 'washDiscount') && !(existing.discount > 0)
    );
    if (!addingFirstServices || Object.hasOwn(input, 'washDiscountId') || !hasWashServices(input.items) ||
        input.items.some((item) => item?.washDiscountId)) return null;
    const plate = Object.hasOwn(input, 'plate') ? input.plate : existing?.plate;
    if (typeof plate !== 'string') return null;
    const client = statements.washClientByPlate.get(plateKey(plate));
    const discount = discounts.find(({ id }) => id === client?.washDiscountId);
    return discount?.id ?? null;
  }

  function hasWashServices(items) {
    return Array.isArray(items) && items.some((item) => typeof item?.serviceId === 'string' && !item.stockProductId);
  }

  function inventoryState() {
    return { ...inventory.getState(), procurements: branchEnterprise === 'wash' ? [] : procurement.list() };
  }

  function hasWashReservation(order) {
    return Boolean(order?.scheduledAt && ['scheduled', 'queued'].includes(order.status));
  }

  function isWashWorkActive(order) {
    return ['in_progress', 'waiting'].includes(order?.status);
  }

  function validateWashBooking(existing, order, now) {
    const checkedAt = Date.parse(now);
    const range = washBookingConflictRange(order, checkedAt);
    const previousRange = existing && washBookingConflictRange(existing, checkedAt);
    const key = plateKey(order.plate);
    const samePlacement = previousRange && range && previousRange.start === range.start &&
      existing.bayId === order.bayId && plateKey(existing.plate) === key;
    const changesReservation = hasWashReservation(order) && (
      !hasWashReservation(existing) || !samePlacement || range.end !== previousRange.end
    );
    const startsWork = order.status === 'in_progress' && existing?.status !== 'in_progress';
    const movesWork = isWashWorkActive(order) && order.bayId !== existing?.bayId;
    const takesBay = Boolean(order.bayId && (startsWork || movesWork));
    const changesActiveRange = isWashWorkActive(order) && isWashWorkActive(existing) && range && previousRange &&
      (!samePlacement || range.end > previousRange.end);
    if (!changesReservation && !takesBay && !changesActiveRange) return;

    if (order.bayId && !statements.selectCatalogItem.get('wash', 'bays', order.bayId)) {
      throw new RequestError(409, 'Бокс отключён. Выберите действующий бокс.', 'WASH_BOX_DISABLED');
    }

    if (changesReservation) {
      if (!order.bayId) throw new RequestError(400, 'Выберите бокс для записи.');
      if (!hasWashWorkPlan(order.items) && range.start === range.end) throw new RequestError(400, 'Выберите услуги для записи.');
      const hours = washHours.view();
      if (hours && !washBookingTimeAllowed(range.start, range.end, hours)) {
        throw new RequestError(409, `Запись должна полностью укладываться в рабочие часы мойки (${hours.opensAt}–${hours.closesAt}).`, 'WASH_OUTSIDE_WORKING_HOURS');
      }
    }
  }

  function checkWashWalkIn(order, now) {
    if (order.scheduledAt || !['queued', 'in_progress'].includes(order.status)) return;
    const key = plateKey(order.plate);
    const today = washCalendarDay.format(Date.parse(now));
    for (const row of statements.washCalendarOrders.all()) {
      const other = documentFromRow(row);
      if (other.status === 'scheduled' || plateKey(other.plate) !== key) continue;
      const date = Date.parse(other.scheduledAt || other.createdAt);
      if (!isWashWorkActive(other) && (!Number.isFinite(date) || washCalendarDay.format(date) !== today)) continue;
      const error = new RequestError(409, 'На этот госномер уже есть незавершённый заказ.', 'WASH_ORDER_EXISTS');
      error.conflict = { orderId: other.id, bayId: other.bayId };
      throw error;
    }
  }

  function activeServiceWork(order) {
    return order?.status === 'in_progress';
  }

  class ServiceBookingConflict extends RequestError {
    constructor(bay, other, range) {
      super(409, `${bay} занят нарядом № ${other.number}. Выберите другой пост или время.`, 'SERVICE_BOOKING_CONFLICT',
        { field: 'bayId' });
      this.conflict = { orderId: other.id, orderNumber: other.number, bayId: other.bayId, start: range?.start ?? null, end: range?.end ?? null };
    }
  }

  function checkServiceBooking(existing, order, now, profile, quickBooking, bays) {
    if (quickBooking && !existing && order.status === 'scheduled') {
      if (detailing && !order.bayId) throw new RequestError(400, 'Выберите интервал и пост.', undefined, { field: 'bayId' });
      if (Date.parse(order.scheduledAt) < Date.parse(now)) {
        throw new RequestError(409, 'Этот интервал уже начался. Выберите другое время.', 'SERVICE_BOOKING_CONFLICT',
          { field: 'scheduledAt' });
      }
    }
    const changesBay = (order.bayId ?? null) !== (existing?.bayId ?? null);
    const startsWork = order.status === 'in_progress' && existing?.status !== 'in_progress';
    const takesBay = Boolean(order.bayId && activeServiceWork(order) && (startsWork || changesBay));
    if (takesBay && (changesBay || !activeServiceWork(existing))) order.bayAssignedAt = now;

    const booking = { detailing, profile };
    const range = serviceBookingRange(order, booking);
    const before = existing ? serviceBookingRange(existing, booking) : null;
    const changesCategory = detailing && existing && !serviceBookingCanConflict(order, existing, booking);
    const changesReservation = range && (changesBay || changesCategory || range.start !== before?.start || range.end !== before?.end);
    if (!order.bayId || (!takesBay && !changesReservation)) return;
    const reschedules = detailing && order.status === 'queued' && order.scheduledAt && existing &&
      (range?.start !== before?.start || range?.end !== before?.end);
    if (reschedules) {
      const startAllowed = serviceBookingTimeAllowed(order.scheduledAt, profile);
      const endAllowed = !order.promisedAt || serviceBookingTimeAllowed(order.promisedAt, profile, { closingAllowed: true });
      if (!startAllowed || !endAllowed) {
        throw new RequestError(400, 'Укажите время записи и готовности в рабочие часы филиала.',
          'SERVICE_BOOKING_OUTSIDE_HOURS', { field: startAllowed ? 'promisedAt' : 'scheduledAt' });
      }
    }
    for (const row of statements.serviceOrdersAtBay.all(order.bayId)) {
      const other = orderFromRow(row);
      const canOverlap = detailing ? !serviceBookingCanConflict(order, other, booking) : serviceBookingCanOverlap(order, other);
      if (other.id === order.id || canOverlap) continue;
      const occupied = serviceBookingRange(other, booking);
      if ((takesBay && activeServiceWork(other)) || (range && occupied && overlaps(range.start, range.end, occupied))) {
        const bay = bays.find(({ id }) => id === order.bayId)?.name ?? 'Пост';
        throw new ServiceBookingConflict(bay, other, occupied);
      }
    }
  }

  function checkReceptionShift(input, existing) {
    if (existing?.status === 'queued' && input.status === 'scheduled') {
      throw new RequestError(403, 'Вернуть принятый наряд в календарь может администратор, управляющий или владелец.',
        'SERVICE_BOOKING_COORDINATION_REQUIRED', { field: 'scheduledAt' });
    }
    const newBooking = !existing && (input.status === 'scheduled' ||
      (detailing && input.status === 'queued' && typeof input.scheduledAt === 'string' && input.scheduledAt.trim()));
    if (Object.hasOwn(input, 'bayId') && !newBooking &&
        (optionalText(input.bayId, 'Пост', 100) || null) !== (existing?.bayId ?? null)) {
      throw new RequestError(403, 'Рабочий пост по наряду назначает администратор, управляющий или владелец.',
        'SERVICE_POST_COORDINATION_REQUIRED', { field: 'bayId' });
    }
    if (existing?.status === 'scheduled') {
      const bookingTime = (value) => value === '' || value == null ? null : parseCalendarTime(value);
      const submittedMode = !detailing && Object.hasOwn(input, 'readinessMode');
      const changesMode = submittedMode && input.readinessMode !== serviceReadinessMode(existing);
      const changedTime = ['scheduledAt', 'promisedAt'].find((field) => Object.hasOwn(input, field) &&
        bookingTime(input[field]) !== bookingTime(existing[field])) ?? (changesMode ? 'promisedAt' : null);
      if (changedTime) {
        throw new RequestError(403, 'Время существующей записи меняет администратор, управляющий или владелец.',
          'SERVICE_BOOKING_COORDINATION_REQUIRED', { field: changedTime });
      }
      if (submittedMode) delete input.readinessMode;
    }

    const assignee = (value) => optionalText(value, 'исполнитель', 100) || null;
    const assignmentError = (action) => new RequestError(403,
      'Исполнителей назначает администратор, управляющий или владелец.', 'SERVICE_ASSIGNMENT_COORDINATION_REQUIRED', action);
    if (Object.hasOwn(input, 'employeeId') && assignee(input.employeeId) !== (existing?.employeeId ?? null)) {
      throw assignmentError({ field: 'employeeId' });
    }
    if (detailing && Object.hasOwn(input, 'detailPerformers')) {
      const current = existing?.detailPerformers ?? (existing?.employeeId ? [{ employeeId: existing.employeeId }] : []);
      const requested = readDetailingPerformers(input.detailPerformers);
      if (requested && (requested.length !== current.length ||
          requested.some(({ employeeId }, index) => employeeId !== current[index].employeeId))) {
        throw assignmentError({ field: 'detailPerformers' });
      }
    }
    if (Array.isArray(input.items)) {
      const current = new Map((existing?.items ?? []).map((item) => [item.id, item]));
      for (const item of input.items) {
        if (!item || !Object.hasOwn(item, 'employeeId')) continue;
        const previous = current.get(typeof item.id === 'string' ? item.id.trim() : item.id);
        const requested = assignee(item.employeeId);
        // A new work line may inherit the already assigned order-level employee.
        if (requested !== (previous?.employeeId ?? null) && (previous || requested !== existing?.employeeId)) {
          throw assignmentError({ field: 'employeeId', ...(previous && { itemIds: [previous.id] }) });
        }
      }
    }
  }

  function changeOrder(enterprise, id, input, now, session, {
    decisionSource = 'staff', sourcePhotoBucket = null, vehiclePhoto = null, authorizeSbpPayment, canEditDetailShares,
    inspectionHandoff = false, payrollPolicy,
  } = {}) {
    if (Object.hasOwn(input, 'quickBooking') && typeof input.quickBooking !== 'boolean') {
      throw new RequestError(400, 'Проверьте настройку быстрой записи.');
    }
    const quickBooking = input.quickBooking === true;
    const existing = id ? getOrder(enterprise, id) : null;
    const receptionOrder = enterprise === 'service' && session?.canCoordinateServiceShift === false;
    if (receptionOrder) checkReceptionShift(input, existing);
    if (detailing && canEditDetailShares === false && Array.isArray(input.detailPerformers)) {
      const performers = readDetailingPerformers(input.detailPerformers);
      if (performers?.some(({ percent, rateOverrides }) => percent > 0 || rateOverrides != null)) {
        throw new RequestError(403, 'Проценты начисления может менять владелец или управляющий.',
          'DETAILING_SHARE_FORBIDDEN', { field: 'detailPerformers' });
      }
      if (performers) {
        const currentPerformers = new Map((existing?.detailPerformers ?? []).map((member) => [member.employeeId, member]));
        input.detailPerformers = performers.map((member) => currentPerformers.get(member.employeeId) ?? member);
      }
    }
    if (existing && payrollPolicy?.restrictSeniorPositions && enterprise === 'service') {
      preserveHiddenOrderPayroll(input, existing, payrollPolicy);
    }
    let retailRequestId;
    if (Object.hasOwn(input, 'washRetailSale')) {
      if (id || branchEnterprise !== 'wash' || enterprise !== 'wash' || input.washRetailSale !== true ||
          Object.keys(input).some((field) => !['enterprise', 'washRetailSale', 'items', 'requestId'].includes(field))) {
        throw new RequestError(400, 'Продажа со склада создаётся только из списка товаров автомойки.');
      }
      if (Object.hasOwn(input, 'requestId')) {
        if (typeof input.requestId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(input.requestId)) {
          throw new RequestError(400, 'Проверьте номер запроса на продажу.');
        }
        retailRequestId = input.requestId.toLowerCase();
        const previous = statements.findOrder.get(enterprise, retailRequestId);
        if (previous) {
          const sale = orderFromRow(previous);
          if (sale.washRetailSale && Array.isArray(input.items) && sale.items.length === input.items.length &&
              sale.items.every((line, index) => {
                const item = input.items[index];
                return item && line.stockProductId === item.stockProductId && line.stockWarehouseId === item.stockWarehouseId &&
                  line.quantity === (item.quantity ?? 1);
              })) return sale;
          throw new RequestError(409, 'Состав продажи был изменён. Откройте сохранённую продажу или создайте новую.');
        }
      }
    }
    if (existing?.washRetailSale && vehiclePhoto) {
      throw new RequestError(400, 'Фото автомобиля недоступно для продажи со склада.');
    }
    if (existing) {
      terminalCheckout?.guard(id);
      sbpCheckout?.guard(id);
    }
    if (existing && enterprise === 'service' && input.payment != null && isDeliveryPaymentRetry(existing, input)) return existing;
    if (existing && input.expectedUpdatedAt && input.expectedUpdatedAt !== existing.updatedAt) {
      const record = enterprise === 'wash' ? 'Заказ' : 'Наряд';
      throw new RequestError(409, record + ' изменился с момента открытия. Обновите данные и повторите действие.', 'ORDER_VERSION_CHANGED');
    }
    now = nextOrderTime(now, existing);
    const editingClosed = existing && session?.canEditClosedOrders === true && input.editToken && storedOrderStatus(existing) === 'delivered' &&
      canEditClosedOrder(orderEditSession(session), existing, input.editToken, orderEditScope);
    const serviceProfile = enterprise === 'service' ? serviceSettings.enterpriseProfile() : undefined;
    const actor = orderActor(session);
    const catalog = catalogFor(enterprise);
    if (enterprise === 'wash' && branchEnterprise === 'wash') catalog.washStockProduct = inventory.getProduct;
    if (enterprise === 'wash' && existing?.bayId && (input.bayId === undefined || input.bayId === existing.bayId)) {
      const archived = statements.archivedBay.get('wash', existing.bayId);
      if (archived) catalog.bays.push(documentFromRow(archived));
    }
    const requestedBay = Object.hasOwn(input, 'bayId') ? input.bayId : existing?.bayId;
    const archivedServiceBayRow = enterprise === 'service' && typeof requestedBay === 'string' && requestedBay
      ? statements.archivedBay.get('service', requestedBay.trim()) : null;
    const archivedServiceBay = archivedServiceBayRow && documentFromRow(archivedServiceBayRow);
    const inactivePostError = () => new RequestError(409, `Пост ${archivedServiceBay?.workplaceRemovedAt ? 'удалён' : 'отключён'}. Выберите действующий пост.`,
      'SERVICE_POST_INACTIVE', { field: 'bayId' });
    if (archivedServiceBay) {
      if (requestedBay.trim() !== existing?.bayId) throw inactivePostError();
      catalog.bays.push(archivedServiceBay);
    }
    const clientDiscount = enterprise === 'wash' ? washClientDiscount(input, existing, catalog.washCheckoutSettings.discounts) : null;
    const order = saveOrderFields(existing, clientDiscount ? { ...input, washDiscountId: clientDiscount } : input, enterprise, catalog, now, {
      allowClosedEdit: editingClosed,
      customerApprovalDecision: decisionSource === 'client',
      serviceProfile,
      detailing,
      inspectionEnabled,
      serviceInspectionHandoff: branchType === 'service' && inspectionHandoff,
      allowIncompleteDetailingContact: inspectionHandoff,
      canEditDetailShares,
      detailMotivations: detailing && Array.isArray(input.detailPerformers) && input.detailPerformers.some((member) => member?.rateOverrides)
        ? staffScopes.service.staff.groups() : undefined,
      actor: enterprise === 'service' ? actor : null,
      isArchivedBodyPart: (bodyPartId) => Boolean(statements.archivedBodyPart.get(bodyPartId)),
    });
    if (payrollPolicy && enterprise === 'service') checkSeniorOrderRates(payrollPolicy, existing, order);
    if (receptionOrder && detailing && order.status === 'in_progress' && existing?.status !== 'in_progress') {
      const issue = serviceStartAssignmentIssue(order, catalog);
      if (issue) throw new RequestError(409, 'Перед началом работ администратор должен назначить действующий пост и исполнителя.',
        issue.code, { field: issue.field, ...(issue.itemIds && { itemIds: issue.itemIds }) });
    }
    if (retailRequestId) order.id = retailRequestId;
    const newPayment = order.payments.length > (existing?.payments.length ?? 0) ? order.payments.at(-1) : null;
    rejectManualCardPayment(newPayment?.method);
    if (newPayment?.method === 'sbp') authorizeSbpPayment?.();
    if (archivedServiceBay && serviceBookingRange(order, { detailing, profile: serviceProfile })) throw inactivePostError();
    if (sourcePhotoBucket) orderPhotos.move(sourcePhotoBucket, order.id);
    if (enterprise === 'wash') {
      if (!existing) checkWashWalkIn(order, now);
      validateWashBooking(existing, order, now);
    } else {
      try {
        checkServiceBooking(existing, order, now, serviceProfile, quickBooking, catalog.bays);
      } catch (error) {
        if (!(error instanceof ServiceBookingConflict) || decisionSource !== 'client' || existing?.readinessMode !== 'auto' ||
            order.promisedAt === existing.promisedAt) throw error;
        // A customer's decision must not move another reservation or be lost because of a new estimate.
        order.promisedAt = existing.promisedAt;
      }
    }
    if (!existing) order.number = statements.incrementNumber.get(enterprise).number;
    if (enterprise === 'wash' && branchEnterprise === 'wash') {
      const issueAll = order.status === 'delivered' || (order.status === 'ready' && !order.washRetailSale);
      inventory.syncOrder(existing, order, now, { issueAll });
    }
    if (enterprise === 'service') {
      const dismissed = new Set(catalog.employees.filter((employee) => employee.dismissed).map((employee) => employee.id));
      const requireActiveAssignment = (employeeId, previousId, itemId) => {
        if (employeeId !== previousId && dismissed.has(employeeId)) {
          throw new RequestError(400, 'Выберите действующего сотрудника для назначения.', undefined,
            { field: 'employeeId', ...(itemId && { itemIds: [itemId] }) });
        }
      };
      const previousDetailTeam = new Set((existing?.detailPerformers ?? []).map(({ employeeId }) => employeeId));
      const previousAssignment = (employeeId) => previousDetailTeam.has(employeeId) ? employeeId : existing?.employeeId;
      requireActiveAssignment(order.employeeId, previousAssignment(order.employeeId));
      for (const { employeeId } of order.detailPerformers ?? []) {
        requireActiveAssignment(employeeId, previousAssignment(employeeId));
      }
      if (inspectionEnabled && Object.hasOwn(input, 'detailDefects')) {
        const photos = new Set(order.detailDefects.flatMap(({ photoIds }) => photoIds));
        if ([...photos].some((photoId) => !orderPhotos.hasPhoto(order.id, photoId, 'intake'))) {
          throw new RequestError(400, 'Выберите фотографии приёмки из этого наряда.', undefined, { field: 'detailDefects' });
        }
      }
      const closingDetailingOrder = order.status === 'delivered' && existing && storedOrderStatus(existing) !== 'delivered';
      const nativeIntake = order.detailIntakeCompletedAt || order.detailDefects?.length || order.detailPayBasis;
      const completingIntake = input.completeDetailingIntake === true || (order.detailIntakePending && order.status === 'in_progress');
      if (detailing && ((closingDetailingOrder && nativeIntake) || completingIntake)) {
        const issue = detailingIntakeIssue(order, { photos: orderPhotos.list(order.id) });
        if (issue) throw new RequestError(409, closingDetailingOrder ? `Заполните приёмку перед выдачей. ${issue.message}` : issue.message,
          'DETAILING_INTAKE_INCOMPLETE', { field: issue.field });
        if (completingIntake) {
          order.detailIntakeCompletedAt ??= now;
          delete order.detailIntakePending;
        }
      }
      const choosesCompany = Object.hasOwn(input, 'issuerCompanyId');
      if (choosesCompany || !existing) {
        const selected = optionalText(input.issuerCompanyId, 'компания-исполнитель', 100);
        if (selected) {
          if (selected !== primaryServiceCompanyId && !serviceSettings.company(selected)) {
            throw new RequestError(400, 'Выберите компанию-исполнителя из списка предприятия.', undefined,
              { field: 'issuerCompanyId' });
          }
          order.issuerCompanyId = selected;
        } else {
          const companies = serviceCompanyOptions(serviceProfile, serviceSettings.enterpriseCompanies());
          if (choosesCompany && companies.length > 1 && !quickBooking && !order.detailIntakePending && !order.serviceInspectionPending) {
            throw new RequestError(400, 'Выберите компанию-исполнителя.', undefined, { field: 'issuerCompanyId' });
          }
          order.issuerCompanyId = companies.length === 1 ? companies[0].id : null;
        }
      }
      if (existing?.issuerCompanyId === null && order.issuerCompanyId === null && order.status !== existing.status && !order.detailIntakePending &&
        !['scheduled', 'cancelled'].includes(order.status)) {
        throw new RequestError(400, 'Выберите компанию-исполнителя.', undefined, { field: 'issuerCompanyId' });
      }
      if (Object.hasOwn(input, 'organizationId')) {
        const organizationId = optionalText(input.organizationId, 'организация заказчика', 100) || null;
        if (organizationId !== (existing?.organizationId ?? null)) {
          order.organizationId = organizationId;
          order.clientOrganization = organizationId ? serviceOrganization(organizationId, 'customer') : null;
        }
      }
      if (order.organizationId) {
        if (order.ownerId) order.ownerId = null;
      } else if (!existing || input.ownerId || order.vin !== existing.vin || plateKey(order.plate) !== plateKey(existing.plate)) {
        order.ownerId = serviceRecords.resolveOrderOwner(order, input.ownerId,
          () => clientsFor('service', statements.orders.all('service').map(orderFromRow)),
          detailing && !existing?.plate ? existing?.ownerId : null);
      }
      const previousItems = new Map((existing?.items ?? []).map((item) => [item.id, item]));
      order.items = order.items.map((item) => {
        const prior = previousItems.get(item.id);
        requireActiveAssignment(item.employeeId, prior?.employeeId, item.id);
        orderActions.recordApprovalDecision(order, item, prior, { now, actor, source: decisionSource });
        if (item.approvalPhotoId && !orderPhotos.hasPhoto(order.id, item.approvalPhotoId)) {
          throw new RequestError(400, 'Выберите фото из этого наряда.', undefined, { field: 'approvalPhotoId', itemIds: [item.id] });
        }
        if (!item.supplierId) return item;
        const supplier = prior?.supplierId === item.supplierId && prior.supplier
          ? prior.supplier : serviceOrganization(item.supplierId, 'supplier').name;
        return { ...item, supplier };
      });
      const requireFulfillment = ['ready', 'delivered'].includes(order.status) && order.status !== existing?.status;
      const preventNewUnfulfilled = order.status === 'ready' && existing?.status === 'ready';
      inventory.syncOrder(existing, order, now, { requireFulfillment, preventNewUnfulfilled });
      procurement.syncOrder(existing, order, now, { requireFulfillment, preventNewUnfulfilled, actor });
      applyOrderMotivation(order, existing, now, catalog.employees);
      order.estimateHistory = withEstimateSnapshot(order, now);
      orderActions.notifyAssignments(existing, order, now);
    }
    if (enterprise === 'wash') applyOrderMotivation(order, existing, now, catalog.employees, actor);
    if (vehiclePhoto) {
      if (['delivered', 'cancelled'].includes(storedOrderStatus(order))) {
        throw new RequestError(409, 'Фотографию закрытого заказа нельзя изменить.', 'WASH_VEHICLE_PHOTO_ORDER_CLOSED');
      }
      const bucket = washVehiclePhotoBucket(order.id);
      orderPhotos.remove(bucket);
      order.washVehiclePhotoId = orderPhotos.add(bucket, {
        stage: 'intake', name: 'vehicle.jpg', base64: vehiclePhoto.toString('base64'),
      }, now, session?.account).id;
    }
    const changed = existing ? Object.keys(order).filter((key) => key !== 'updatedAt' && JSON.stringify(order[key]) !== JSON.stringify(existing[key])) : [];
    if (existing && !changed.length) return existing;
    audit(enterprise, order.id, editingClosed ? 'order.closed_edited' : existing ? 'order.updated' : 'order.created', {
      changed,
      previousStatus: existing?.status,
      status: order.status,
      previousTotal: existing?.total,
      total: order.total,
      previousDiscount: existing?.discount,
      discount: order.discount,
      ...(enterprise === 'service' ? { actor, ...orderActions.auditChanges(existing, order) } : {}),
    }, now);
    if (newPayment) {
      audit(enterprise, order.id, 'payment.recorded', newPayment, now);
    }
    if (existing && terminalCheckout?.hasPayment(id) && (existing.issuerCompanyId !== order.issuerCompanyId || existing.total !== order.total ||
        JSON.stringify(finalReceiptItems(existing)) !== JSON.stringify(finalReceiptItems(order)))) {
      terminalCheckout.guard(id, null, { preserveReceipt: true });
    }
    return storeOrder(order, true, existing);
  }

  function serviceOrganization(id, kind) {
    const party = organizations.getParty(id);
    if (!party?.kinds.includes(kind)) {
      throw new RequestError(400, kind === 'supplier' ? 'Выберите поставщика из справочника.' : 'Выберите организацию заказчика из справочника.');
    }
    return party;
  }

  function seniorPayrollForbidden() {
    return new RequestError(403, 'Оплату управляющего или владельца меняет владелец компании.', 'STAFF_SENIOR_PAYROLL_FORBIDDEN');
  }

  function workspacePayrollOnly() {
    return new RequestError(403, 'График, мотивацию и начисления управляющего ведут в рабочем пространстве, в разделе «Команда».',
      'STAFF_MANAGER_TEAM_ONLY');
  }

  function staffPayrollPolicy(enterprise, seniorIds, workspaceManagers) {
    if (!seniorIds && !workspaceManagers?.size) return undefined;
    const isSeniorRecord = ({ id, position }) => workspaceManagers?.has(id) ||
      Boolean(seniorIds && (seniorIds.has(id) || isSeniorPayrollPosition(position)));
    const isSeniorEmployee = (employeeId) => {
      if (!employeeId) return false;
      if (workspaceManagers?.has(employeeId) || seniorIds?.has(employeeId)) return true;
      const current = statements.selectCatalogItem.get(enterprise, 'employees', employeeId);
      return current ? isSeniorRecord(documentFromRow(current)) : false;
    };
    return {
      canManageSeniorPayroll: false,
      restrictSeniorPositions: Boolean(seniorIds),
      isWorkspaceManager: (id) => workspaceManagers?.has(id) === true,
      denied: seniorIds ? seniorPayrollForbidden : workspacePayrollOnly,
      isSeniorEmployee,
      hasSeniorMotivationMember: (motivationId) => statements.motivationEmployees.all(enterprise).map(documentFromRow)
        .some((employee) => employee.motivationId === motivationId && isSeniorRecord(employee)),
    };
  }

  function checkSeniorOrderRates(policy, previous, next) {
    const rates = (order) => {
      const entries = new Map();
      for (const item of order?.items ?? []) {
        const employeeId = item.employeeId || order.employeeId;
        if (item.pieceworkAccrued != null && policy.isSeniorEmployee(employeeId)) {
          entries.set(`work:${item.id}:${employeeId}`, String(item.pieceworkAccrued));
        }
      }
      for (const member of order?.detailPerformers ?? []) {
        if (!policy.isSeniorEmployee(member.employeeId)) continue;
        if (member.percent || member.rateOverrides) {
          entries.set(`team:${member.employeeId}`, JSON.stringify([
            member.percent ?? 0, member.payMode ?? null, Object.entries(member.rateOverrides ?? {}).sort(),
          ]));
        }
      }
      return entries;
    };
    const former = rates(previous);
    const current = rates(next);
    if (former.size !== current.size || [...current].some(([key, value]) => former.get(key) !== value)) {
      throw policy.denied();
    }
    if (previous) {
      const before = new Map((previous.detailPerformers ?? []).map((member) => [member.employeeId, member.payMode]));
      const members = [...before.keys(), ...(next.detailPerformers ?? []).map(({ employeeId }) => employeeId)];
      const changedMode = (next.detailPerformers ?? []).some(({ employeeId, payMode }) =>
        before.has(employeeId) && before.get(employeeId) !== payMode && policy.isSeniorEmployee(employeeId));
      if (changedMode || (previous.detailPayBasis !== next.detailPayBasis &&
          members.some(policy.isSeniorEmployee))) throw policy.denied();
    }
  }

  function preserveHiddenOrderPayroll(input, existing, policy) {
    if (Array.isArray(input.items)) {
      const byId = new Map((existing.items ?? []).map((item) => [item.id, item]));
      input.items = input.items.map((item) => {
        const prior = byId.get(item?.id);
        const employeeId = prior?.employeeId || existing.employeeId;
        if (!prior || item.pieceworkAccrued != null || prior.pieceworkAccrued == null || !policy.isSeniorEmployee(employeeId) ||
            (item.employeeId || input.employeeId || existing.employeeId) !== employeeId) return item;
        return { ...item, pieceworkAccrued: prior.pieceworkAccrued };
      });
    }
    if (Array.isArray(input.detailPerformers)) {
      const byEmployee = new Map((existing.detailPerformers ?? []).map((member) => [member.employeeId, member]));
      input.detailPerformers = input.detailPerformers.map((member) => {
        const prior = byEmployee.get(member?.employeeId);
        if (!prior || member.percent > 0 || member.rateOverrides != null || !policy.isSeniorEmployee(member.employeeId)) return member;
        return prior;
      });
    }
  }

  function saveCatalog(enterprise, type, id, input, now, payrollPolicy) {
    if (type === 'vehicle-categories') {
      if (enterprise !== 'wash') throw new RequestError(404, 'Справочник доступен на автомойке.');
      const category = washSetup.saveLegacyCategory(id, input);
      audit(enterprise, category.id, id ? 'catalog.updated' : 'catalog.created', { type, name: category.name }, now);
      return category;
    }
    if (enterprise === 'wash' && type === 'services') {
      const item = washSetup.saveLegacyService(id, input);
      const orderCount = syncWashOrderDurations(washSetup.view().services, now);
      audit(enterprise, item.id, id ? 'catalog.updated' : 'catalog.created', { type, name: item.name, orderCount }, now);
      return item;
    }
    const bodyParts = type === 'body-parts';
    if (bodyParts && enterprise !== 'service') throw new RequestError(404, 'Справочник доступен в автосервисе.');
    const current = id && (bodyParts ? statements.selectBodyPart.get(id) : statements.selectCatalogItem.get(enterprise, type, id));
    if (id && !current) throw new RequestError(404, 'Запись справочника не найдена в этом предприятии.');
    const existing = current && (bodyParts ? current : documentFromRow(current));
    const catalog = catalogFor(enterprise);
    const name = requireText(input.name ?? existing?.name, 'название');
    const item = { id: id ?? randomUUID(), name };
    if (bodyParts) {
      item.parentId = optionalText(Object.hasOwn(input, 'parentId') ? input.parentId : existing?.parentId, 'родительская папка', 100) || null;
      const visited = new Set([item.id]);
      const folders = new Map(catalog.bodyParts.map((folder) => [folder.id, folder]));
      for (let parentId = item.parentId; parentId; parentId = folders.get(parentId).parentId) {
        if (visited.has(parentId)) throw new RequestError(400, 'Папку нельзя вложить в неё саму или в её подпапку.');
        if (!folders.has(parentId)) throw new RequestError(400, 'Выберите родительскую папку в каталоге.');
        visited.add(parentId);
      }
    }
    if (type === 'employees') {
      const { staff } = staffScopes[enterprise];
      closeMotivationMonths(now, enterprise);
      item.phone = optionalText(Object.hasOwn(input, 'phone') ? input.phone : existing?.phone, 'телефон сотрудника', 48);
      const savedPosition = typeof existing?.position === 'string' ? existing.position : '';
      const currentPosition = savedPosition.trim();
      const requestedPosition = Object.hasOwn(input, 'position')
        ? optionalText(input.position, 'должность сотрудника', 120)
        : currentPosition;
      if (requestedPosition && requestedPosition !== currentPosition && !isEmployeePositionAllowed(requestedPosition, enterprise)) {
        throw new RequestError(400, 'Выберите должность сотрудника из списка.', 'INVALID_EMPLOYEE_POSITION');
      }
      item.position = requestedPosition === currentPosition ? savedPosition : requestedPosition;
      item.compensation = Object.hasOwn(input, 'compensation') ? compensationField(input.compensation) : existing?.compensation ?? null;
      item.workdays = Object.hasOwn(input, 'workdays') ? employeeWorkdays(input.workdays) : existing?.workdays ?? [];
      Object.assign(item, staff.employeeFields(input, existing, now));
      if (payrollPolicy) {
        const protectedEmployee = payrollPolicy.isSeniorEmployee(id);
        const positionChanged = requestedPosition !== currentPosition;
        const payrollChanged = item.compensation?.type !== existing?.compensation?.type ||
          item.compensation?.amount !== existing?.compensation?.amount ||
          item.motivationId !== (existing?.motivationId ?? null) || item.dismissedAt !== (existing?.dismissedAt ?? null);
        const workspaceWorkdaysChanged = payrollPolicy.isWorkspaceManager(id) &&
          JSON.stringify(item.workdays) !== JSON.stringify(existing?.workdays ?? []);
        if ((positionChanged && (protectedEmployee || (payrollPolicy.restrictSeniorPositions && isSeniorPayrollPosition(requestedPosition)))) ||
            (protectedEmployee && (payrollChanged || workspaceWorkdaysChanged))) throw payrollPolicy.denied();
      }
      if (enterprise === branchEnterprise) staffAuth?.employeeChanged(existing, item);
    }
    if (type === 'services') {
      item.price = positiveAmount(input.price ?? existing?.price, 'Цена', { allowZero: true });
      item.kind = serviceItemKind(input.kind ?? existing?.kind ?? 'service');
      item.costPrice = optionalCostPrice(Object.hasOwn(input, 'costPrice') ? input.costPrice : existing?.costPrice);
      if (item.kind === 'service') {
        item.duration = Object.hasOwn(input, 'duration') ? durationMinutes(input.duration, { field: 'duration' })
          : storedDurationMinutes((existing?.kind ?? 'service') === 'service' ? existing?.duration : undefined);
      } else {
        item.supplier = optionalText(Object.hasOwn(input, 'supplier') ? input.supplier : existing?.supplier, 'склад или поставщик', 160);
      }
      const bodyPartId = optionalText(Object.hasOwn(input, 'bodyPartId') ? input.bodyPartId : existing?.bodyPartId, 'папка каталога', 100);
      if (bodyPartId && !catalog.bodyParts?.some(({ id }) => id === bodyPartId)) {
        throw new RequestError(400, 'Папку следует выбрать из каталога автосервиса.');
      }
      if (bodyPartId) item.bodyPartId = bodyPartId;
    }
    const entries = bodyParts ? catalog.bodyParts : catalog[type];
    if (hasCatalogDuplicate(entries, enterprise, type, item)) {
      throw new RequestError(409, 'Запись с таким названием уже существует.');
    }
    if (bodyParts) {
      const rank = existing && (existing.parentId ?? null) === item.parentId ? null : statements.nextBodyPartRank.get(item.parentId).rank;
      statements.putBodyPart.run(item.id, item.name, item.parentId, rank);
    } else {
      statements.putCatalogItem.run(enterprise, type, item.id, JSON.stringify(item));
      if (enterprise === 'service' && type === 'services' && (!existing || existing.bodyPartId !== item.bodyPartId)) {
        statements.sortCatalogPosition.run(statements.nextCatalogPositionRank.get(item.bodyPartId ?? null).rank, item.id);
      }
    }
    audit(enterprise, item.id, id ? 'catalog.updated' : 'catalog.created', { type, name }, now);
    return type === 'employees' ? staffScopes[enterprise].staff.decorateEmployee(item) : item;
  }

  function motivationSchemes(enterprise, employeeId = '') {
    const assignments = new Map(statements.otherMotivationAssignments.all(enterprise, employeeId).map(({ id, usedByOthers }) => [id, usedByOthers]));
    return staffScopes[enterprise].staff.groups().filter(({ kind }) => kind === 'motivation')
      .map(({ id, name, rules, compensation }) => ({ id, name, rules, compensation, usedByOthers: assignments.get(id) ?? 0,
        revision: createHash('sha256').update(JSON.stringify([id, name, rules, compensation])).digest('hex') }));
  }

  function memberMotivation(employeeId) {
    const enterprise = enterpriseKey(branchEnterprise);
    const employee = enterprise === 'wash' ? washEmployeeProfile(employeeId) : serviceEmployeeProfile(employeeId);
    if (!employee || employee.dismissedAt) return null;
    return { employeeId, employeeName: employee.name, motivationId: employee.motivationId ?? null,
      schemes: motivationSchemes(enterprise, employeeId) };
  }

  function currentMemberMotivation(employeeId, expectedMotivationId) {
    const current = memberMotivation(employeeId);
    if (!current) throw new RequestError(404, 'Действующая карточка сотрудника в филиале не найдена.');
    if (current.motivationId !== expectedMotivationId) {
      throw new RequestError(409, 'Мотивация уже изменена. Обновите список.', 'STAFF_MOTIVATION_CHANGED');
    }
    return current;
  }

  function assignMemberMotivation(current, motivationId, now, actor, source) {
    saveCatalog(branchEnterprise, 'employees', current.employeeId, { motivationId }, now);
    audit(branchEnterprise, current.employeeId, 'staff.motivation_assigned', {
      actor, previousMotivationId: current.motivationId, motivationId, source,
    }, now);
  }

  function saveMemberMotivation(employeeId, motivationId, expectedMotivationId, actor, authorizeLink, source = 'team') {
    const updated = transact(() => {
      authorizeLink();
      const current = currentMemberMotivation(employeeId, expectedMotivationId);
      if (current.motivationId === motivationId) return current;
      if (motivationId !== null && !current.schemes.some(({ id }) => id === motivationId)) {
        throw new RequestError(400, 'Выберите мотивацию этого филиала.');
      }
      assignMemberMotivation(current, motivationId, new Date().toISOString(), actor, source);
      return memberMotivation(employeeId);
    });
    if (expectedMotivationId !== updated.motivationId) wakeNotificationStreams();
    return updated;
  }

  function motivationCopyName(name, employeeName, schemes) {
    const key = (value) => value.normalize('NFKC').toLocaleLowerCase('ru-RU');
    const assigned = new Set(schemes.map((scheme) => key(scheme.name)));
    const base = `${name.slice(0, 68).trimEnd()} · ${employeeName.slice(0, 43).trimEnd()}`;
    let candidate = base;
    for (let count = 2; assigned.has(key(candidate)); count++) {
      const suffix = ` (${count})`;
      candidate = `${base.slice(0, 120 - suffix.length)}${suffix}`;
    }
    return candidate;
  }

  function saveMemberMotivationScheme(input, actor, authorizeLink, source = 'team') {
    const { employeeId, expectedMotivationId, schemeId, expectedSchemeRevision } = input;
    const updated = transact(() => {
      authorizeLink();
      const current = currentMemberMotivation(employeeId, expectedMotivationId);
      const previous = schemeId && current.schemes.find(({ id }) => id === schemeId);
      if (schemeId !== null && (schemeId !== current.motivationId || !previous)) {
        throw new RequestError(400, 'Редактировать можно назначенную сотруднику мотивацию.');
      }
      if ((previous?.revision ?? null) !== expectedSchemeRevision) {
        throw new RequestError(409, 'Правила мотивации изменились. Обновите данные.', 'STAFF_MOTIVATION_CHANGED');
      }

      const name = requireText(input.name, 'название', 120);
      const copied = (previous?.usedByOthers ?? 0) > 0;
      const sameName = previous?.name.normalize('NFKC').toLocaleLowerCase('ru-RU') === name.normalize('NFKC').toLocaleLowerCase('ru-RU');
      const fields = { kind: 'motivation', name: copied && sameName ? motivationCopyName(name, current.employeeName, current.schemes) : name,
        ...(Object.hasOwn(input, 'rules') && (input.rules.length || previous?.rules.length) ? { rules: input.rules } : {}),
        ...(Object.hasOwn(input, 'compensation') && { compensation: input.compensation }),
      };
      const now = new Date().toISOString();
      closeMotivationMonths(now, branchEnterprise);
      const { staff } = staffScopes[branchEnterprise];
      const saved = copied ? staff.copyMotivation(previous.id, fields) : staff.saveGroup(schemeId, fields);
      audit(branchEnterprise, saved.id, copied || schemeId === null ? 'staff.group_created' : 'staff.group_updated', {
        kind: saved.kind, actor, source, employeeId, ...(copied && { copiedFrom: previous.id }),
      }, now);
      if (saved.id !== current.motivationId) assignMemberMotivation(current, saved.id, now, actor, source);
      return { ...memberMotivation(employeeId), ...(copied && { copied: true }) };
    });
    wakeNotificationStreams();
    return updated;
  }

  function branchMotivationState({ administrator, protectedIds, canWrite, ownEmployeeId }) {
    const enterprise = enterpriseKey(branchEnterprise);
    const employees = catalogFor(enterprise).employees;
    const needsOwnCard = administrator && !employees.some(({ id, dismissed }) => id === ownEmployeeId && !dismissed);
    if (needsOwnCard) return { canWrite: false, needsOwnCard, employees: [], schemes: [] };
    const isProtected = ({ id, position }) => protectedIds.has(id) || id === ownEmployeeId || isSeniorPayrollPosition(position) ||
      (administrator && typeof position === 'string' &&
        /^(?:(?:старший|главный)\s+)?администратор(?:[\s\-‐‑–—]|$)/u.test(position.normalize('NFKC').trim().toLowerCase()));
    const eligible = employees.filter((person) => !person.dismissed && !isProtected(person))
      .map(({ id, name, position, motivationId }) => ({ id, name, position, motivationId }));
    const eligibleSchemes = new Set(eligible.map(({ motivationId }) => motivationId));
    // The branch editor uses assignmentCount as a single/shared flag.
    const schemes = motivationSchemes(enterprise).filter(({ id }) => eligibleSchemes.has(id))
      .map(({ usedByOthers, ...scheme }) => ({ ...scheme, assignmentCount: usedByOthers > 1 ? 2 : 1 }));
    return { canWrite, needsOwnCard, employees: eligible, schemes };
  }

  function teamScheduleEmployee(employeeId) {
    const employee = branchEnterprise === 'wash' ? washEmployeeProfile(employeeId) : serviceEmployeeProfile(employeeId);
    if (!employee || employee.dismissedAt) throw new RequestError(404, 'Действующая карточка сотрудника в филиале не найдена.');
    return employee;
  }

  function teamSchedule(employeeId, range, now) {
    const employee = teamScheduleEmployee(employeeId);
    const { staff } = staffScopes[enterpriseKey(branchEnterprise)];
    const from = new Date(`${range.from}T00:00:00+03:00`).toISOString();
    const until = new Date(Date.parse(`${range.to}T00:00:00+03:00`) + 86_400_000).toISOString();
    const shifts = serviceRecords.teamShifts(employeeId, from, until).map(({ accrualId, ...shift }) => ({
      ...shift, ...(accrualId && { accrual: staff.findAccrual(accrualId) }),
    }));
    const rules = confirmedMotivationRules(employee, staff.groups()).map(({ id, basis, amount }) => ({ id, basis, amount }));
    return { employeeId, employeeName: employee.name, today: dateKey.format(new Date(now)), shifts, rules };
  }

  function postTeamSchedule(input, range, actor, authorizeLink) {
    const { action, employeeId, shiftId, expectedStartsAt, expectedEndsAt, ruleId, rate } = input;
    const now = new Date().toISOString();
    const enterprise = enterpriseKey(branchEnterprise);
    const { staff } = staffScopes[enterprise];
    const result = transact(() => {
      authorizeLink();
      const employee = teamScheduleEmployee(employeeId);
      const scheduleAudit = (id, event, details = {}) => audit(enterprise, id, event, { employeeId, actor, source: 'team', ...details }, now);
      if (action === 'schedule' || action === 'schedule-range') {
        const shifts = action === 'schedule-range' ? serviceRecords.saveShiftRange(input, serviceSettings.enterpriseProfile(), { team: true })
          : [serviceRecords.saveShift(null, input, { team: true })];
        for (const shift of shifts) if (shift.changed) scheduleAudit(shift.id, 'staff.shift_scheduled');
      } else if (action === 'accrual') {
        const previous = staff.findAccrual(input.requestId);
        const rule = previous ?? confirmedMotivationRules(employee, staff.groups()).find(({ id }) => id === ruleId);
        if (!rule || !['hour', 'bonus'].includes(rule.basis)) {
          throw new RequestError(409, 'Выберите действующую почасовую ставку или премию.', 'STAFF_MOTIVATION_CHANGED');
        }
        const { saved, changed } = staff.saveAccrual(input, employee, now, actor);
        if (changed) scheduleAudit(saved.id, 'staff.accrual_recorded', { basis: saved.basis });
      } else {
        const { shift, record } = serviceRecords.verifyTeamShift(shiftId, employeeId, expectedStartsAt, expectedEndsAt);
        if (action === 'confirm' && record?.status === 'worked') {
          const previous = record.accrualId ? staff.findAccrual(record.accrualId) : null;
          if ((previous?.ruleId ?? null) !== (ruleId ?? null) || (previous?.rate ?? null) !== (rate ?? null)) {
            throw new RequestError(409, 'Смена уже подтверждена с другими условиями.', 'STAFF_SHIFT_ALREADY_WORKED');
          }
        } else if (!(action === 'cancel' && record?.status === 'cancelled')) {
          if (record?.status === 'worked') throw new RequestError(409, 'Отработанная смена уже подтверждена.', 'STAFF_SHIFT_ALREADY_WORKED');
          if (!shift) throw new RequestError(409, 'Смена уже отменена.', 'STAFF_SHIFT_CANCELLED');
          if (action === 'update') {
            const updated = serviceRecords.saveShift(shiftId, input, { team: true });
            if (updated.changed) scheduleAudit(shiftId, 'staff.shift_updated');
          } else if (action === 'cancel') {
            serviceRecords.markTeamShift(shift, 'cancelled', null, now, actor);
            scheduleAudit(shiftId, 'staff.shift_cancelled');
          } else {
            if (Date.parse(shift.endsAt) > Date.parse(now)) {
              throw new RequestError(409, 'Смену можно подтвердить после её окончания.', 'STAFF_SHIFT_NOT_FINISHED');
            }
            let accrualId = null;
            if (ruleId != null) {
              const rule = confirmedMotivationRules(employee, staff.groups()).find(({ id }) => id === ruleId);
              if (!rule || !['hour', 'shift'].includes(rule.basis)) {
                throw new RequestError(409, 'Выберите действующую ставку за час или смену.', 'STAFF_MOTIVATION_CHANGED');
              }
              const durationMilliseconds = rule.basis === 'hour' ? Date.parse(shift.endsAt) - Date.parse(shift.startsAt) : undefined;
              const quantity = durationMilliseconds === undefined ? 1 : Math.max(1, Math.round(durationMilliseconds / 36_000)) / 100;
              const note = durationMilliseconds === undefined ? 'Подтверждена смена'
                : `Подтверждена смена · Фактическая длительность: ${confirmedShiftDurationLabel(durationMilliseconds)}`;
              const { saved } = staff.saveAccrual({ employeeId, ruleId, rate, quantity, requestId: randomUUID(), note },
                employee, now, actor, undefined, { stamp: shift.startsAt, durationMilliseconds });
              accrualId = saved.id;
              scheduleAudit(accrualId, 'staff.accrual_recorded', { basis: saved.basis, shiftId, earnedOn: dateKey.format(new Date(shift.startsAt)) });
            }
            serviceRecords.markTeamShift(shift, 'worked', accrualId, now, actor);
            scheduleAudit(shiftId, 'staff.shift_worked', { accrualId });
          }
        }
      }
      return teamSchedule(employeeId, range, now);
    });
    wakeNotificationStreams();
    return result;
  }

  function deleteCatalogFolder(id, destination, now) {
    const { bodyParts, services } = catalogFor('service');
    const folders = new Map(bodyParts.map((folder) => [folder.id, folder]));
    const folder = folders.get(id);
    if (!folder) {
      if (statements.archivedBodyPart.get(id)) return { bodyParts, services };
      throw new RequestError(404, 'Папка каталога не найдена.', 'CATALOG_FOLDER_NOT_FOUND');
    }

    const children = bodyParts.filter(({ parentId }) => parentId === id);
    const items = services.filter(({ bodyPartId }) => bodyPartId === id);
    if (destination === undefined && (children.length || items.length)) {
      throw new RequestError(409, 'Выберите, куда перенести содержимое папки.', 'CATALOG_FOLDER_NOT_EMPTY');
    }

    const target = destination?.trim() || null;
    const visited = new Set([id]);
    for (let parentId = target; parentId; parentId = folders.get(parentId).parentId) {
      if (visited.has(parentId) || !folders.has(parentId)) {
        throw new RequestError(400, 'Выберите другую папку для переноса.', 'CATALOG_FOLDER_INVALID_DESTINATION');
      }
      visited.add(parentId);
    }

    const targetFolders = bodyParts.filter((entry) => entry.id !== id && (entry.parentId ?? null) === target);
    for (const child of children) {
      const moved = { ...child, parentId: target };
      if (hasCatalogDuplicate(targetFolders, 'service', 'body-parts', moved)) {
        throw new RequestError(409, `В месте переноса уже есть папка «${child.name}».`, 'CATALOG_FOLDER_MOVE_CONFLICT');
      }
      targetFolders.push(moved);
    }
    const targetItems = services.filter(({ bodyPartId }) => bodyPartId === (target ?? undefined));
    for (const item of items) {
      const moved = { ...item, bodyPartId: target ?? undefined };
      if (hasCatalogDuplicate(targetItems, 'service', 'services', moved)) {
        throw new RequestError(409, `В месте переноса уже есть позиция «${item.name}».`, 'CATALOG_FOLDER_MOVE_CONFLICT');
      }
      targetItems.push(moved);
    }

    statements.archiveBodyPart.run(now, id);
    if (children.length) {
      const { rank } = statements.nextBodyPartRank.get(target);
      children.forEach((child, index) => statements.moveBodyPartChild.run(target, rank + index, child.id));
    }
    if (items.length) {
      const { rank } = statements.nextCatalogPositionRank.get(target);
      items.forEach((item, index) => statements.moveBodyPartPosition.run(target, target, rank + index, item.id));
    }
    audit('service', id, 'catalog.deleted', { type: 'body-parts', name: folder.name, destination: target }, now);
    const updated = catalogFor('service');
    return { bodyParts: updated.bodyParts, services: updated.services };
  }

  function deleteCatalogPosition(id, now) {
    const position = statements.serviceCatalogPosition.get(id);
    if (!position) throw new RequestError(404, 'Позиция каталога не найдена.', 'CATALOG_POSITION_NOT_FOUND');
    if (!position.deletedAt) {
      const { name } = documentFromRow(position);
      statements.archiveCatalogPosition.run(now, id);
      audit('service', id, 'catalog.deleted', { type: 'services', name }, now);
    }
    return { services: catalogFor('service').services };
  }

  function reorderCatalog(input, now) {
    const { kind, ids } = input;
    if (!['folders', 'positions'].includes(kind) || !Array.isArray(ids) ||
      ids.some((id) => typeof id !== 'string' || !id || id.length > 100)) {
      throw new RequestError(400, 'Проверьте порядок записей каталога.');
    }
    const parentId = input.parentId === null ? null : requireText(input.parentId, 'родительскую папку', 100);
    const { bodyParts, services } = catalogFor('service');
    const folders = kind === 'folders';
    const siblings = folders ? bodyParts.filter((entry) => (entry.parentId ?? null) === parentId)
      : services.filter((entry) => (entry.bodyPartId ?? null) === parentId);
    const siblingIds = new Set(siblings.map(({ id }) => id));
    if ((parentId && !bodyParts.some(({ id }) => id === parentId)) || ids.length !== siblings.length ||
      new Set(ids).size !== ids.length || ids.some((id) => !siblingIds.has(id))) {
      throw new RequestError(409, 'Содержимое каталога изменилось. Повторите перемещение.', 'CATALOG_ORDER_CONFLICT');
    }
    if (ids.every((id, index) => id === siblings[index].id)) return { bodyParts, services };

    const sort = folders ? statements.sortBodyPart : statements.sortCatalogPosition;
    ids.forEach((id, index) => sort.run(index + 1, id));
    audit('service', parentId ?? 'catalog', 'catalog.reordered', { kind, parentId, count: ids.length }, now);
    const updated = catalogFor('service');
    return { bodyParts: updated.bodyParts, services: updated.services };
  }

  function duplicateCatalog(input, now) {
    const { kind } = input;
    if (!['folders', 'positions'].includes(kind)) throw new RequestError(400, 'Выберите тип записи каталога.');
    const id = requireText(input.id, 'запись каталога', 100);
    const parentId = input.parentId === null ? null : requireText(input.parentId, 'родительскую папку', 100);
    const { bodyParts, services } = catalogFor('service');
    const isFolder = kind === 'folders';
    const entries = isFolder ? bodyParts : services;
    const source = entries.find((entry) => entry.id === id);
    if (!source) {
      if (isFolder) throw new RequestError(404, 'Папка каталога не найдена.', 'CATALOG_FOLDER_NOT_FOUND');
      throw new RequestError(404, 'Позиция каталога не найдена.', 'CATALOG_POSITION_NOT_FOUND');
    }
    const foldersById = new Map(bodyParts.map((folder) => [folder.id, folder]));
    const visited = new Set(isFolder ? [id] : []);
    for (let current = parentId; current; current = foldersById.get(current).parentId) {
      if (!foldersById.has(current) || visited.has(current)) {
        throw new RequestError(400, 'Выберите другую папку для копии.', 'CATALOG_DUPLICATE_INVALID_DESTINATION');
      }
      visited.add(current);
    }
    const name = input.name === undefined ? source.name : requireText(input.name, 'название');
    const copyId = randomUUID();
    const copy = isFolder ? { id: copyId, name, parentId } : { ...source, id: copyId, name, bodyPartId: parentId ?? undefined };
    if (hasCatalogDuplicate(entries, 'service', isFolder ? 'body-parts' : 'services', copy)) {
      throw new RequestError(409, 'В месте копирования уже есть запись с таким названием.', 'CATALOG_DUPLICATE_NAME');
    }

    const copyPosition = (originalId, changed, rank) => {
      statements.copyCatalogPosition.run(changed.id, JSON.stringify(changed), rank, originalId);
    };
    if (isFolder) {
      const foldersByParent = Map.groupBy(bodyParts, (folder) => folder.parentId);
      const positionsByParent = Map.groupBy(services, (item) => item.bodyPartId);
      statements.putBodyPart.run(copy.id, copy.name, copy.parentId, statements.nextBodyPartRank.get(parentId).rank);
      const folderCopies = [[source.id, copy.id]];
      for (const [originalId, clonedId] of folderCopies) {
        (foldersByParent.get(originalId) ?? []).forEach((child, index) => {
          const childId = randomUUID();
          statements.putBodyPart.run(childId, child.name, clonedId, index + 1);
          folderCopies.push([child.id, childId]);
        });
        (positionsByParent.get(originalId) ?? []).forEach((item, index) => {
          copyPosition(item.id, { id: randomUUID(), name: item.name, bodyPartId: clonedId }, index + 1);
        });
      }
    } else {
      copyPosition(source.id, { id: copy.id, name: copy.name, bodyPartId: parentId }, statements.nextCatalogPositionRank.get(parentId).rank);
    }
    audit('service', copy.id, 'catalog.duplicated', { kind, sourceId: source.id, name, parentId }, now);
    const updated = catalogFor('service');
    return { bodyParts: updated.bodyParts, services: updated.services };
  }

  function recordExpense(enterprise, expense, auditDetails) {
    statements.addExpense.run(enterprise, expense.id, JSON.stringify(expense));
    audit(enterprise, expense.id, 'expense.created', { amount: expense.amount, ...auditDetails }, expense.createdAt);
    return expense;
  }

  function addExpense(enterprise, input, now) {
    return recordExpense(enterprise, {
      id: randomUUID(),
      name: requireText(input.name, 'название расхода'),
      amount: positiveAmount(input.amount, 'Сумма'),
      createdAt: now,
    });
  }

  function recordReceiptExpense({ id: stockMovementId, costKopecks: amountKopecks, productName, createdAt }, actor) {
    const source = 'inventory_receipt';
    return recordExpense('service', {
      id: `stock-receipt:${stockMovementId}`, name: `Закупка · ${productName}`, amount: amountKopecks / 100,
      amountKopecks, createdAt, source, stockMovementId,
    }, { amountKopecks, source, stockMovementId, actor });
  }

  function recordSupplierReturnExpense({ id: supplierReturnId, receiptId, productName, refundKopecks, createdAt }, actor) {
    const source = 'inventory_supplier_return';
    const amountKopecks = -refundKopecks;
    const metadata = { source, supplierReturnId, receiptId };
    return recordExpense('service', {
      id: `stock-return:${supplierReturnId}`, name: `Возврат поставщику · ${productName}`, amount: amountKopecks / 100,
      amountKopecks, createdAt, ...metadata,
    }, { amountKopecks, ...metadata, actor });
  }


  function assignmentViewer({ employeeId, accountId, photoOnly }) {
    if (!employeeId || !accountId || !serviceEmployeeActive(employeeId)) return { entries: () => [], read: () => {} };
    return {
      entries() {
        const assignments = orderActions.assignments(employeeId, accountId, photoOnly);
        if (!photoOnly) return assignments;
        return assignments.flatMap(({ document, ...notice }) =>
          document && assignedForPhotos(orderFromRow({ document }), employeeId) ? [notice] : []);
      },
      read(ids, now) {
        if (ids.length) transact(() => orderActions.readAssignments(employeeId, accountId, ids, now));
      },
    };
  }

  function notificationFeed({ supportRevision = null, announcements, accountId, photoOnly, pluginNotices, websiteLeadsOnly }, viewer) {
    const leads = pluginNotices?.list() ?? [];
    if (websiteLeadsOnly) return { notices: leads, unreadCount: leads.filter(({ readAt }) => !readAt).length, supportRevision };
    const assignments = viewer.entries().map((entry) => ({
      ...entry, id: `assignment-${entry.id}`, kind: 'assignment', title: `Наряд № ${entry.orderNumber}`, message: 'Вам назначили работу по наряду.',
    }));
    const approvals = accountId && !photoOnly ? orderActions.approvalNotices() : [];
    const notices = assignments.concat(approvals, announcements?.list() ?? [], leads);
    notices.sort((first, second) => second.createdAt.localeCompare(first.createdAt));
    return { notices, unreadCount: notices.filter(({ readAt }) => !readAt).length, supportRevision };
  }

  function sessionAssignmentOptions(authContext, session) {
    return {
      employeeId: authContext.employeeId ?? session.account?.employeeId,
      accountId: orderActor(session).id,
      photoOnly: authContext.photoEmployeeId?.() !== undefined,
    };
  }

  function sendPhotoContent(response, photo) {
    response.writeHead(200, {
      'Content-Type': photo.mime,
      'Content-Length': photo.content.length,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return response.end(photo.content);
  }

  function sendPhoto(response, url, orderId, photoId) {
    if (!photoId) return sendJson(response, 200, orderPhotos.list(orderId));
    return sendPhotoContent(response, orderPhotos.get(orderId, photoId, { preview: url.searchParams.get('preview') === '1' }));
  }

  function requireServiceStaffEmployee(employeeId) {
    const employee = branchEnterprise === 'service' && serviceEmployeeProfile(employeeId);
    if (!employee || employee.dismissedAt) throw new RequestError(403, 'Доступ к кабинету исполнителя ограничен.');
    return employee;
  }

  function requireAssignedServiceStaffOrder(employeeId, orderId) {
    requireServiceStaffEmployee(employeeId);
    const order = getOrder('service', orderId);
    if (!assignedForPhotos(order, employeeId, true)) throw new RequestError(404, 'Наряд недоступен.');
    return order;
  }

  function projectServiceStaffOrder(order, employeeId, bays, partNames) {
    const teamAssignment = order.employeeId === employeeId ||
      order.detailPerformers?.some((performer) => performer.employeeId === employeeId);
    const items = (order.items ?? []).filter((line) => isMasterTask(line) &&
      (line.employeeId ? line.employeeId === employeeId : teamAssignment));
    return {
      id: order.id, number: order.number, status: storedOrderStatus(order),
      plate: order.plate ?? '', vehicle: order.vehicle ?? '', bay: bays.get(order.bayId) ?? '',
      scheduledAt: order.scheduledAt ?? null, promisedAt: order.promisedAt ?? null,
      items: items.map((line) => ({
        id: line.id, name: line.name, quantity: line.quantity ?? 1, minutes: storedDurationMinutes(line.duration) || null,
        ...(partNames && { bodyPart: partNames.get(line.bodyPartId) ?? line.partName ?? '' }),
      })),
    };
  }

  const serviceStaffBays = () => new Map(managedBays('service', { includeRemoved: true }).map(({ id, name }) => [id, name]));
  const serviceStaffBodyParts = () => statements.bodyParts.all().map(({ id, name }) => ({ id, name }));

  function serviceStaffSnapshot(employeeId) {
    const { id, name, position } = requireServiceStaffEmployee(employeeId);
    const bays = serviceStaffBays();
    const bodyParts = serviceStaffBodyParts();
    const partNames = new Map(bodyParts.map(({ id, name }) => [id, name]));
    const orders = statements.staffPhotoOrders.all({ employeeId }).map(orderFromRow)
      .filter((order) => assignedForPhotos(order, employeeId, true))
      .map((order) => projectServiceStaffOrder(order, employeeId, bays, partNames));
    return { employee: { id, name, position }, orders, accruals: [], bodyParts };
  }

  function serviceStaffOrder(employeeId, orderId) {
    const order = requireAssignedServiceStaffOrder(employeeId, orderId);
    const partNames = new Map(serviceStaffBodyParts().map(({ id, name }) => [id, name]));
    return { order: projectServiceStaffOrder(order, employeeId, serviceStaffBays(), partNames) };
  }

  function sendServiceStaffPhoto(response, employeeId, orderId, photoId, preview) {
    const result = transact(() => {
      requireAssignedServiceStaffOrder(employeeId, orderId);
      if (photoId) return orderPhotos.get(orderId, photoId, { preview });
      return orderPhotos.list(orderId).map(serviceStaffPhotoMetadata);
    }, { readOnly: true });
    return photoId ? sendPhotoContent(response, result) : sendJson(response, 200, result);
  }

  function serviceStaffPhotoMetadata({ id, stage, bodyPartId, createdAt, name, mime, size, hasPreview }) {
    return { id, stage, bodyPartId, createdAt, name, mime, size, hasPreview };
  }

  function addServiceStaffPhoto(employeeId, orderId, input) {
    const saved = transact(() => {
      requireAssignedServiceStaffOrder(employeeId, orderId);
      const { id, name } = serviceEmployeeProfile(employeeId);
      const now = new Date().toISOString();
      const photo = savePhoto(orderId, input, now, { id, name });
      audit('service', orderId, 'order.photo_added', {
        photoId: photo.id, stage: photo.stage, actorId: id, actorName: name,
      }, now);
      return photo;
    });
    wakeNotificationStreams();
    return serviceStaffPhotoMetadata(saved);
  }

  function sendWashStaffOrderPhoto(response, employeeId, orderId, version) {
    // Assignment and image bytes are checked against the same SQLite snapshot.
    const photo = transact(() => {
      const id = washLive?.washStaffOrderPhotoId(employeeId, orderId);
      if (!id || id !== version) throw new RequestError(404, 'Фотография не найдена.');
      return orderPhotos.get(washVehiclePhotoBucket(orderId), id);
    }, { readOnly: true });
    return sendPhotoContent(response, photo);
  }

  function savePhoto(orderId, input, now, account) {
    const bodyPartId = optionalText(input.bodyPartId, 'деталь кузова', 100) || null;
    if (bodyPartId && !statements.selectBodyPart.get(bodyPartId) && !statements.archivedBodyPart.get(bodyPartId)) {
      throw new RequestError(400, 'Выберите деталь кузова из каталога.');
    }
    return orderPhotos.add(orderId, { ...input, bodyPartId }, now, account);
  }

  const inspectionActor = { account: { id: 'inspection-device', name: 'Устройство осмотра' } };
  const noInspectionOrder = () => new RequestError(404, 'Этот наряд не передан на осмотр.', 'DETAILING_INSPECTION_ORDER_UNAVAILABLE');
  const openForInspection = (order) => order && !['delivered', 'cancelled'].includes(storedOrderStatus(order));
  const presentInspectionPhoto = ({ id, name, stage, createdAt, mime, size, hasPreview }) =>
    ({ id, name, stage, createdAt, mime, size, hasPreview });

  function inspectionOrder() {
    const assignment = inspectionAuth.assignment();
    if (!assignment) return null;
    const row = statements.findOrder.get('service', assignment.orderId);
    const order = row && orderFromRow(row);
    return openForInspection(order) ? { ...assignment, order } : null;
  }

  function inspectionView(current) {
    if (!current) return { orderId: null, assignmentId: null };
    const { orderId, assignmentId, order } = current;
    return {
      orderId, assignmentId, orderNumber: order.number, plate: order.plate, model: order.vehicle,
      expectedUpdatedAt: order.updatedAt, inspection: order.inspection ?? '', detailDefects: order.detailDefects ?? [],
      ...(branchType === 'service' && {
        inspectionChecklistItems: serviceSettings.enterpriseProfile().inspectionChecklistItems,
        inspectionChecklist: order.inspectionChecklist ?? [],
      }),
      inspectionPhotos: orderPhotos.list(order.id).filter(({ stage }) => stage === 'intake').map(presentInspectionPhoto),
    };
  }

  function requireInspectionOrder(token, orderId, assignmentId) {
    inspectionAuth.requireSession(token);
    const current = inspectionOrder();
    if (!current || current.orderId !== orderId || current.assignmentId !== assignmentId) throw noInspectionOrder();
    return current;
  }

  function presentInspectionCompletion(completion) {
    if (!completion) return null;
    const { orderId, assignmentId, completedAt } = completion;
    return { orderId, assignmentId, completedAt };
  }

  function readDetailingStaffFinance(employeeId, now, options) {
    const { staff, months } = staffScopes.service;
    return employeePayrollFinance({
      orders: statements.detailingStaffPayrollOrders.all({ employeeId }).map(orderFromRow),
      employeeMotivationAccruals: [...months.entries(), ...staff.accruals()],
      employeePayouts: staff.payouts(),
    }, employeeId, now, options);
  }

  function detailingStaffIntakePhotos(order) {
    return detailingGeneralPhotos(orderPhotos.list(order.id), order.detailDefects ?? []);
  }

  function projectDetailingStaffOrder(order, employeeId, bays, earnings) {
    const photos = detailingStaffIntakePhotos(order);
    const cover = photos.find(({ name }) => /^(?:перед|спереди)(?=$|[\s\p{P}])/iu.test(name)) ??
      photos.find(({ name }) => /^весь автомобиль(?=$|[\s\p{P}])/iu.test(name)) ?? photos[0];
    const materials = (order.items ?? []).filter(({ kind, approval }) =>
      (kind === 'part' || kind === 'consumable') && (!approval || approval === 'approved'));
    return {
      ...projectServiceStaffOrder(order, employeeId, bays),
      earnings,
      photo: cover ? { id: cover.id, hasPreview: cover.hasPreview } : null,
      inspection: order.inspection ?? '',
      defects: (order.detailDefects ?? []).map(({ id, type, zone, note }) => ({ id, type, view: zone, comment: note ?? '' })),
      materials: materials.map(({ id, name, quantity, stockUnit }) => ({
        id, name, quantity: quantity ?? 1, unit: stockUnit ?? '',
      })),
    };
  }

  function sendDetailingStaffOrderPhoto(response, employeeId, orderId, photoId, preview) {
    const photo = transact(() => {
      const order = getOrder('service', orderId);
      if (!assignedForPhotos(order, employeeId, true) || !detailingStaffIntakePhotos(order).some(({ id }) => id === photoId)) {
        throw new RequestError(404, 'Фотография не найдена.');
      }
      return orderPhotos.get(orderId, photoId, { preview });
    }, { readOnly: true });
    return sendPhotoContent(response, photo);
  }

  const projectStaffShift = ({ id, startsAt, endsAt, status }) => ({ id, startsAt, endsAt, status });

  function detailingStaffSchedule(employeeId, { from, to }) {
    return transact(() => {
      const startsAt = new Date(`${from}T00:00:00+03:00`).toISOString();
      const endsBefore = new Date(Date.parse(`${to}T00:00:00+03:00`) + 86_400_000).toISOString();
      const shifts = serviceRecords.teamShifts(employeeId, startsAt, endsBefore, { includeOverlapping: true }).map(projectStaffShift);
      return { from, to, shifts };
    }, { readOnly: true });
  }

  function detailingStaffSnapshot(employeeId) {
    return transact(() => {
      const employee = serviceEmployeeProfile(employeeId);
      if (!employee || employee.dismissedAt) throw new RequestError(401, 'Войдите по номеру телефона и паролю.');
      const { id, name, position, phone } = employee;
      const bays = serviceStaffBays();
      const currentOrders = statements.staffPhotoOrders.all({ employeeId }).map(orderFromRow)
        .filter((order) => assignedForPhotos(order, employeeId, true));
      const employees = new Map([[employeeId, employee]]);
      const schemes = new Map(staffScopes.service.staff.groups().map((scheme) => [scheme.id, scheme]));
      const now = new Date().toISOString();
      const orders = currentOrders.map((order) => {
        for (const { employeeId: performerId, payMode } of order.detailPerformers ?? []) {
          if (payMode === 'motivation' && !employees.has(performerId)) {
            employees.set(performerId, serviceEmployeeProfile(performerId));
          }
        }
        const earnings = detailingOrderEarnings(order, employeeId, employees, schemes, now);
        return projectDetailingStaffOrder(order, employeeId, bays, earnings);
      });
      const finance = readDetailingStaffFinance(employeeId, now);
      const shifts = serviceRecords.teamShifts(employeeId, '', '\uffff').map(projectStaffShift);
      const scheduleRevision = createHash('sha256').update(JSON.stringify(shifts)).digest('base64url');
      return { employee: { id, name, position: position ?? '', phone: phone ?? '' }, orders, finance, scheduleRevision };
    }, { readOnly: true });
  }

  function detailingStaffFinance(employeeId, now, options) {
    return transact(() => readDetailingStaffFinance(employeeId, now, options), { readOnly: true });
  }

  function handoffInspectionOrder(orderId) {
    const result = transact(() => {
      const lastCompleted = presentInspectionCompletion(inspectionAuth.lastCompletion());
      if (orderId === null) return { ...inspectionAuth.handoff(null), orderNumber: null, configured: true, lastCompleted };
      const order = getOrder('service', orderId);
      if (!openForInspection(order)) throw noInspectionOrder();
      const assignment = inspectionAuth.handoff(orderId);
      return { ...assignment, orderNumber: order.number, configured: true, lastCompleted };
    });
    wakeNotificationStreams();
    return result;
  }

  function readInspectionHandoff() {
    return transact(() => {
      const current = inspectionOrder();
      return {
        configured: Boolean(inspectionAuth.account().phone),
        orderId: current?.orderId ?? null,
        orderNumber: current?.order.number ?? null,
        assignmentId: current?.assignmentId ?? null,
        lastCompleted: presentInspectionCompletion(inspectionAuth.lastCompletion()),
      };
    }, { readOnly: true });
  }

  function readInspection(token) {
    return transact(() => {
      inspectionAuth.requireSession(token);
      return inspectionView(inspectionOrder());
    }, { readOnly: true });
  }

  function completeInspection(token, input) {
    if (Object.keys(input).some((key) => !['orderId', 'assignmentId', 'expectedUpdatedAt'].includes(key))) {
      throw new RequestError(400, 'Передайте номер и версию осмотра.');
    }
    const { orderId, assignmentId } = input;
    const version = requireText(input.expectedUpdatedAt, 'версию наряда', 100);
    const finished = transact(() => {
      inspectionAuth.requireSession(token);
      const completed = inspectionAuth.lastCompletion();
      if (completed && completed.orderId === orderId && completed.assignmentId === assignmentId) {
        requireOrderVersion({ enterprise: 'service', updatedAt: completed.expectedUpdatedAt }, version);
        return { result: presentInspectionCompletion(completed), changed: false };
      }
      const current = requireInspectionOrder(token, orderId, assignmentId);
      requireOrderVersion(current.order, version);
      const result = inspectionAuth.complete(orderId, assignmentId, version, new Date().toISOString());
      if (!result) throw noInspectionOrder();
      return { result, changed: true };
    });
    if (finished.changed) wakeNotificationStreams();
    return finished.result;
  }

  function saveInspection(token, input) {
    const { orderId, assignmentId, expectedUpdatedAt, inspection, detailDefects, inspectionChecklist } = input;
    const editable = branchType === 'service' ? ['inspection', 'detailDefects', 'inspectionChecklist'] : ['inspection', 'detailDefects'];
    const accepted = ['orderId', 'assignmentId', 'expectedUpdatedAt', ...editable];
    if (Object.keys(input).some((key) => !accepted.includes(key)) || !editable.some((key) => Object.hasOwn(input, key))) {
      throw new RequestError(400, 'В кабинете осмотра можно изменить только данные осмотра.');
    }
    const saved = transact(() => {
      const current = requireInspectionOrder(token, orderId, assignmentId);
      const { order } = current;
      requireOrderVersion(order, requireText(expectedUpdatedAt, 'версию наряда', 100));
      const changes = {};
      if (Object.hasOwn(input, 'inspection')) changes.inspection = optionalText(inspection, 'заметку осмотра', 4000);
      if (Object.hasOwn(input, 'detailDefects')) {
        const defects = readDetailingDefects(detailDefects);
        if (!defects) {
          throw new RequestError(400, 'Проверьте отметки и фотографии осмотра автомобиля.', undefined, { field: 'detailDefects' });
        }
        if (defects.some(({ photoIds }) => photoIds.some((photoId) => !orderPhotos.hasPhoto(order.id, photoId, 'intake')))) {
          throw new RequestError(400, 'Выберите фотографии приёмки из этого наряда.', undefined, { field: 'detailDefects' });
        }
        changes.detailDefects = defects;
      }
      if (branchType === 'service' && Object.hasOwn(input, 'inspectionChecklist')) {
        changes.inspectionChecklist = validatedInspectionChecklist(inspectionChecklist,
          serviceSettings.enterpriseProfile().inspectionChecklistItems, order.inspectionChecklist);
      }
      const changed = Object.keys(changes).filter((key) => JSON.stringify(order[key]) !== JSON.stringify(changes[key]));
      if (!changed.length) return inspectionView(current);
      const updatedAt = nextOrderTime(new Date().toISOString(), order);
      const next = storeOrder({ ...order, ...changes, updatedAt }, false);
      audit('service', order.id, 'order.updated', { changed, actor: orderActor(inspectionActor) }, updatedAt);
      return inspectionView({ ...current, order: next });
    });
    wakeNotificationStreams();
    return saved;
  }

  function readInspectionPhoto(token, orderId, assignmentId, photoId, preview) {
    return transact(() => {
      requireInspectionOrder(token, orderId, assignmentId);
      if (!orderPhotos.hasPhoto(orderId, photoId, 'intake')) throw new RequestError(404, 'Фотография не найдена.');
      return orderPhotos.get(orderId, photoId, { preview });
    }, { readOnly: true });
  }

  function addInspectionPhoto(token, orderId, input) {
    const photo = transact(() => {
      requireInspectionOrder(token, orderId, input.assignmentId);
      if (input.stage !== undefined && input.stage !== 'intake') throw new RequestError(400, 'Загрузите фотографию приёмки.');
      const now = new Date().toISOString();
      const saved = savePhoto(orderId, { ...input, stage: 'intake', bodyPartId: null }, now, inspectionActor.account);
      audit('service', orderId, 'order.photo_added', {
        photoId: saved.id, stage: saved.stage, actorId: saved.uploadedById, actorName: saved.uploadedByName,
      }, now);
      return presentInspectionPhoto(saved);
    });
    wakeNotificationStreams();
    return photo;
  }

  function deleteInspectionPhoto(token, orderId, photoId, input) {
    const result = transact(() => {
      const current = requireInspectionOrder(token, orderId, input.assignmentId);
      if (!orderPhotos.hasPhoto(orderId, photoId, 'intake')) throw new RequestError(404, 'Фотография не найдена.');
      const version = requireText(input.expectedUpdatedAt, 'версию наряда', 100);
      const order = removeOrderIntakePhoto(orderId, photoId, version, new Date().toISOString(), inspectionActor);
      return { photoId, order: inspectionView({ ...current, order }) };
    });
    wakeNotificationStreams();
    return result;
  }

  function branchPluginProviderStates({ emulator = false } = {}) {
    const bays = catalogFor(branchEnterprise).bays;
    const camera = getBranchCamera().connection({ bays, emulator, forRegistry: true });
    const demoStore = emulator ? getDemoPayments() : null;
    const providers = demoStore?.providerSettings() ?? {};
    const fiscalStatus = demoStore?.paymentCapabilities({ fiscal_receipts: true }).fiscalStatus;
    const checkout = !emulator && terminalCheckout?.providerState();
    const manualChecks = emulator ? {} : Object.fromEntries(paymentAvailability().select.all().map(({ plugin, checkedAt }) => [plugin, checkedAt]));
    const serviceQr = branchSbp?.view();
    const staticQr = serviceQr?.hasQr ?? (!emulator && branchEnterprise === 'wash' ? washCheckout.view().payment.hasQr : undefined);
    const dynamicCheckout = !emulator && sbpCheckout?.settings();
    const paymentStatus = (status) => status === 'ready' || status === 'error' ? status : 'needs_setup';
    return { camera_monitoring: { ...camera, lastCheckedAt: camera.checkedAt, legacyEnabled: emulator, mode: emulator ? 'demo' : undefined },
      fiscal_receipts: {
        status: checkout?.ready ? 'ready' : paymentStatus(fiscalStatus), legacyEnabled: emulator,
        lastCheckedAt: providers.kkt?.lastCheckedAt ?? manualChecks.fiscal_receipts ?? null,
        error: providers.kkt?.checkError ?? '', mode: emulator ? 'demo' : undefined,
        ...(checkout && { terminalCheckout: checkout }),
      },
      sbp: {
        status: dynamicCheckout?.ready || staticQr ? 'ready' : paymentStatus(providers.sbp?.status), legacyEnabled: emulator,
        lastCheckedAt: dynamicCheckout?.checkedAt ?? providers.sbp?.lastCheckedAt ?? manualChecks.sbp ?? null,
        error: providers.sbp?.checkError ?? '', mode: emulator && !staticQr ? 'demo' : undefined,
        ...(staticQr !== undefined && { staticQr }), ...(serviceQr && { staticQrVersion: serviceQr.version }),
        ...(dynamicCheckout && { dynamicCheckout: {
          configured: dynamicCheckout.configured, ready: dynamicCheckout.ready, checkedAt: dynamicCheckout.checkedAt,
          provider: dynamicCheckout.provider, minimumKopecks: dynamicCheckout.minimumKopecks, maximumKopecks: dynamicCheckout.maximumKopecks,
        } }),
      } };
  }

  function branchPluginDetails(scope, includeConfiguration = false) {
    const providerStates = branchPluginProviderStates(scope);
    const { plugins } = scope.list(providerStates);
    const descriptors = Object.fromEntries(plugins.map(({ available, ...descriptor }) => {
      if (!available) return [descriptor.key, { key: descriptor.key, label: descriptor.label, allowed: false, enabled: false, status: 'unavailable' }];
      const { legacyEnabled: _legacy, status: _providerStatus, ...detail } = providerStates[descriptor.key] ?? {};
      return [descriptor.key, { ...descriptor, ...detail, allowed: available }];
    }));
    if (includeConfiguration && descriptors.sbp.enabled && !scope.emulator) {
      descriptors.sbp.dynamicCheckout = sbpCheckout?.settings({ includeDetails: true });
    }
    const archivedPayments = includeConfiguration && scope.recoverSandboxPayments && getDemoPayments().hasHistory();
    return { plugins: descriptors, canConfigure: scope.canConfigure, emulator: scope.emulator,
      ...(includeConfiguration && (scope.emulator || archivedPayments) && { fiscalRecovery: getDemoPayments().hasFiscalRecovery() }),
      ...(archivedPayments && { archivedPayments: true }) };
  }

  function paymentPluginPolicy(scope) {
    if (!scope) return {};
    const providerStates = branchPluginProviderStates(scope);
    const { plugins } = scope.list(providerStates);
    return {
      plugins: Object.fromEntries(plugins.map(({ key, available, enabled }) => [key, available && enabled])),
      requirePlugin: (key) => scope.requireNewOperation(key, branchPluginProviderStates(scope)),
    };
  }

  function requireSbpEnabled(scope) {
    if (!scope) return;
    const state = branchPluginProviderStates(scope);
    const { enabled } = scope.requireAvailable('sbp', state);
    if (!enabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED');
    return state.sbp;
  }

  function requireManualSbp(scope) {
    const provider = requireSbpEnabled(scope);
    if (!provider || scope.emulator) return;
    if (provider.dynamicCheckout?.ready) {
      throw new RequestError(409, 'Создайте оплату по СБП по ссылке или QR-коду.', 'SBP_CHECKOUT_REQUIRED');
    }
    if (!provider.staticQr) {
      throw new RequestError(409, 'Подключите провайдера СБП или загрузите постоянный QR-код филиала.', 'SBP_NOT_READY');
    }
  }

  async function handleSbpCheckout(request, response, pathname, auth) {
    const settings = sbpCheckoutSettingsRoute.exec(pathname);
    const orderId = sbpCheckoutOrderRoute.exec(pathname)?.[1];
    if (!settings && !orderId) return false;
    const scope = auth.branchPlugins;
    if (!sbpCheckout || !auth.tenant || !scope || scope.emulator) throw new RequestError(404, 'Раздел недоступен.');
    const { method } = request;
    if (settings) {
      const check = Boolean(settings[1]);
      if (method !== (check ? 'POST' : 'PATCH')) throw new RequestError(405, 'Действие недоступно.');
      const authorizeConfiguration = () => {
        scope.authorizeConfiguration();
        requireSbpEnabled(scope);
      };
      authorizeConfiguration();
      const input = await requestBody(request, check ? 2048 : 12 * 1024);
      authorizeConfiguration();
      if (check) {
        if (Object.keys(input).length) throw new RequestError(400, 'Проверьте параметры запроса.');
        await sbpCheckout.checkConnection(authorizeConfiguration);
      } else {
        sbpCheckout.saveSettings(input);
      }
      wakeNotificationStreams();
      sendJson(response, 200, branchPluginDetails(scope, true));
      return true;
    }
    if (!['GET', 'POST'].includes(method)) throw new RequestError(405, 'Действие недоступно.');
    const authorize = () => {
      const session = auth.requireServiceSession(request);
      if (auth.canViewFinancials !== true) throw new RequestError(403, 'У вашей учётной записи нет доступа к оплате.');
      return session;
    };
    authorize();
    if (method === 'GET') {
      getOrder(branchEnterprise, orderId);
      sendJson(response, 200, sbpCheckout.view(orderId));
      return true;
    }
    const input = await requestBody(request, 1024);
    const actor = orderActor(authorize());
    if (Object.keys(input).some((key) => key !== 'expectedUpdatedAt')) throw new RequestError(400, 'Проверьте параметры оплаты.');
    const expectedUpdatedAt = requireText(input.expectedUpdatedAt, 'версию заказа', 100);
    const result = await sbpCheckout.start({ orderId, actor, expectedUpdatedAt, requireEnabled: () => {
      requireSbpEnabled(scope);
      if (scope.recoverSandboxPayments) {
        const demoPayments = getDemoPayments();
        rejectPendingDemoPayment(demoPayments, orderId);
        rejectManualPrepaymentSettlement(demoPayments, branchEnterprise, orderId, false);
      }
    } });
    sendJson(response, 202, result);
    return true;
  }

  function viewWashCheckout(settings, request, scope) {
    const sbpReady = !scope || !settings.payment.hasQr ||
      scope.list(branchPluginProviderStates(scope)).plugins.find(({ key }) => key === 'sbp')?.status === 'ready';
    const view = presentWashCheckout(settings, request);
    if (!sbpReady) view.payment.qrImageUrl = '';
    return view;
  }

  async function handleBranchPluginDetails(request, response, url, match, scope) {
    if (!scope || !branchEnterprise) throw new RequestError(404, 'Раздел недоступен.');
    const [, key, action] = match;
    const isShift = key === 'camera_monitoring' && !action && url.searchParams.get('view') === 'shift';
    const method = request.method;
    if (isShift ? method !== 'GET' : action ? method !== 'POST' : key ? !['GET', 'PATCH'].includes(method) : method !== 'GET') {
      throw new RequestError(405, 'Действие недоступно.');
    }
    if (!isShift) scope.authorizeConfiguration();
    const sbpChange = key === 'sbp' && method === 'PATCH' && branchSbp;
    const bodyLimit = key === 'camera_monitoring' && method === 'PATCH' ? 1024 * 1024
      : sbpChange ? washCheckoutBodyLimit : 32 * 1024;
    const input = method === 'GET' ? null : await requestBody(request, bodyLimit);
    if (sbpChange) requireSbpEnabled(scope);
    const qrChange = sbpChange ? await readBranchSbpChange(input.config) : null;
    if (input) scope.authorizeConfiguration();
    const bounds = { emulator: scope.emulator, now: new Date().toISOString() };
    branchPluginProviderStates(scope);
    const result = transact(() => {
      const details = branchPluginDetails(scope, !isShift);
      if (!key) return details;
      const plugin = details.plugins[key];
      if (!plugin.allowed) throw new RequestError(403, 'Плагин недоступен для этого филиала.', 'BRANCH_PLUGIN_UNAVAILABLE');
      if (key === 'camera_monitoring') {
        if (!plugin.enabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED');
        const camera = getBranchCamera();
        const bays = catalogFor(branchEnterprise).bays;
        const cameraContext = { ...bounds, bays, includeSettings: !isShift };
        if (isShift) {
          return camera.state({ ...cameraContext, orders: statements.cameraOrders.all(branchEnterprise) });
        }
        if (method === 'PATCH') return camera.save(input.config, cameraContext);
        if (action === 'check') return camera.check(input, cameraContext);
        if (action === 'events') {
          scope.requireNewOperation(key, branchPluginProviderStates(scope));
          return camera.recordDemoEvent(input, cameraContext);
        }
        if (action) throw new RequestError(404, 'Действие для камер недоступно.');
        return camera.state(cameraContext);
      }
      if (key === 'sbp' && branchSbp && !action) {
        if (!qrChange) return details;
        if (!plugin.enabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED');
        const { version, hasQr } = branchSbp.save(qrChange);
        audit('service', 'payment-sbp', 'catalog.sbp_qr_updated', { version, hasQr }, bounds.now);
        return branchPluginDetails(scope, true);
      }
      if (scope.emulator || action !== 'check' || method !== 'POST') throw new RequestError(404, 'Действие недоступно.');
      if (!plugin.enabled) throw new RequestError(403, 'Плагин выключен.', 'BRANCH_PLUGIN_DISABLED');
      paymentAvailability().write.run(key, bounds.now);
      return branchPluginDetails(scope, true);
    }, { readOnly: method === 'GET' });
    if (qrChange) wakeNotificationStreams();
    return sendJson(response, 200, result);
  }

  async function handleDemoPayments(request, response, url, authContext) {
    const scope = authContext.demoPayments;
    const route = demoPaymentsRoute.exec(url.pathname);
    if (!scope || !branchEnterprise || !route || (route[2] && route[1] !== 'operations')) {
      throw new RequestError(404, 'Раздел недоступен в этом филиале.');
    }
    const [, action, operationId] = route;
    const method = request.method;
    if (action ? method !== 'POST' : !['GET', 'PATCH'].includes(method)) {
      throw new RequestError(405, 'Действие недоступно.');
    }
    const configure = method === 'PATCH' || action === 'check' || action === 'shift';
    scope.authorize(configure);
    if (scope.recoveryOnly && method === 'PATCH') {
      throw new RequestError(409, 'Доступны только ранее созданные операции.', 'PAYMENT_ARCHIVE_ONLY');
    }
    if (authContext.branchPlugins) branchPluginProviderStates(authContext.branchPlugins);
    const currentPolicy = () => scope.recoveryOnly ? { plugins: { fiscal_receipts: false, sbp: false } }
      : paymentPluginPolicy(authContext.branchPlugins);
    if (method === 'GET') {
      const orderId = url.searchParams.get('orderId');
      const store = getDemoPayments();
      const result = transact(() => {
        const order = orderId === null ? null : getOrder(branchEnterprise, orderId);
        const state = store.state(orderId, currentPolicy().plugins);
        return order ? { ...state, settlement: store.getSettlement(orderId, order) } : state;
      }, { readOnly: true });
      return sendJson(response, 200, result);
    }
    const input = await requestBody(request, 32 * 1024);
    const session = scope.authorize(configure);
    const now = new Date().toISOString();
    const store = getDemoPayments();
    const result = transact(() => {
      const policy = currentPolicy();
      if (scope.recoveryOnly && ((action === 'shift' && input.action !== 'close') ||
        (action === 'check' && (input.provider !== 'kkt' || input.offline === true || !store.hasFiscalRecovery())))) {
        throw new RequestError(409, 'Доступны только ранее созданные операции.', 'PAYMENT_ARCHIVE_ONLY');
      }
      if (method === 'PATCH' || action === 'check') {
        const authority = authContext.branchPlugins;
        if (authority) {
          const providers = method === 'PATCH' ? Object.keys(input.providers ?? {}) : [input.provider];
          if (method === 'PATCH' && Object.hasOwn(input, 'seller')) providers.push('kkt');
          const requiredPlugins = new Set();
          for (const id of providers) {
            const recoveringFiscal = action === 'check' && id === 'kkt' && store.hasFiscalRecovery();
            if (!recoveringFiscal && Object.hasOwn(paymentPlugins, id)) {
              requiredPlugins.add(paymentPlugins[id]);
            }
          }
          for (const key of requiredPlugins) authority.requireAvailable(key, branchPluginProviderStates(authority));
        }
        return method === 'PATCH' ? store.saveSettings(input, now, policy.plugins) : store.check(input, now, policy.plugins);
      }
      if (action === 'shift') return store.shift(input, now, policy.plugins);
      const enterprise = branchEnterprise;
      const context = {
        now,
        recoveryOnly: scope.recoveryOnly,
        ...policy,
        getOrder: (id) => getOrder(enterprise, id),
        closeOrder(id) {
          const order = getOrder(enterprise, id);
          if (storedOrderStatus(order) === 'delivered') return order;
          return changeOrder(enterprise, id, { status: 'delivered', expectedUpdatedAt: order.updatedAt }, now, session);
        },
        record(operation) {
          const { id, orderId, amount, method, originalPaymentId, reason, splitPart, splitFrom, expectedBalanceKopecks } = operation;
          const fields = { requestId: id, amount, method };
          if (operation.kind === 'refund') {
            return applyRefund(enterprise, orderId, { ...fields, paymentId: originalPaymentId, reason }, now, session);
          }
          if (splitPart) Object.assign(fields, { splitPart, expectedBalanceKopecks, ...(splitFrom && { splitFrom }) });
          return applyPayment(enterprise, orderId, fields, now, session, {
            autoCloseWash: operation.kind === 'payment', source: 'sandbox',
          });
        },
      };
      return operationId ? store.advance(operationId, input, context) : store.create(input, context);
    });
    if (result.order) {
      wakeNotificationStreams();
      result.order = authContext.presentOrder?.(result.order) ?? result.order;
    }
    return sendJson(response, 200, result);
  }

  async function handle(request, response, url, authContext) {
    const { pathname } = url;
    const method = request.method;
    if (detailing && url.searchParams.get('enterprise') === 'detailing') url.searchParams.set('enterprise', 'service');
    const {
      requireServiceSession, requireBillingAdmin, serviceAuth,
      presentState,
    } = authContext;
    const mayViewPayroll = () => authContext.canViewPayroll ?? (authContext.canViewFinancials !== false);

    try {
      if (await handleSbpCheckout(request, response, pathname, authContext)) return;
      if (await terminalCheckout?.handle(request, response, pathname, authContext)) return;
      if (demoPaymentsPath.test(pathname)) return await handleDemoPayments(request, response, url, authContext);
      if (pathname === '/api/branch-plugins/sbp/qr') {
        const scope = authContext.branchPlugins;
        if (!branchSbp || !scope) throw new RequestError(404, 'Раздел недоступен.');
        if (method !== 'GET') throw new RequestError(405, 'Действие недоступно.');
        requireServiceSession(request);
        if (authContext.canViewFinancials !== true) throw new RequestError(403, 'У вашей учётной записи нет доступа к оплате.');
        scope.requireNewOperation('sbp', branchPluginProviderStates(scope));
        const version = requireText(url.searchParams.get('v'), 'версию QR-кода', 16);
        const bytes = /^\d+$/.test(version) && Number.isSafeInteger(Number(version)) ? branchSbp.image(Number(version)) : null;
        if (!bytes) throw new RequestError(404, 'QR-код оплаты изменился или не настроен.', 'SBP_QR_NOT_FOUND');
        response.writeHead(200, {
          'Content-Type': 'image/png', 'Content-Length': bytes.length, 'Cache-Control': 'private, no-store',
          'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
        });
        return response.end(bytes);
      }
      const branchPlugin = branchPluginDetailsRoute.exec(pathname);
      if (branchPlugin) return await handleBranchPluginDetails(request, response, url, branchPlugin, authContext.branchPlugins);
      if (branchEnterprise === 'wash' && !['GET', 'HEAD'].includes(method) && /^\/api\/catalog\/bays(?:\/|$)/.test(pathname)) {
        throw new RequestError(403, 'Откройте «Настройки → Боксы» в этом филиале, чтобы изменить боксы.', 'WASH_BOXES_PLATFORM_ONLY');
      }
      if (branchEnterprise === 'service' && !['GET', 'HEAD'].includes(method) && /^\/api\/catalog\/bays(?:\/|$)/.test(pathname)) {
        requireServiceSession(request);
        throw new RequestError(403, 'Откройте «Настройки → Посты» в этом филиале, чтобы изменить посты.', 'SERVICE_POSTS_PLATFORM_ONLY');
      }
      if (method === 'GET' && pathname === '/api/health') return sendJson(response, 200, { ok: true });
      if (handleDetailingDemoTelephony(request, response, url, authContext, branchEnterprise)) return;
      if (pathname === telephonyCallbackResolutionPath) {
        await callbackResolutions.handle(request, response, url, authContext, {
          connectionVersion: source => source === 'exolve' ? exolve.profile()?.connectedAt : telephonyProviders.connectionVersion(source),
          cachedCall: (source, day, id) => source === 'exolve' ? exolve.cachedCall(day, id) : telephonyProviders.cachedCall(source, day, id),
        });
        return;
      }
      if (await exolve.handle(request, response, url, authContext)) return;
      if (await telephonyProviders.handle(request, response, url, authContext)) return;
      const messengerAvailable = process.env.CRM_MODE === 'local'
        || (authContext.tenant === true && Boolean(branchEnterprise));
      function requireMessengerSession() {
        const session = requireServiceSession(request);
        if (authContext.tenant && !session.canUseMessenger) {
          throw new RequestError(403, 'У вашей учётной записи нет доступа к Messenger.');
        }
        return session;
      }
      const messengerPlugin = authContext.branchPlugins;
      const requireNewMessengerOperation = () => messengerPlugin?.requireNewOperation('messenger');
      const maxRoute = maxConnectionRoute.exec(pathname);
      if (maxRoute) {
        if (!messengerAvailable || !branchEnterprise) {
          throw new RequestError(404, 'Раздел недоступен.');
        }
        const [, attemptId, accountHash] = maxRoute;
        if (!(attemptId || accountHash ? ['DELETE'] : ['GET', 'POST', 'DELETE']).includes(method)) {
          throw new RequestError(405, 'Действие недоступно.');
        }
        const session = requireMessengerSession();
        function requireMaxAdmin() {
          const current = requireMessengerSession();
          if (!session.editScope || current.editScope !== session.editScope) {
            throw new RequestError(401, 'Войдите в сервис повторно.');
          }
          if ((authContext.tenant ? current.canManageMessengers : current.canEditClosedOrders) !== true) {
            throw new RequestError(403, 'Подключение MAX доступно владельцу или управляющему.');
          }
          messengerPlugin?.requireAvailable('messenger');
        }
        requireMaxAdmin();
        if (!attemptId) messengerPlugin?.requireEnabled('messenger');
        if (method === 'POST') {
          authContext.limitMessengerAction?.('max_pair');
          const { accountId } = await requestBody(request, 1024);
          if (accountId !== undefined && (typeof accountId !== 'string' || !maxAccountIdPattern.test(accountId))) {
            throw new RequestError(400, 'Не удалось определить аккаунт MAX.');
          }
          requireMaxAdmin();
          messengerPlugin?.requireEnabled('messenger');
          return sendJson(response, 200, maxConnectionView(getMaxConnection().start(session.editScope, requireMaxAdmin, accountId)));
        }
        const connection = getMaxConnection();
        if (method === 'GET') {
          connection.restore();
          return sendJson(response, 200, maxConnectionView(connection.view(session.editScope)));
        }
        return sendJson(response, 200, maxConnectionView(attemptId
          ? connection.cancel(session.editScope, attemptId)
          : connection.disconnect(session.editScope, accountHash ? `max:${accountHash}` : undefined)));
      }
      const messengerRoute = messengerRoutePattern.exec(pathname);
      if (messengerRoute) {
        const messengerEnterprise = branchEnterprise ?? 'service';
        if (!messengerAvailable || (url.searchParams.get('enterprise') ?? messengerEnterprise) !== messengerEnterprise) {
          throw new RequestError(404, 'Раздел недоступен.');
        }
        const [, tagged, encodedId, action] = messengerRoute;
        if (method !== (action && action !== 'contact' ? 'POST' : 'GET')) throw new RequestError(405, 'Действие недоступно.');
        const session = requireMessengerSession();
        function requireSameMessengerSession() {
          const current = requireMessengerSession();
          if (session.editScope ? current.editScope !== session.editScope : current !== session) {
            throw new RequestError(401, 'Войдите в сервис повторно.');
          }
        }
        const notificationUserId = messengerPlugin ? session.account?.id : null;
        let id;
        if (encodedId) {
          try { id = decodeURIComponent(encodedId); } catch { throw new RequestError(400, 'Проверьте адрес переписки.'); }
          if (!id || id.length > 200 || /[\p{Cc}]/u.test(id)) throw new RequestError(400, 'Проверьте адрес переписки.');
        }
        const demoAllowed = authContext.demoDetailing === true && branchEnterprise === 'service' && Boolean(session.editScope);
        function messengerReadOnly() {
          try {
            requireNewMessengerOperation();
            return false;
          } catch (error) {
            if (!['BRANCH_PLUGIN_UNAVAILABLE', 'BRANCH_PLUGIN_DISABLED', 'BRANCH_PLUGIN_NOT_READY'].includes(error?.code)) throw error;
            return true;
          }
        }
        const channels = authContext.messengerChannels ?? [];
        const rawOffset = url.searchParams.get('offset');
        if (rawOffset !== null && (!/^\d{1,4}$/.test(rawOffset) || Number(rawOffset) > 1000)) {
          throw new RequestError(400, 'Не удалось прочитать страницу переписки.');
        }
        const offset = Number(rawOffset ?? 0);
        const externalChannel = id && channels.find(channel => channel.owns(id));
        if (tagged) {
          const query = requireText(url.searchParams.get('query'), 'поисковый запрос', 120);
          const contacts = getMessengerContacts();
          const readOnly = messengerReadOnly();
          const messenger = getServiceMessenger();
          const conversations = [];
          for (const entry of contacts.findTagged(query)) {
            const channel = channels.find(({ provider }) => provider === entry.ref.provider);
            const conversation = channel
              ? channel.taggedConversation?.(entry, { readOnly, authorize: requireSameMessengerSession })
              : messenger.getContactConversation(entry.ref.threadKey, { readOnly });
            if (!conversation || messengerContactRef(conversation).contactKey !== entry.ref.contactKey) continue;
            conversations.push(messengerContactView(conversation, entry.tags));
          }
          return sendJson(response, 200, { conversations });
        }
        if (action === 'tags' || action === 'contact') {
          if (action === 'tags') requireNewMessengerOperation();
          const input = action === 'tags' ? await requestBody(request, 4096) : null;
          requireSameMessengerSession();
          if (externalChannel?.readLimit) authContext.limitMessengerAction?.(externalChannel.readLimit);
          const conversation = externalChannel
            ? await externalChannel.contactConversation?.(id, requireSameMessengerSession)
            : getServiceMessenger().getContactConversation(id, { readOnly: messengerReadOnly() });
          requireSameMessengerSession();
          if (!conversation) throw new RequestError(404, 'Переписка не найдена.');
          const contacts = getMessengerContacts();
          const ref = messengerContactRef(conversation);
          if (action === 'contact') return sendJson(response, 200, {
            conversation: messengerContactView({ ...conversation, ...(messengerReadOnly() && { canSend: false }) }, contacts.tagsFor(ref)),
          });
          requireNewMessengerOperation();
          const tags = contacts.changeTags(ref, input, messengerContactView(conversation, []));
          return sendJson(response, 200, { tags });
        }
        if (externalChannel) {
          if (!action) {
            if (externalChannel.readLimit) authContext.limitMessengerAction?.(externalChannel.readLimit);
            return sendJson(response, 200, await externalChannel.messages(id, { offset, authorize: requireSameMessengerSession }));
          }
          const authorize = () => {
            requireSameMessengerSession();
            requireNewMessengerOperation();
          };
          authorize();
          if (action === 'messages' && externalChannel.sendLimit) authContext.limitMessengerAction?.(externalChannel.sendLimit);
          if (action === 'read' && externalChannel.readLimit) authContext.limitMessengerAction?.(externalChannel.readLimit);
          const input = await requestBody(request, 4096);
          return sendJson(response, 200, action === 'read'
            ? await externalChannel.markRead(id, input?.through, authorize)
            : await externalChannel.send(id, input, authorize));
        }
        if (isDetailingDemoConversation(id)) {
          if (!demoAllowed) throw new RequestError(404, 'Переписка не найдена.');
          const demo = detailingDemoMessenger ??= createDetailingDemoMessenger();
          if (!action) return sendJson(response, 200, demo.messages(session.editScope, id, { readOnly: messengerReadOnly() }));
          const input = await requestBody(request, action === 'read' ? 4096 : messengerSendBodyLimit);
          requireSameMessengerSession();
          if (action === 'read') requireNewMessengerOperation();
          const result = action === 'read' ? demo.markRead(session.editScope, id, input.through)
            : demo.send(session.editScope, id, input, requireNewMessengerOperation);
          return sendJson(response, 200, result);
        }
        const messenger = getServiceMessenger();
        if (action === 'read') {
          const { through } = await requestBody(request, 4096);
          requireSameMessengerSession();
          requireNewMessengerOperation();
          return sendJson(response, 200, transact(() => messenger.markRead(id, through, notificationUserId)));
        }
        if (action === 'messages') {
          if (!branchEnterprise) throw new RequestError(404, 'Раздел недоступен.');
          authContext.limitMessengerAction?.('max_send');
          const input = await requestBody(request, messengerSendBodyLimit);
          requireSameMessengerSession();
          if (input.attachment != null) authContext.limitMessengerAction?.('max_upload');
          const connection = getMaxConnection();
          const result = await connection.send(id, input, requireSameMessengerSession, requireNewMessengerOperation);
          return sendJson(response, 200, result);
        }
        if (id) return sendJson(response, 200, transact(() => messenger.messages(id), { readOnly: true }));
        const requestedChannel = url.searchParams.get('channel');
        const requestedConnection = url.searchParams.get('connection');
        if (requestedConnection !== null && (!requestedChannel || !/^[a-z][a-z\d_-]{0,24}:[a-z\d-]{1,100}$/.test(requestedConnection))) {
          throw new RequestError(400, 'Не удалось определить аккаунт Messenger.');
        }
        const selectedChannels = requestedChannel ? channels.filter(({ provider }) => provider === requestedChannel) : channels;
        if (requestedChannel && !selectedChannels.length) throw new RequestError(404, 'Канал Messenger недоступен.');
        if (offset > 0) for (const channel of selectedChannels) {
          if (channel.readLimit) authContext.limitMessengerAction?.(channel.readLimit);
        }
        const readOnly = messengerReadOnly();
        const userId = readOnly ? null : notificationUserId;
        if (!requestedChannel && branchEnterprise && !readOnly && !demoAllowed) getMaxConnection().restore();
        const result = requestedChannel ? { connections: [], conversations: [], unread: 0 }
          : transact(() => messenger.inbox({ readOnly, userId }), { readOnly: true });
        const pages = await Promise.all(selectedChannels.map(channel => channel.inbox({
          readOnly, offset, connectionId: requestedConnection ?? undefined, authorize: requireSameMessengerSession,
          authorizeReceipt() {
            requireSameMessengerSession();
            requireNewMessengerOperation();
          },
        })));
        if (selectedChannels.length) requireSameMessengerSession();
        const finalReadOnly = readOnly || (selectedChannels.length > 0 && messengerReadOnly());
        for (const page of pages.filter(Boolean)) {
          const { connection, connections = connection ? [connection] : [], conversations, nextOffset, accountOffsets } = page;
          const channelUnread = page.unread ?? conversations.reduce((sum, chat) => sum + chat.unread, 0);
          result.unread += channelUnread;
          if (userId && !finalReadOnly) result.notificationUnread = (result.notificationUnread ?? 0) + channelUnread;
          for (const account of connections) {
            if (!result.connections.some(({ id: connectionId }) => connectionId === account.id)) result.connections.push(account);
          }
          for (const chat of conversations) {
            result.conversations.push({ ...chat, ...(finalReadOnly && { canSend: false }),
              ...(userId && !finalReadOnly && { notificationUnread: chat.unread }) });
          }
          if (Number.isInteger(nextOffset) && connections.length) (result.channelOffsets ??= {})[connections[0].provider] = nextOffset;
          if (accountOffsets) Object.assign(result.accountOffsets ??= {}, accountOffsets);
        }
        if (pages.some(Boolean)) result.conversations.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
        if (!requestedChannel && demoAllowed && !result.connections.length) {
          const demo = detailingDemoMessenger ??= createDetailingDemoMessenger();
          const inbox = demo.inbox(session.editScope, { readOnly });
          if (inbox) return sendJson(response, 200, messengerPlugin
            ? { ...inbox, readOnly, notificationUnread: userId ? inbox.unread : 0 }
            : inbox);
        }
        if (result.conversations.length) {
          const contacts = getMessengerContacts();
          result.conversations = result.conversations.map(chat => messengerContactView(chat, contacts.tagsFor(messengerContactRef(chat))));
        }
        if (messengerPlugin) {
          return sendJson(response, 200, { ...result, readOnly: finalReadOnly, notificationUnread: result.notificationUnread ?? 0 });
        }
        return sendJson(response, 200, result);
      }
      if (branchEnterprise === 'wash' && !washBranchRoute.test(pathname) && !washStockRoute.test(pathname) && !washStaffRoute.test(pathname)) {
        throw new RequestError(404, 'Раздел недоступен в этом филиале.');
      }
      const vehiclePhotoRoute = /^\/api\/orders\/([\w-]+)\/vehicle-photo$/.exec(pathname);
      if (vehiclePhotoRoute) {
        if (branchEnterprise === 'service' || (url.searchParams.has('enterprise') && url.searchParams.get('enterprise') !== 'wash')) {
          throw new RequestError(404, 'Раздел доступен только на автомойке.');
        }
        if (method !== 'GET' && method !== 'HEAD') throw new RequestError(405, 'Фотография доступна только для просмотра.');
        requireServiceSession(request);
        const order = getOrder('wash', vehiclePhotoRoute[1]);
        if (!order.washVehiclePhotoId || url.searchParams.get('v') !== order.washVehiclePhotoId) {
          throw new RequestError(404, 'Фотография не найдена.');
        }
        return sendPhoto(response, url, washVehiclePhotoBucket(order.id), order.washVehiclePhotoId);
      }
      if (pathname === '/api/plate-recognition') {
        if ((branchEnterprise && branchEnterprise !== 'wash') || url.searchParams.get('enterprise') !== 'wash') {
          throw new RequestError(404, 'Раздел доступен только на автомойке.');
        }
        if (method !== 'POST') throw new RequestError(405, 'Распознавание доступно при отправке фотографии.');
        requireServiceSession(request);
        const { data } = await requestBody(request, washPlateRequestLimit);
        requireServiceSession(request);
        authContext.checkWrite?.(pathname, method, { enterprise: 'wash' });
        const image = readWashPlateJpeg(data);
        const { recognizeWashPlate } = await import('./wash-plate-ocr.mjs');
        const { plate, confidence } = await recognizeWashPlate(image);
        return sendJson(response, 200, { plate, confidence });
      }
      const auth = /^\/api\/service-auth\/(session|login|logout|lock|unlock)$/.exec(pathname);
      if (auth && method === (auth[1] === 'session' ? 'GET' : 'POST')) {
        const payload = method === 'POST' ? await requestBody(request) : {};
        return sendJson(response, 200, serviceAuth(auth[1], request, response, payload, serviceEmployeeProfile));
      }
      if (pathname.startsWith('/api/employees/')) {
        const enterprise = enterpriseKey(url.searchParams.get('enterprise') ?? branchEnterprise ?? 'service');
        const employee = /^\/api\/employees\/([\w-]+)\/documents(?:\/|$)/.exec(pathname);
        if (employee) authContext.verifyBranchPayrollEmployee?.(employee[1]);
        if (await staffScopes[enterprise].documents(request, response, pathname, { requireServiceSession, sendJson })) return;
      }
      if (method === 'GET' && pathname === '/api/state') {
        const enterprise = enterpriseKey(url.searchParams.get('enterprise') ?? branchEnterprise);
        const expected = url.searchParams.get('offlineUserId');
        if (enterprise === 'service' || expected !== null) {
          const session = requireServiceSession(request);
          if (expected !== null) offlineAccount(session, expected);
        }
        const now = new Date().toISOString();
        if (mayViewPayroll() && staffScopes[enterprise].months.needsClose(now)) {
          transact(() => closeMotivationMonths(now, enterprise));
        }
        const snapshot = state(enterprise);
        if (mayViewPayroll()) snapshot.employeePayrollBalances = payrollBalancesForState(enterprise, snapshot, now);
        if (enterprise === 'wash') snapshot.washCheckoutSettings = viewWashCheckout(snapshot.washCheckoutSettings, request, authContext.branchPlugins);
        if (authContext.demoPayments?.recoveryOnly) {
          snapshot.demoPayments = { enabled: false, canConfigure: false };
        } else if (authContext.demoPayments?.canView) {
          const policy = paymentPluginPolicy(authContext.branchPlugins);
          snapshot.demoPayments = { enabled: true, canConfigure: authContext.demoPayments.canConfigure,
            ...(authContext.branchPlugins && { capabilities: getDemoPayments().paymentCapabilities(policy.plugins) }) };
        }
        if (authContext.branchPlugins) snapshot.branchPlugins = branchPluginDetails(authContext.branchPlugins);
        const body = presentState?.(snapshot) ?? snapshot;
        if (branchEnterprise === 'wash') return await sendGzipJson(request, response, 200, body);
        return sendJson(response, 200, body);
      }
      if (method === 'GET' && pathname === '/api/booking/state') {
        const enterprise = enterpriseKey(url.searchParams.get('enterprise') ?? 'service');
        if (enterprise !== 'service') throw new RequestError(404, 'Раздел доступен только в автосервисе.');
        const session = requireServiceSession(request);
        const expected = url.searchParams.get('offlineUserId');
        if (expected !== null) offlineAccount(session, expected);
        return sendJson(response, 200, transact(serviceBookingState, { readOnly: true }));
      }
      if (method === 'GET' && pathname === '/api/clients/lookup') {
        enterpriseKey('service');
        const session = requireServiceSession(request);
        const expected = url.searchParams.get('offlineUserId');
        if (expected !== null) offlineAccount(session, expected);
        const kind = url.searchParams.get('kind');
        const query = clientLookupQuery(kind, url.searchParams.get('q'));
        return sendJson(response, 200, query ? serviceClientDirectory().lookup(kind, query) : []);
      }
      if (method === 'PATCH' && pathname === '/api/enterprise-profile') {
        requireServiceSession(request);
        const input = await requestBody(request);
        requireServiceSession(request);
        const result = transact(() => {
          const saved = serviceSettings.saveEnterpriseProfile(input);
          audit('service', 'profile', 'enterprise.profile_updated', {}, new Date().toISOString());
          return saved;
        });
        return sendJson(response, 200, result);
      }
      const companyRequisites = /^\/api\/enterprise-profile\/companies(?:\/([\w-]+))?$/.exec(pathname);
      if (companyRequisites?.[1] && method === 'DELETE') {
        requireServiceSession(request);
        authContext.checkWrite?.(pathname, method, { enterprise: 'service' });
        const id = companyRequisites[1];
        const result = transact(() => {
          if (id === primaryServiceCompanyId) throw new RequestError(409, 'Основную компанию удалить нельзя.');
          if (!serviceSettings.company(id)) throw new RequestError(404, 'Компания-исполнитель не найдена.');
          const used = db.prepare(`
            SELECT 1 FROM orders WHERE enterprise = 'service' AND json_extract(document, '$.issuerCompanyId') = ?
            UNION ALL
            SELECT 1 FROM service_deleted_orders WHERE json_extract(document, '$.issuerCompanyId') = ?
            UNION ALL
            SELECT 1 FROM service_order_drafts WHERE json_extract(form, '$.issuerCompanyId') = ?
            UNION ALL
            SELECT 1 FROM service_document_versions
              WHERE json_extract(snapshot, '$.order.issuerCompanyId') = ? OR json_extract(snapshot, '$.profile.id') = ?
            LIMIT 1
          `).get(id, id, id, id, id);
          if (used) throw new RequestError(409, 'Компания указана в наряде, черновике или документе.', 'ISSUER_COMPANY_IN_USE');
          serviceSettings.removeCompany(id);
          audit('service', id, 'enterprise.company_deleted', {}, new Date().toISOString());
          return { id };
        });
        if (detailing) wakeNotificationStreams();
        return sendJson(response, 200, result);
      }
      if (companyRequisites && method === (companyRequisites[1] ? 'PATCH' : 'POST')) {
        requireServiceSession(request);
        const input = await requestBody(request);
        requireServiceSession(request);
        const id = companyRequisites[1];
        const result = transact(() => {
          const saved = serviceSettings.saveCompany(id, input);
          audit('service', saved.id, id ? 'enterprise.company_updated' : 'enterprise.company_created', {}, new Date().toISOString());
          return saved;
        });
        return sendJson(response, id ? 200 : 201, result);
      }
      if (!authContext.tenant && pathname === '/api/subscription' && (method === 'GET' || method === 'PATCH')) {
        if (method === 'GET') {
          const session = requireServiceSession(request);
          return sendJson(response, 200, serviceSettings.subscription(new Date(), session.account.role === 'billing_admin'));
        }
        requireBillingAdmin(request);
        const input = await requestBody(request);
        requireBillingAdmin(request);
        const now = new Date();
        const result = transact(() => {
          const saved = serviceSettings.saveSubscription(input, now);
          audit('service', 'subscription', 'subscription.updated', {}, now.toISOString());
          return saved;
        });
        return sendJson(response, 200, result);
      }
      const subscriptionPayment = /^\/api\/subscription\/payments\/([^/]+)$/.exec(pathname);
      if (!authContext.tenant && subscriptionPayment && (method === 'PUT' || method === 'DELETE')) {
        requireBillingAdmin(request);
        const input = method === 'PUT' ? await requestBody(request) : {};
        requireBillingAdmin(request);
        const month = subscriptionPayment[1];
        const now = new Date();
        const result = transact(() => {
          const saved = method === 'PUT' ? serviceSettings.savePayment(month, input, now) : serviceSettings.removePayment(month);
          const event = method === 'PUT' ? 'subscription.payment_saved' : 'subscription.payment_removed';
          audit('service', month, event, {}, now.toISOString());
          return saved;
        });
        return sendJson(response, 200, result);
      }
      const clientRoute = /^\/api\/clients(?:\/([\w-]+))?$/.exec(pathname);
      if (clientRoute?.[1] && method === 'DELETE') {
        const session = requireServiceSession(request);
        const enterprise = enterpriseKey(url.searchParams.get('enterprise') ?? branchEnterprise ?? 'service');
        authContext.checkWrite?.(pathname, method, { enterprise });
        const result = transact(() => deleteClient(enterprise, clientRoute[1], new Date().toISOString(), orderActor(session)));
        wakeNotificationStreams();
        return sendJson(response, 200, result);
      }
      if (clientRoute && (clientRoute[1] ? method === 'PATCH' : method === 'POST')) {
        const input = await requestBody(request);
        const id = clientRoute[1];
        const clientEnterprise = enterpriseKey(input.enterprise ?? branchEnterprise ?? 'service');
        const phoneContact = !id && input.contactOnly === true && clientEnterprise === 'service';
        if (phoneContact && branchEnterprise === 'wash') throw new RequestError(404, 'Раздел недоступен в этом филиале.');
        if (clientEnterprise === 'wash') {
          authContext.checkWrite?.(pathname, method, { ...input, enterprise: clientEnterprise });
          const result = transact(() => saveWashClient(id, input, new Date().toISOString()));
          return sendJson(response, id || result.matchedExisting ? 200 : 201, result);
        }
        const session = requireServiceSession(request);
        const operation = !id && offlineOperation(input, 'client');
        const actorId = operation || input.offlineUserId !== undefined ? offlineAccount(session, input.offlineUserId) : null;
        const profile = transact(() => offline.replay(actorId, operation, () => {
          const organizationId = optionalText(input.organizationId, 'организация клиента', 100);
          if (organizationId) serviceOrganization(organizationId, 'customer');
          const orders = statements.orders.all('service').map(orderFromRow);
          const clients = clientsFor('service', orders);
          const saved = phoneContact ? serviceRecords.savePhoneContact(clients, input) : serviceRecords.saveClient(clients, id, input);
          if (!saved.matchedExisting) audit('service', saved.id, id ? 'client.updated' : 'client.created', {}, new Date().toISOString());
          return saved;
        }));
        return sendJson(response, id || profile.matchedExisting ? 200 : 201, profile);
      }
      const drafts = /^\/api\/order-drafts(?:\/([\w-]{1,100}))?$/.exec(pathname);
      if (drafts && (drafts[1] ? method === 'DELETE' : ['GET', 'POST'].includes(method))) {
        const session = requireServiceSession(request);
        const present = (records) => authContext.presentDrafts?.(records) ?? records;
        if (method === 'GET') {
          const actorId = offlineAccount(session, url.searchParams.get('offlineUserId') ?? undefined);
          return sendJson(response, 200, present(offline.listDrafts(actorId, url.searchParams.get('orderId'))));
        }
        const hasBody = Number(request.headers['content-length']) > 0 || request.headers['transfer-encoding'];
        const input = method === 'DELETE' && !hasBody ? {} : await requestBody(request);
        const actorId = offlineAccount(requireServiceSession(request), input.offlineUserId);
        if (method === 'DELETE') {
          const operation = offlineOperation(input, `discard-draft:${drafts[1].toLowerCase()}`);
          const result = transact(() => offline.replay(actorId, operation, () => {
            orderPhotos.remove(draftPhotoBucket(actorId, drafts[1]));
            return offline.discardDraft(actorId, drafts[1], new Date().toISOString());
          }));
          if (inspectionEnabled) wakeNotificationStreams();
          return sendJson(response, 200, result);
        }
        const draft = offline.draftInput(input);
        const operation = offlineOperation(input, `draft:${draft.id}`);
        const saved = transact(() => offline.replay(actorId, operation, () => {
          if (draft.orderId) getOrder('service', draft.orderId);
          return offline.saveDraft(actorId, present([draft])[0]);
        }));
        if (inspectionEnabled) wakeNotificationStreams();
        return sendJson(response, 200, present([saved])[0]);
      }
      const draftPhotos = /^\/api\/order-drafts\/([\w-]{1,100})\/photos(?:\/([\w-]{1,100}))?$/.exec(pathname);
      if (draftPhotos?.[2] && method === 'DELETE') {
        const actorId = offlineAccount(requireServiceSession(request));
        requirePhotoRemovalAccess(authContext);
        const [, draftId, photoId] = draftPhotos;
        const now = new Date().toISOString();
        transact(() => {
          const draft = offline.requireDraft(actorId, draftId);
          if (draft.orderId) requirePhotoRemovalOpen(getOrder('service', draft.orderId));
          orderPhotos.removeIntakePhoto(draftPhotoBucket(actorId, draft.id), photoId);
          offline.unlinkDraftPhoto(actorId, draft.id, photoId, now);
        });
        wakeNotificationStreams();
        return sendJson(response, 200, { photoId });
      }
      if (draftPhotos && (method === 'GET' || (!draftPhotos[2] && method === 'POST'))) {
        const actorId = offlineAccount(requireServiceSession(request));
        const draft = offline.requireDraft(actorId, draftPhotos[1]);
        const bucket = draftPhotoBucket(actorId, draft.id);
        if (method === 'GET') return sendPhoto(response, url, bucket, draftPhotos[2]);
        const input = await requestBody(request, ORDER_PHOTO_JSON_LIMIT);
        const session = requireServiceSession(request);
        offlineAccount(session, input.offlineUserId);
        const operation = offlineOperation(input, `draft-photo:${draft.id}`);
        const saved = transact(() => {
          offline.requireDraft(actorId, draft.id);
          return offline.replay(actorId, operation, () => savePhoto(bucket, input, new Date().toISOString(), session.account));
        });
        if (inspectionEnabled) wakeNotificationStreams();
        return sendJson(response, 201, saved);
      }
      if (pathname === '/api/organizations/lookup' && method === 'GET') {
        requireServiceSession(request);
        const found = await organizations.lookup(url.searchParams.get('inn'), authContext.limitExternalLookup);
        requireServiceSession(request);
        return sendJson(response, 200, found);
      }
      const party = /^\/api\/organizations(?:\/([\w-]+))?$/.exec(pathname);
      if (party?.[1] && method === 'DELETE') {
        const session = requireServiceSession(request);
        if (branchEnterprise === 'wash') throw new RequestError(404, 'Раздел недоступен в этом филиале.');
        authContext.checkWrite?.(pathname, method, { enterprise: 'service' });
        const result = transact(() => {
          const deleted = organizations.deleteParty(party[1]);
          audit('service', deleted.id, 'organization.deleted', { actor: orderActor(session) }, new Date().toISOString());
          return deleted;
        });
        wakeNotificationStreams();
        return sendJson(response, 200, result);
      }
      if (party && (party[1] ? method === 'PATCH' : method === 'POST')) {
        requireServiceSession(request);
        const input = await requestBody(request);
        requireServiceSession(request);
        const saved = transact(() => {
          const result = organizations.saveParty(input, party[1]);
          audit('service', result.id, party[1] ? 'organization.updated' : 'organization.created', {}, new Date().toISOString());
          return result;
        });
        return sendJson(response, party[1] ? 200 : 201, saved);
      }
      if (pathname === '/api/photo-orders' && method === 'GET') {
        requireServiceSession(request);
        const employeeId = authContext.photoEmployeeId?.();
        if (!employeeId) throw new RequestError(403, 'Доступ к назначенным фотозадачам ограничен.');
        const masterOnly = authContext.masterOnly;
        const bodyParts = statements.bodyParts.all();
        const partNames = masterOnly && new Map(bodyParts.map(({ id, name }) => [id, name]));
        const bays = masterOnly && serviceStaffBays();
        const candidates = serviceEmployeeActive(employeeId) ? statements.photoOrders.all() : [];
        const orders = candidates.map(orderFromRow)
          .filter((order) => assignedForPhotos(order, employeeId, masterOnly))
          .map((order) => {
            const { id, number, vehicle, plate, status, scheduledAt } = order;
            const summary = { id, number, vehicle, plate, status, scheduledAt };
            if (!masterOnly) return summary;
            const { vin, productionYear, createdAt, promisedAt, bayId, notes, inspection, diagnosis, detailDefects, items = [] } = order;
            const onDetailTeam = order.detailPerformers?.some((performer) => performer.employeeId === employeeId);
            const tasks = items.filter((line) => isMasterTask(line) &&
              (line.employeeId ? line.employeeId === employeeId : onDetailTeam || order.employeeId === employeeId))
              .map((line) => ({
                id: line.id, name: line.name, quantity: line.quantity,
                bodyPart: partNames.get(line.bodyPartId) ?? line.partName ?? '',
              }));
            return { ...summary, vin, year: productionYear, createdAt, promisedAt, bay: bays.get(bayId), notes, inspection, diagnosis, detailDefects, tasks };
          });
        return sendJson(response, 200, { orders, bodyParts });
      }
      const photos = /^\/api\/orders\/([\w-]+)\/photos(?:\/([\w-]+))?$/.exec(pathname);
      if (photos?.[2] && method === 'DELETE') {
        requireServiceSession(request);
        requirePhotoRemovalAccess(authContext);
        const input = await requestBody(request);
        const session = requireServiceSession(request);
        authContext.checkWrite?.(pathname, method, { enterprise: 'service' });
        const [, orderId, photoId] = photos;
        const now = new Date().toISOString();
        const order = transact(() => removeOrderIntakePhoto(orderId, photoId, input.expectedUpdatedAt, now, session));
        wakeNotificationStreams();
        return sendJson(response, 200, { photoId, order: authContext.presentOrder?.(order) ?? order });
      }
      if (photos && (method === 'GET' || (!photos[2] && method === 'POST'))) {
        requireServiceSession(request);
        const [, orderId, photoId] = photos;
        const order = getOrder('service', orderId);
        const checkPhotoAccess = (current) => {
          const employeeId = authContext.photoEmployeeId?.();
          if (employeeId !== undefined && (!employeeId || !serviceEmployeeActive(employeeId) || !assignedForPhotos(current, employeeId, authContext.masterOnly))) {
            throw new RequestError(404, 'Заказ не найден в этом предприятии.');
          }
        };
        checkPhotoAccess(order);
        if (method === 'GET') return sendPhoto(response, url, orderId, photoId);
        const input = await requestBody(request, ORDER_PHOTO_JSON_LIMIT);
        const session = requireServiceSession(request);
        const operation = offlineOperation(input, `photo:${orderId}`);
        const actorId = operation || input.offlineUserId !== undefined ? offlineAccount(session, input.offlineUserId) : null;
        const saved = transact(() => {
          const order = getOrder('service', orderId);
          checkPhotoAccess(order);
          return offline.replay(actorId, operation, () => {
            if (['delivered', 'cancelled'].includes(storedOrderStatus(order))) {
              throw new RequestError(409, 'Фотографии можно добавлять в открытый наряд.');
            }
            const now = new Date().toISOString();
            const photo = savePhoto(orderId, input, now, session.account);
            audit('service', orderId, 'order.photo_added', {
              photoId: photo.id, stage: photo.stage, actorId: photo.uploadedById, actorName: photo.uploadedByName,
            }, now);
            return photo;
          });
        });
        if (inspectionEnabled) wakeNotificationStreams();
        return sendJson(response, 201, saved);
      }
      if (pathname === '/api/staff-motivation' && ['GET', 'PATCH', 'POST'].includes(method) && authContext.branchMotivationAccess) {
        requireServiceSession(request);
        const read = () => branchMotivationState(authContext.branchMotivationAccess());
        if (method === 'GET') return sendJson(response, 200, read());

        const creating = method === 'POST';
        const input = await requestBody(request, creating ? 32 * 1024 : 2048);
        const { employeeId, expectedMotivationId, motivationId, schemeId, expectedSchemeRevision } = input;
        const readId = (value) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
        const nullableId = (value) => value === null || readId(value);
        const fields = ['employeeId', 'expectedMotivationId', ...(creating
          ? ['schemeId', 'expectedSchemeRevision', 'name', 'rules', 'compensation'] : ['motivationId'])];
        if (Object.keys(input).some((key) => !fields.includes(key)) || !readId(employeeId) || !nullableId(expectedMotivationId) ||
            (!creating && !nullableId(motivationId)) || (creating && (!nullableId(schemeId) ||
              (schemeId === null ? expectedSchemeRevision !== null : typeof expectedSchemeRevision !== 'string' || !/^[a-f\d]{64}$/.test(expectedSchemeRevision)) ||
              (Object.hasOwn(input, 'rules') && !Array.isArray(input.rules))))) {
          throw new RequestError(400, 'Проверьте сотрудника и программу мотивации.');
        }
        const actor = orderActor(requireServiceSession(request));
        const authorize = () => {
          const current = read();
          if (current.needsOwnCard) {
            throw new RequestError(403, 'Сначала привяжите свою карточку сотрудника в разделе «Команда».', 'STAFF_MOTIVATION_OWN_CARD_REQUIRED');
          }
          if (!current.canWrite || !current.employees.some(({ id }) => id === employeeId)) {
            throw new RequestError(403, 'У вас нет права менять мотивацию этого сотрудника.', 'STAFF_MOTIVATION_FORBIDDEN');
          }
          const selectedScheme = creating ? schemeId : motivationId;
          if (selectedScheme !== null && !current.schemes.some(({ id }) => id === selectedScheme)) {
            throw new RequestError(403, 'Эта схема мотивации недоступна.', 'STAFF_MOTIVATION_SCHEME_FORBIDDEN');
          }
        };
        const saved = creating ? saveMemberMotivationScheme(input, actor, authorize, 'branch')
          : saveMemberMotivation(employeeId, motivationId, expectedMotivationId, actor, authorize, 'branch');
        return sendJson(response, creating && (schemeId === null || saved.copied) ? 201 : 200,
          { ...read(), ...(saved.copied && { copied: true }) });
      }
      const staffGroup = /^\/api\/staff-groups(?:\/([\w-]+))?$/.exec(pathname);
      if (staffGroup && (staffGroup[1] ? method === 'PATCH' || method === 'DELETE' : method === 'POST')) {
        requireServiceSession(request);
        const deleting = method === 'DELETE';
        const input = deleting ? {} : await requestBody(request);
        const actor = orderActor(requireServiceSession(request));
        const requestedEnterprise = deleting ? url.searchParams.get('enterprise') : input.enterprise;
        const enterprise = enterpriseKey(requestedEnterprise ?? branchEnterprise ?? 'service');
        authContext.checkWrite?.(pathname, method, { ...input, enterprise });
        const { staff } = staffScopes[enterprise];
        const id = staffGroup[1];
        const record = transact(() => {
          const now = new Date().toISOString();
          const payrollPolicy = staffPayrollPolicy(enterprise, authContext.seniorPayrollAccess?.(), authContext.workspaceManagerIds?.());
          closeMotivationMonths(now, enterprise);
          if (deleting) {
            const deleted = staff.deleteGroup(id, payrollPolicy);
            if (deleted.kind === 'motivation' && statements.assignedMotivation.get(enterprise, id)) {
              throw new RequestError(409, 'Сначала смените или снимите эту мотивацию в карточках сотрудников.', 'STAFF_MOTIVATION_IN_USE');
            }
            const employeeField = `$.${deleted.kind}Id`;
            const { changes: detachedEmployees } = statements.clearEmployeeGroup.run(employeeField, enterprise, employeeField, id);
            audit(enterprise, id, 'staff.group_deleted', { kind: deleted.kind, detachedEmployees, actor }, now);
            return deleted;
          }
          const saved = staff.saveGroup(id, input, payrollPolicy);
          audit(enterprise, saved.id, id ? 'staff.group_updated' : 'staff.group_created', { kind: saved.kind, actor }, now);
          return saved;
        });
        if (deleting) wakeNotificationStreams();
        return sendJson(response, id ? 200 : 201, record);
      }
      if (pathname === '/api/employee-payouts/accruals' && method === 'POST') {
        requireServiceSession(request);
        const input = await requestBody(request);
        const actor = orderActor(requireServiceSession(request));
        const enterprise = enterpriseKey(input.enterprise ?? branchEnterprise ?? 'service');
        authContext.checkWrite?.(pathname, method, { ...input, enterprise });
        const { staff } = staffScopes[enterprise];
        const now = new Date().toISOString();
        const record = transact(() => {
          const row = typeof input.employeeId === 'string' && statements.selectCatalogItem.get(enterprise, 'employees', input.employeeId);
          const payrollPolicy = staffPayrollPolicy(enterprise, authContext.seniorPayrollAccess?.(), authContext.workspaceManagerIds?.());
          const { saved, changed } = staff.saveAccrual(input, row ? documentFromRow(row) : null, now, actor, payrollPolicy);
          if (changed) audit(enterprise, saved.id, 'staff.accrual_recorded', { employeeId: saved.employeeId, basis: saved.basis, actor }, now);
          return saved;
        });
        if (detailing) wakeNotificationStreams();
        return sendJson(response, 201, record);
      }
      if (pathname === '/api/employee-payouts/settle' && method === 'POST') {
        requireServiceSession(request);
        const input = await requestBody(request);
        const actor = orderActor(requireServiceSession(request));
        const enterprise = enterpriseKey(input.enterprise ?? branchEnterprise ?? 'service');
        authContext.checkWrite?.(pathname, method, { ...input, enterprise });
        const record = settleEmployeePayroll(enterprise, input, actor, authContext.seniorPayrollAccess, undefined, authContext.workspaceManagerIds);
        return sendJson(response, 201, record);
      }
      const employeePayout = /^\/api\/employee-payouts(?:\/([\w-]+))?$/.exec(pathname);
      if (employeePayout && method === (employeePayout[1] ? 'PATCH' : 'POST')) {
        requireServiceSession(request);
        const input = await requestBody(request);
        const actor = orderActor(requireServiceSession(request));
        const enterprise = enterpriseKey(input.enterprise ?? branchEnterprise ?? 'service');
        authContext.checkWrite?.(pathname, method, { ...input, enterprise });
        const { staff } = staffScopes[enterprise];
        const id = employeePayout[1];
        if (id && input.void !== true) throw new RequestError(400, 'Подтвердите отмену выплаты.');
        const now = new Date().toISOString();
        const record = transact(() => {
          const payrollPolicy = staffPayrollPolicy(enterprise, authContext.seniorPayrollAccess?.(), id ? undefined : authContext.workspaceManagerIds?.());
          const { saved, changed } = id ? staff.voidPayout(id, now, actor, payrollPolicy) : staff.savePayout(input, now, actor, payrollPolicy);
          if (changed) audit(enterprise, saved.id, id ? 'staff.payout_voided' : 'staff.payout_recorded', { employeeId: saved.employeeId, actor }, now);
          return saved;
        });
        if (detailing) wakeNotificationStreams();
        return sendJson(response, id ? 200 : 201, record);
      }
      const employeeShift = /^\/api\/employee-shifts(?:\/([\w-]+))?$/.exec(pathname);
      if (employeeShift && (employeeShift[1] ? method === 'PATCH' || method === 'DELETE' : method === 'POST')) {
        requireServiceSession(request);
        const id = employeeShift[1];
        const input = method === 'DELETE' ? {} : await requestBody(request);
        requireServiceSession(request);
        const shift = transact(() => {
          const currentEmployeeId = id && serviceRecords.findShift(id)?.employeeId;
          if (authContext.isWorkspaceManager?.(input.employeeId) || authContext.isWorkspaceManager?.(currentEmployeeId)) {
            throw new RequestError(403, 'График управляющего ведёт владелец компании в разделе «Команда».', 'STAFF_MANAGER_TEAM_ONLY');
          }
          authContext.verifyBranchPayrollEmployee?.(currentEmployeeId);
          if (input.employeeId !== currentEmployeeId) authContext.verifyBranchPayrollEmployee?.(input.employeeId);
          if (method === 'DELETE') return serviceRecords.deleteShift(id);
          if (!id && ['startDate', 'endDate', 'weekdays'].some(field => Object.hasOwn(input, field))) {
            if (enterpriseKey(input.enterprise ?? branchEnterprise ?? 'service') !== 'service') {
              throw new RequestError(404, 'Создание смен на период доступно только в автосервисе.');
            }
            return serviceRecords.saveShiftRange(input, serviceSettings.enterpriseProfile());
          }
          return serviceRecords.saveShift(id, input);
        });
        if (detailing) wakeNotificationStreams();
        return sendJson(response, id ? 200 : 201, shift);
      }
      if (pathname === '/api/inventory/supplier-returns' && method === 'POST') {
        requireServiceSession(request);
        const input = await requestBody(request, 4096);
        const session = requireServiceSession(request);
        if (input.enterprise !== undefined && input.enterprise !== 'service' && !(detailing && input.enterprise === 'detailing')) {
          throw new RequestError(404, 'Раздел недоступен в этом филиале.');
        }
        authContext.checkWrite?.(pathname, method, { enterprise: 'service' });
        const { receiptId, quantity, operationId, note } = input;
        const actor = orderActor(session);
        const now = new Date().toISOString();
        const updated = transact(() => {
          const record = inventory.returnToSupplier({ receiptId, quantity, operationId, note }, now);
          if (record.created) {
            if (record.refundKopecks > 0) recordSupplierReturnExpense(record, actor);
            audit('service', record.id, 'inventory.returned_to_supplier', { receiptId: record.receiptId, quantity: record.quantity, actor }, now);
          }
          return inventoryState();
        });
        wakeNotificationStreams();
        return sendJson(response, 201, updated);
      }
      if (pathname === '/api/inventory/counts' && method === 'POST') {
        requireServiceSession(request);
        const input = await requestBody(request);
        const session = requireServiceSession(request);
        if (input.enterprise !== undefined && input.enterprise !== 'service' && !(detailing && input.enterprise === 'detailing')) {
          throw new RequestError(404, 'Раздел недоступен в этом филиале.');
        }
        authContext.checkWrite?.(pathname, method, { enterprise: 'service' });
        const { warehouseId, operationId, note, lines } = input;
        const actor = orderActor(session);
        const now = new Date().toISOString();
        const result = transact(() => {
          const record = inventory.countStock({ warehouseId, operationId, note, lines }, now);
          if (record.created) audit('service', record.id, 'inventory.count_recorded', { warehouseId, changedCount: record.changedCount, actor }, now);
          return { state: inventoryState(), created: record.created };
        });
        if (result.created) wakeNotificationStreams();
        return sendJson(response, 201, result.state);
      }
      const stock = /^\/api\/inventory\/(warehouses|products|movements)(?:\/([\w-]+))?$/.exec(pathname);
      if (stock && (stock[2] ? ['PATCH', 'DELETE'].includes(method) && stock[1] !== 'movements' : method === 'POST')) {
        requireServiceSession(request);
        const deleting = method === 'DELETE';
        const input = deleting ? {} : await requestBody(request);
        const session = requireServiceSession(request);
        const stockEnterprise = enterpriseKey((deleting ? url.searchParams.get('enterprise') : input.enterprise) ?? branchEnterprise ?? 'service');
        if (stockEnterprise === 'wash' && branchEnterprise !== 'wash') {
          throw new RequestError(404, 'Раздел доступен в филиале автомойки.');
        }
        authContext.checkWrite?.(pathname, method, deleting ? { enterprise: stockEnterprise } : input);
        let expenseAdded = false;
        const updated = transact(() => {
          if (deleting) {
            if (stock[1] === 'warehouses') inventory.deleteWarehouse(stock[2]);
            if (stock[1] === 'products') inventory.deleteProduct(stock[2]);
            audit(stockEnterprise, stock[2], 'inventory.deleted', { section: stock[1], actor: orderActor(session) }, new Date().toISOString());
            return inventoryState();
          }
          if (stock[1] === 'warehouses') inventory.saveWarehouse(input, stock[2]);
          if (stock[1] === 'products') inventory.saveProduct(input, stock[2]);
          if (stock[1] === 'movements') {
            const supplierId = optionalText(input.supplierId, 'поставщик', 100);
            const fields = stockEnterprise === 'service' && input.type === 'receipt' && supplierId
              ? { ...input, supplierId, supplier: serviceOrganization(supplierId, 'supplier').name } : input;
            const receipt = inventory.move(fields, new Date().toISOString(), { allowSalePrice: stockEnterprise === 'wash' });
            if (stockEnterprise === 'service' && receipt?.costKopecks > 0) {
              recordReceiptExpense(receipt, orderActor(session));
              expenseAdded = true;
            }
          }
          return inventoryState();
        });
        if (deleting || expenseAdded) wakeNotificationStreams();
        return sendJson(response, stock[2] ? 200 : 201, updated);
      }
      const stockIssue = /^\/api\/orders\/([\w-]+)\/stock-issue$/.exec(pathname);
      if (stockIssue && method === 'PATCH') {
        requireServiceSession(request);
        const input = await requestBody(request);
        const session = requireServiceSession(request);
        authContext.checkWrite?.(pathname, method, { ...input, enterprise: 'service' });
        const itemId = requireText(input.itemId, 'позицию наряда', 100);
        const version = Object.hasOwn(input, 'expectedUpdatedAt')
          ? requireText(input.expectedUpdatedAt, 'версию наряда', 100) : null;
        const result = transact(() => {
          const prior = getOrder('service', stockIssue[1]);
          terminalCheckout?.guard(prior.id);
          sbpCheckout?.guard(prior.id);
          if (version && version !== prior.updatedAt) {
            if (statements.stockIssueRetry.get(prior.id, prior.updatedAt, itemId, version)) return prior;
            requireOrderVersion(prior, version);
          }
          const line = prior.items.find((item) => item.id === itemId);
          if (!line?.stockProductId) throw new RequestError(404, 'Складская позиция в наряде не найдена.');
          const before = inventory.issuedOrderStock(prior, itemId)[0]?.quantity ?? 0;
          if (line.approval === 'approved' && before >= line.quantity) return prior;
          const now = nextOrderTime(new Date().toISOString(), prior);
          const order = { ...prior, updatedAt: now };
          inventory.syncOrder(prior, order, now, { issueLineId: itemId });
          if (terminalCheckout?.hasPayment(prior.id) && JSON.stringify(finalReceiptItems(prior)) !== JSON.stringify(finalReceiptItems(order))) {
            terminalCheckout.guard(prior.id, null, { preserveReceipt: true });
          }
          applyOrderMotivation(order, prior, now);
          const savedLine = order.items.find((item) => item.id === itemId);
          order.estimateHistory = withEstimateSnapshot(order, now);
          audit('service', order.id, 'stock.issued', {
            itemId, itemName: line.name, quantity: Number((savedLine.stockIssuedQuantity - before).toFixed(2)),
            previousUpdatedAt: prior.updatedAt, actor: orderActor(session),
          }, now);
          return storeOrder(order, false);
        });
        if (detailing) wakeNotificationStreams();
        return sendJson(response, 200, authContext.presentOrder?.(result) ?? result);
      }
      const actions = /^\/api\/orders\/([\w-]+)\/(history|documents|approval-link|current)$/.exec(pathname);
      if (actions && ['GET', 'POST'].includes(method)) {
        const session = requireServiceSession(request);
        const [, id, section] = actions;
        const saved = getOrder('service', id);
        const documentProfile = ({ issuerCompanyId }) => {
          const primary = serviceSettings.enterpriseProfile();
          if (issuerCompanyId === undefined || issuerCompanyId === primaryServiceCompanyId) return primary;
          const issuer = issuerCompanyId && serviceSettings.company(issuerCompanyId);
          return withServiceDocumentFooters(issuer, primary.documentFooterTexts);
        };
        const invoiceOrganization = ({ organizationId, clientOrganization }) => {
          if (!organizationId) return organizationId === null ? null : clientOrganization ?? null;
          const current = organizations.getParty(organizationId);
          if (current?.kinds.includes('customer')) return current;
          return !clientOrganization?.id || clientOrganization.id === organizationId ? clientOrganization ?? null : null;
        };
        if (method === 'GET' && section === 'current') return sendJson(response, 200, authContext.presentOrder?.(saved) ?? saved);
        if (method === 'GET' && section === 'history') {
          const history = orderActions.history(id, authContext.canViewFinancials !== false);
          return sendJson(response, 200, authContext.presentOrderHistory?.(history) ?? history);
        }
        if (method === 'GET' && section === 'documents') {
          const items = orderActions.documents(id);
          if (url.searchParams.get('preview') !== '1') return sendJson(response, 200, items);
          const preview = orderActions.previewDocument(saved, documentProfile(saved), catalogFor('service').bodyParts, invoiceOrganization(saved));
          return sendJson(response, 200, { items, preview });
        }
        if (method !== 'POST' || !['documents', 'approval-link'].includes(section)) throw new RequestError(405, 'Действие недоступно.');
        const input = await requestBody(request);
        requireServiceSession(request);
        const now = new Date().toISOString();
        const actor = orderActor(session);
        const result = transact(() => {
          const order = getOrder('service', id);
          if (section === 'approval-link') {
            const link = orderActions.issueLink(order, now);
            audit('service', id, 'order.approval_link_created', { actor }, now);
            return link;
          }
          const document = orderActions.issueDocument(order, input.type, now, actor, documentProfile(order),
            catalogFor('service').bodyParts, { ...input, invoiceOrganization: input.type === 'invoice' ? invoiceOrganization(order) : undefined });
          audit('service', id, 'order.document_issued', { actor, documentType: document.type, documentId: document.id }, now);
          return document;
        });
        return sendJson(response, 201, result);
      }
      const notices = /^\/api\/assignment-notices(?:\/([\w-]+))?$/.exec(pathname);
      if (notices && (notices[1] ? method === 'PATCH' : method === 'GET')) {
        const session = requireServiceSession(request);
        const viewer = assignmentViewer(sessionAssignmentOptions(authContext, session));
        if (notices[1] && viewer.entries().some(({ id, readAt }) => id === notices[1] && !readAt)) {
          viewer.read([notices[1]], new Date().toISOString());
          wakeNotificationStreams();
        }
        return sendJson(response, 200, viewer.entries());
      }
      const inbox = pathname.startsWith('/api/') && workspaceNoticeRoute.exec(pathname.slice(4));
      if (inbox && (method === 'PATCH' || (method === 'GET' && !inbox[1]))) {
        const session = requireServiceSession(request);
        const options = sessionAssignmentOptions(authContext, session);
        const viewer = assignmentViewer(options);
        const extras = authContext.notificationExtras?.(session);
        const feed = () => notificationFeed({ ...extras, ...options }, viewer);
        const current = feed();
        if (method === 'GET') return sendJson(response, 200, current);
        const selected = inbox[1] ? current.notices.filter(({ id }) => id === inbox[1]) : current.notices;
        if (inbox[1] && !selected.length) throw new RequestError(404, 'Уведомление не найдено.');
        const unread = selected.filter(({ readAt }) => !readAt);
        const now = new Date().toISOString();
        viewer.read(unread.filter(({ kind }) => kind === 'assignment').map(({ id }) => id.slice('assignment-'.length)), now);
        const approvalIds = unread.filter(({ kind }) => kind === 'approval').map(({ id }) => id);
        if (approvalIds.length) transact(() => orderActions.readApprovalNotices(options.accountId, approvalIds, now));
        extras?.pluginNotices?.markRead(unread.filter(({ kind }) => kind === 'website_leads').map(({ id }) => id), now);
        extras?.announcements?.markRead(unread.filter(({ kind }) => !['assignment', 'approval', 'website_leads'].includes(kind)).map(({ id }) => id), now);
        if (unread.length) wakeNotificationStreams();
        return sendJson(response, 200, feed());
      }
      const editAccess = /^\/api\/orders\/([\w-]+)\/edit-access$/.exec(pathname);
      if (method === 'POST' && editAccess) {
        const { active, version } = await confirmServiceOrderAction(request, authContext, { allowLegacyWithoutVersion: true });
        const grant = transact(() => {
          const order = getOrder('service', editAccess[1]);
          if (version) requireOrderVersion(order, version);
          if (storedOrderStatus(order) !== 'delivered') throw new RequestError(409, 'Заказ-наряд ещё открыт.');
          return { ...createOrderEditGrant(orderEditSession(active), order, orderEditScope), updatedAt: order.updatedAt };
        });
        return sendJson(response, 200, grant);
      }
      const order = /^\/api\/orders\/([\w-]+)$/.exec(pathname);
      const payment = /^\/api\/orders\/([\w-]+)\/payments$/.exec(pathname);
      const refund = /^\/api\/orders\/([\w-]+)\/refunds$/.exec(pathname);
      const washCorrections = method === 'GET' && /^\/api\/orders\/([\w-]+)\/corrections$/.exec(pathname);
      const washServices = method === 'PATCH' && /^\/api\/orders\/([\w-]+)\/services$/.exec(pathname);
      if (washCorrections || washServices) {
        if (branchEnterprise === 'service' || (url.searchParams.get('enterprise') ?? 'wash') !== 'wash') {
          throw new RequestError(404, 'Раздел доступен только на автомойке.');
        }
        const authorize = () => {
          const session = requireServiceSession(request);
          if (session.canEditClosedOrders === false) {
            throw new RequestError(403, 'Это действие доступно владельцу или управляющему.');
          }
          return session;
        };
        authorize();
        if (washCorrections) {
          const history = transact(() => {
            const current = getOrder('wash', washCorrections[1]);
            const payments = new Map((current.payments ?? []).map(({ id, amount }) => [id, amount]));
            return statements.washCorrections.all(current.id).map(({ details, ...row }) => {
              const entry = JSON.parse(details);
              if (row.event === 'payment.method_changed' && !Object.hasOwn(entry, 'amount') && payments.has(entry.paymentId)) {
                entry.amount = payments.get(entry.paymentId);
              }
              return { ...row, details: entry };
            });
          }, { readOnly: true });
          return sendJson(response, 200, history);
        }
        const input = await requestBody(request, 32 * 1024);
        if (input.enterprise !== 'wash') throw new RequestError(404, 'Раздел доступен только на автомойке.');
        if (Object.keys(input).some((field) => !['enterprise', 'expectedUpdatedAt', 'items'].includes(field))) {
          throw new RequestError(400, 'В выданном заказе можно изменить только состав и количество услуг.');
        }
        authContext.checkWrite?.(pathname, method, input);
        const session = authorize();
        const now = new Date().toISOString();
        const version = requireText(input.expectedUpdatedAt, 'версию заказа', 100);
        const result = transact(() => {
          const current = getOrder('wash', washServices[1]);
          terminalCheckout?.guard(current.id, null, { preserveReceipt: true });
          sbpCheckout?.guard(current.id);
          requireOrderVersion(current, version);
          const { order: updated, changes } = correctDeliveredWashServices(current, input.items, catalogFor('wash'), nextOrderTime(now, current));
          if (!changes.length) return updated;
          audit('wash', current.id, 'order.services_corrected', {
            actor: orderActor(session), previousTotal: current.total, total: updated.total, changes,
          }, updated.updatedAt);
          // The storefront correction preserves historic work, stock and compensation entries.
          return storeOrder(updated, false);
        });
        if (result.updatedAt !== version && washLive) wakeNotificationStreams();
        return sendJson(response, 200, authContext.presentOrder?.(result) ?? result);
      }
      const paymentMethod = method === 'PATCH' && /^\/api\/orders\/([\w-]+)\/payments\/([\w-]+)$/.exec(pathname);
      if (paymentMethod) {
        if (branchEnterprise === 'service' || (url.searchParams.get('enterprise') ?? 'wash') !== 'wash') {
          throw new RequestError(404, 'Раздел доступен только на автомойке.');
        }
        requireServiceSession(request);
        const input = await requestBody(request, 4096);
        if (input.enterprise !== 'wash') throw new RequestError(404, 'Раздел доступен только на автомойке.');
        authContext.checkWrite?.(pathname, method, input);
        const session = requireServiceSession(request);
        if (session.canEditClosedOrders === false) {
          throw new RequestError(403, 'Это действие доступно владельцу или управляющему.');
        }
        const version = requireText(input.expectedUpdatedAt, 'версию заказа', 100);
        const [, orderId, paymentId] = paymentMethod;
        const now = new Date().toISOString();
        const demoPayments = authContext.demoPayments ? getDemoPayments() : undefined;
        let changed = false;
        const result = transact(() => {
          const current = getOrder('wash', orderId);
          terminalCheckout?.guard(orderId, paymentId);
          sbpCheckout?.guard(orderId, paymentId);
          requireOrderVersion(current, version);
          rejectManualDemoPaymentChange(demoPayments, current, paymentId);
          rejectPendingDemoPayment(demoPayments, orderId);
          const updated = changeWashPaymentMethod(current, paymentId, input.method, nextOrderTime(now, current));
          if (updated === current) return current;
          rejectManualCardPayment(input.method);
          if (input.method === 'sbp') requireManualSbp(authContext.branchPlugins);
          const previous = current.payments.find(({ id }) => id === paymentId);
          audit('wash', orderId, 'payment.method_changed', {
            paymentId, previousMethod: previous.method, method: input.method, amount: previous.amount, actor: orderActor(session),
          }, updated.updatedAt);
          changed = true;
          return storeOrder(updated, false);
        });
        if (changed && washLive) wakeNotificationStreams();
        return sendJson(response, 200, authContext.presentOrder?.(result) ?? result);
      }
      const deleteOrder = method === 'DELETE' && order;
      const voidReceipt = method === 'POST' && /^\/api\/orders\/([\w-]+)\/payments\/([\w-]+)\/void$/.exec(pathname);
      if (deleteOrder || voidReceipt) {
        if (branchEnterprise === 'wash' || (url.searchParams.get('enterprise') ?? 'service') !== 'service') {
          throw new RequestError(404, 'Раздел доступен только в автосервисе.');
        }
        const { active, version } = await confirmServiceOrderAction(request, authContext);
        const now = new Date().toISOString();
        const demoPayments = voidReceipt && authContext.demoPayments ? getDemoPayments() : undefined;
        const result = transact(() => deleteOrder ? deleteServiceOrder(order[1], version, now, active)
          : voidServicePayment(voidReceipt[1], voidReceipt[2], version, now, active, demoPayments));
        if (result instanceof RequestError) return sendRequestError(response, result);
        wakeNotificationStreams();
        return sendJson(response, 200, voidReceipt ? authContext.presentOrder?.(result) ?? result : result);
      }
      if (pathname === '/api/catalog/wash-checkout-qr' && ['GET', 'HEAD'].includes(method)) {
        if (enterpriseKey(url.searchParams.get('enterprise') ?? branchEnterprise) !== 'wash') {
          throw new RequestError(404, 'Раздел доступен только на автомойке.');
        }
        requireServiceSession(request);
        requireSbpEnabled(authContext.branchPlugins);
        const image = washCheckout.image();
        if (!image) throw new RequestError(404, 'QR-код оплаты не настроен.');
        response.writeHead(200, {
          'Content-Type': 'image/png', 'Content-Length': image.length, 'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        return response.end(method === 'HEAD' ? undefined : image);
      }
      if (pathname === '/api/catalog/wash-checkout-settings' && method === 'PATCH') {
        const input = await requestBody(request, washCheckoutBodyLimit);
        if (enterpriseKey(input.enterprise) !== 'wash') throw new RequestError(404, 'Раздел доступен только на автомойке.');
        authContext.checkWrite?.(pathname, method, input);
        const scope = authContext.branchPlugins;
        const changesQr = input.payment?.qrImage != null || input.payment?.removeQr === true;
        if (changesQr) requireSbpEnabled(scope);
        const image = input.payment?.qrImage == null ? null : await readWashCheckoutQr(input.payment.qrImage);
        authContext.checkWrite?.(pathname, method, input);
        const now = new Date().toISOString();
        const saved = transact(() => {
          if (changesQr) requireSbpEnabled(scope);
          const settings = washCheckout.apply(input, image, now);
          audit('wash', 'wash-checkout', 'catalog.wash_checkout_updated', {
            version: settings.version,
            ...(Object.hasOwn(input, 'washAutoPayrollPayout') && { washAutoPayrollPayout: settings.washAutoPayrollPayout }),
          }, now);
          return settings;
        });
        if (changesQr) wakeNotificationStreams();
        return sendJson(response, 200, { washCheckoutSettings: viewWashCheckout(saved, request, scope) });
      }
      if (method === 'PATCH' && pathname === '/api/catalog/wash-hours') {
        const input = await requestBody(request);
        if (enterpriseKey(input.enterprise) !== 'wash') throw new RequestError(404, 'Раздел доступен только на автомойке.');
        authContext.checkWrite?.(pathname, method, input);
        const saved = transact(() => {
          const hours = washHours.apply(input);
          audit('wash', 'wash-hours', 'catalog.wash_hours_updated', hours, new Date().toISOString());
          return hours;
        });
        if (washLive) wakeNotificationStreams();
        return sendJson(response, 200, { washHours: saved });
      }
      if (method === 'PATCH' && pathname === '/api/catalog/wash-setup') {
        const input = await requestBody(request);
        const enterprise = enterpriseKey(input.enterprise);
        if (enterprise !== 'wash') throw new RequestError(404, 'Справочник доступен на автомойке.');
        if (input.action === 'class-delete' || input.action === 'subclass-delete') requireServiceSession(request);
        authContext.checkWrite?.(pathname, method, input);
        const now = new Date().toISOString();
        const result = transact(() => {
          const saved = washSetup.apply(input);
          const orderCount = input.action === 'class-edit' ? 0 : syncWashOrderDurations(saved.services, now);
          audit(enterprise, 'wash-setup', 'catalog.wash_setup_updated', { action: input.action, version: saved.washSetup.version, orderCount }, now);
          return saved;
        });
        if (washLive) wakeNotificationStreams();
        return sendJson(response, 200, result);
      }
      const catalog = /^\/api\/catalog\/(bays|employees|services|body-parts|vehicle-categories)(?:\/([\w-]+))?$/.exec(pathname);
      const reorder = pathname === '/api/catalog/reorder';
      if (method === 'POST' && (reorder || pathname === '/api/catalog/duplicate')) {
        const input = await requestBody(request);
        if ((input.enterprise ?? url.searchParams.get('enterprise') ?? 'service') !== 'service') {
          throw new RequestError(404, 'Справочник доступен в автосервисе.');
        }
        authContext.checkWrite?.(pathname, method, { enterprise: 'service' });
        requireServiceSession(request);
        const now = new Date().toISOString();
        const result = transact(() => reorder ? reorderCatalog(input, now) : duplicateCatalog(input, now));
        return sendJson(response, 200, result);
      }
      if (method === 'DELETE' && catalog?.[2] && ['body-parts', 'services'].includes(catalog[1])) {
        if ((url.searchParams.get('enterprise') ?? 'service') !== 'service') {
          throw new RequestError(404, 'Справочник доступен в автосервисе.');
        }
        authContext.checkWrite?.(pathname, method, { enterprise: 'service' });
        requireServiceSession(request);
        const now = new Date().toISOString();
        const [, type, id] = catalog;
        const destination = url.searchParams.get('destination') ?? undefined;
        const result = transact(() => type === 'body-parts' ? deleteCatalogFolder(id, destination, now) : deleteCatalogPosition(id, now));
        return sendJson(response, 200, result);
      }
      const createOrder = method === 'POST' && pathname === '/api/orders';
      const editOrder = method === 'PATCH' && order;
      const addPayment = method === 'POST' && payment;
      const addRefund = method === 'POST' && refund;
      const createExpense = method === 'POST' && pathname === '/api/expenses';
      const editCatalog = catalog && ((method === 'POST' && !catalog[2]) || (method === 'PATCH' && catalog[2]));
      if (!createOrder && !editOrder && !addPayment && !addRefund && !createExpense && !editCatalog) {
        throw new RequestError(404, 'Запрос не найден.');
      }

      const orderWrite = Boolean(createOrder || editOrder);
      const input = await requestBody(request, orderWrite && branchEnterprise !== 'service' ? washVehiclePhotoOrderBodyLimit : undefined);
      if (detailing && input.enterprise === 'detailing') input.enterprise = 'service';
      const enterprise = enterpriseKey(input.enterprise);
      const inspectionHandoff = input.inspectionHandoff === true;
      if ((Object.hasOwn(input, 'inspectionHandoff') && typeof input.inspectionHandoff !== 'boolean') ||
          (inspectionHandoff && (!createOrder || !inspectionEnabled || enterprise !== 'service' ||
            input.status !== 'queued' || input.partialDetailingIntake !== true || input.completeDetailingIntake === true))) {
        const message = branchType === 'service' ? 'Передать на устройство можно только новый наряд в очереди на приёмку.'
          : 'Передать на устройство можно только новую неполную приёмку детейлинга.';
        throw new RequestError(400, message, 'DETAILING_INSPECTION_HANDOFF_INVALID', { field: 'status' });
      }
      const hasVehiclePhoto = Object.hasOwn(input, 'washVehiclePhoto');
      if (hasVehiclePhoto && (!orderWrite || enterprise !== 'wash' || input.washRetailSale === true)) {
        throw new RequestError(400, 'Фото автомобиля доступно только в заказе автомойки.', 'WASH_VEHICLE_PHOTO_UNSUPPORTED');
      }
      const sourceDraftId = input.sourceDraftId ?? null;
      const hasOfflineId = Object.hasOwn(input, 'offlineOperationId');
      if ((sourceDraftId !== null || hasOfflineId) && (!createOrder || enterprise !== 'service')) {
        throw new RequestError(400, 'Эта операция недоступна для синхронизации.', 'OFFLINE_OPERATION_UNSUPPORTED');
      }
      if (hasOfflineId && (input.payment != null || (sourceDraftId === null && input.quickBooking !== true && input.status !== 'scheduled'))) {
        throw new RequestError(400, 'Отложенное создание доступно для записей автосервиса.', 'OFFLINE_OPERATION_UNSUPPORTED');
      }
      const operation = hasOfflineId ? offlineOperation(input, 'booking') : null;
      authContext.checkWrite?.(pathname, method, input);
      const canManageWashSales = enterprise !== 'wash' || authContext.canViewFinancials !== false;
      const retailOrder = enterprise === 'wash' && editOrder &&
        (!canManageWashSales || (authContext.demoPayments && input.status === 'cancelled')) &&
        getOrder(enterprise, order[1]).washRetailSale;
      if (!canManageWashSales && (input.washRetailSale === true || retailOrder)) {
        throw new RequestError(403, 'Продажа со склада доступна владельцу или управляющему.');
      }
      const closesOrder = editOrder && input.status === 'delivered';
      let session = enterprise === 'service' || hasVehiclePhoto || (closesOrder && enterprise === 'wash' && authContext.tenant)
        ? requireServiceSession(request) : undefined;
      let vehiclePhoto = null;
      if (hasVehiclePhoto) {
        vehiclePhoto = await readWashVehiclePhoto(input.washVehiclePhoto);
        delete input.washVehiclePhoto;
        session = requireServiceSession(request);
      }
      const actorId = operation || sourceDraftId !== null || input.offlineUserId !== undefined
        ? offlineAccount(session, input.offlineUserId) : null;
      if (addRefund && enterprise !== 'service') throw new RequestError(404, 'Запрос не найден.');
      if (enterprise === 'service' && authContext.canViewFinancials === false && (addPayment || addRefund || input.payment)) {
        throw new RequestError(403, 'Для записи платежа или возврата нужен финансовый доступ.');
      }
      const now = new Date().toISOString();
      const cancelsRetailOrder = retailOrder && input.status === 'cancelled';
      const checksDemoPayment = Boolean((editOrder && input.payment) || closesOrder || cancelsRetailOrder);
      const demoPayments = authContext.demoPayments && (addPayment || addRefund || checksDemoPayment)
        ? getDemoPayments() : undefined;
      const authorizeSbpPayment = () => requireManualSbp(authContext.branchPlugins);
      const canEditDetailShares = mayViewPayroll();
      const result = transact(() => {
        const payrollPolicy = ((enterprise === 'service' && orderWrite) || (editCatalog && catalog[1] === 'employees'))
          ? staffPayrollPolicy(enterprise, authContext.seniorPayrollAccess?.(), authContext.workspaceManagerIds?.()) : undefined;
        if (createOrder) {
          if (inspectionHandoff && !inspectionAuth.account().phone) {
            throw new RequestError(409, 'Сначала настройте телефон для осмотра.', 'DETAILING_INSPECTION_ACCOUNT_REQUIRED');
          }
          const created = offline.replay(actorId, operation, () => {
            if (sourceDraftId === null) return changeOrder(enterprise, undefined, input, now, session, {
              vehiclePhoto, authorizeSbpPayment, canEditDetailShares, inspectionHandoff, payrollPolicy,
            });
            const draft = offline.requireDraft(actorId, sourceDraftId);
            if (draft.orderId !== null) throw new RequestError(409, 'Этот черновик относится к существующему наряду.');
            const saved = changeOrder(enterprise, undefined, input, now, session, {
              sourcePhotoBucket: draftPhotoBucket(actorId, draft.id), authorizeSbpPayment, canEditDetailShares, inspectionHandoff, payrollPolicy,
            });
            offline.discardDraft(actorId, draft.id, now);
            return saved;
          });
          if (operation && statements.findDeletedOrder.get(created.id)) {
            throw new RequestError(409, 'Этот заказ-наряд уже удалён.', 'ORDER_DELETED');
          }
          return created;
        }
        if (editOrder) {
          if (checksDemoPayment) {
            rejectPendingDemoPayment(demoPayments, order[1]);
            rejectManualPrepaymentSettlement(demoPayments, enterprise, order[1], closesOrder && !input.payment);
          }
          const saved = changeOrder(enterprise, order[1], input, now, session, {
            vehiclePhoto, authorizeSbpPayment, canEditDetailShares, payrollPolicy,
          });
          if (session?.editScope && saved.status === 'delivered' && input.editToken) {
            consumeOrderEditGrant(orderEditSession(session), saved.id, input.editToken, orderEditScope);
          }
          return saved;
        }
        if (addPayment) {
          rejectPendingDemoPayment(demoPayments, payment[1]);
          rejectManualPrepaymentSettlement(demoPayments, enterprise, payment[1], false);
          const paymentSession = enterprise === 'wash' && authContext.tenant ? requireServiceSession(request) : session;
          return applyPayment(enterprise, payment[1], input, now, paymentSession, { authorizeSbpPayment });
        }
        if (addRefund) return applyRefund('service', refund[1], input, now, session, demoPayments);
        if (createExpense) return addExpense(enterprise, input, now);
        return saveCatalog(enterprise, catalog[1], catalog[2], input, now, payrollPolicy);
      });
      if (editOrder && enterprise === 'service' && !session?.editScope && result.status === 'delivered') {
        consumeOrderEditGrant(session, result.id, input.editToken, orderEditScope);
      }
      if (detailing || (enterprise === 'service' && (createOrder || editOrder)) || (washLive && enterprise === 'wash')) wakeNotificationStreams();
      const view = (createOrder || editOrder || addPayment || addRefund)
        ? authContext.presentOrder?.(result) ?? result
        : editCatalog && catalog[1] === 'employees' ? authContext.presentEmployee?.(result) ?? result : result;
      return sendJson(response, method === 'POST' ? 201 : 200, view);
    } catch (error) {
      if (error instanceof RequestError) return sendRequestError(response, error);
      return sendInternalError(response, error, 'CRM workspace request failed');
    }
  }

  function publicApproval(action, input, { canRespond = true } = {}) {
    if (branchEnterprise === 'wash') throw new RequestError(404, 'Запрос не найден.');
    if (action === 'respond' && !canRespond) throw new RequestError(409, 'Автосервис временно не может принимать согласования.');
    const now = new Date().toISOString();
    const execute = () => orderActions.approval(input, action, now, (id) => getOrder('service', id),
      (id, items) => changeOrder('service', id, { items }, now, { account: { name: 'Клиент по ссылке' } }, { decisionSource: 'client' }), orderPhotos);
    if (action !== 'respond') return execute();
    const result = transact(execute);
    wakeNotificationStreams();
    return result;
  }

  function orderEditSession(session) {
    return session?.editScope ? { ...session, edits: orderEditStorage } : session;
  }

  return {
    branchPluginProviderStates,
    terminalDevice: terminalCheckout?.sync,
    reconcileSbp: sbpCheckout?.tick,
    db, handle, publicApproval, close: () => {
      maxConnection?.close();
      db.close();
    },
    stopMaxMessenger: () => maxConnection?.close(),
    refreshMaxOwnership: () => maxConnection?.refreshOwnership(),
    exolveLiveProfile: exolve.profile,
    washBoxes, saveWashBoxes, servicePosts, saveServicePosts, readWorkplaces, saveWorkplaces, ...washLive, ...staffAuth?.api,
    ...(detailing && { detailingStaffSnapshot, detailingStaffFinance, detailingStaffSchedule, sendDetailingStaffOrderPhoto }),
    ...(inspectionRevision && { inspectionRevision }),
    ...(inspectionAuth && { inspectionDevice: {
      account: inspectionAuth.account, saveAccount: inspectionAuth.saveAccount,
      ...(inspectionAuth.readPassword && { readPassword: inspectionAuth.readPassword }),
      login: inspectionAuth.login, logout: inspectionAuth.logout, requireSession: inspectionAuth.requireSession,
      handoff: handoffInspectionOrder, readHandoff: readInspectionHandoff, read: readInspection, save: saveInspection, complete: completeInspection,
      sendPhoto(response, token, orderId, assignmentId, photoId, preview) {
        return sendPhotoContent(response, readInspectionPhoto(token, orderId, assignmentId, photoId, preview));
      },
      addPhoto: addInspectionPhoto, deletePhoto: deleteInspectionPhoto,
    } }),
    ...(washLive && { sendWashStaffOrderPhoto }),
    ...(branchType === 'service' && { serviceStaffSnapshot, serviceStaffOrder, sendServiceStaffPhoto, addServiceStaffPhoto }),
    hasEmployee: activeBranchEmployee,
    issueOrderEditGrant: (session, order) => createOrderEditGrant(orderEditSession(session), order, orderEditScope),
    notificationFeed: (options) => notificationFeed(options, assignmentViewer(options)),
    dashboard: getDashboard,
    dashboardCall,
    dashboardConversation(id, demoScope) {
      if (demoScope && isDetailingDemoConversation(id)) {
        return detailingDemoMessenger?.inbox(demoScope, { readOnly: true })?.conversations.find(entry => entry.id === id);
      }
      return getServiceMessenger().getContactConversation(id, { readOnly: true });
    },
    memberMotivation, saveMemberMotivation, saveMemberMotivationScheme,
    teamSchedule, postTeamSchedule,
    teamPayrollBalances,
    settleMotivationMonths(now) {
      const enterprise = enterpriseKey(branchEnterprise);
      if (staffScopes[enterprise].months.needsClose(now)) {
        transact(() => closeMotivationMonths(now, enterprise));
      }
    },
    settleTeamPayroll(input, actor, authorizeLink) {
      return settleEmployeePayroll(enterpriseKey(branchEnterprise), input, actor, undefined, (employeeId) => {
        authorizeLink();
        if (!activeBranchEmployee(employeeId)) throw new RequestError(404, 'Действующая карточка сотрудника в филиале не найдена.');
      });
    },
    branchPayrollCards: ({ includeDismissed = false } = {}) => catalogFor(branchEnterprise ?? 'service').employees
      .filter(({ dismissed }) => includeDismissed || !dismissed)
      .map(({ id, name, position, phone, motivationId }) => ({ id, name, position, phone, motivationId })),
    employeeChoices: () => catalogFor(branchEnterprise ?? 'service').employees.filter(({ dismissed }) => !dismissed)
      .map(({ id, name, position }) => ({ id, name, position })),
  };
}
