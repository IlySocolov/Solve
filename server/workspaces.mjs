import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { createWorkspace } from './crm-workspace.mjs';
import { optionalText, RequestError, requireText } from './orders.mjs';
import { scheduledMotivationMonthsDue } from './service-motivation-months.mjs';

const identifier = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const targetName = (date) => date.toISOString().replace(/[:.]/g, '-');
const branchRequisiteFields = [
  ['legalName', 'Юридическое наименование', 250],
  ['inn', 'ИНН', 12, [10, 12]],
  ['kpp', 'КПП', 9, [9]],
  ['ogrn', 'ОГРН / ОГРНИП', 15, [13, 15]],
  ['legalAddress', 'Юридический адрес', 350],
  ['bankName', 'Банк', 160],
  ['bankBik', 'БИК', 9, [9]],
  ['bankAccount', 'Расчётный счёт', 20, [20]],
  ['bankCorrespondentAccount', 'Корреспондентский счёт', 20, [20]],
];

function normalizeBranchRequisites(input, previous) {
  if (input === null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new RequestError(400, 'Проверьте реквизиты филиала.');
  }
  const values = { ...previous, ...input };
  const requisites = Object.fromEntries(branchRequisiteFields.map(([key, label, maxLength, lengths]) => {
    const value = optionalText(values[key], label, maxLength);
    if (value && lengths && (!/^\d+$/.test(value) || !lengths.includes(value.length))) {
      throw new RequestError(400, `Поле «${label}» должно содержать ${lengths.join(' или ')} цифр.`);
    }
    return [key, value];
  }));
  return Object.values(requisites).some(Boolean) ? requisites : null;
}

export function branchEnterprise(value = 'service') {
  if (!['service', 'wash', 'detailing'].includes(value)) throw new RequestError(400, 'Выберите тип филиала.');
  return value;
}

export function canUseBranch(branch, { role, branchIds = [] }) {
  return role === 'owner' || (
    branchIds.includes(branch.id) && (branch.enterprise !== 'wash' || ['manager', 'administrator'].includes(role))
  );
}

export function canUseWashStaffBranch(branch, { role, branchIds = [], employeeLinks = {} }) {
  return role === 'staff' && branch.enterprise === 'wash' && branch.status === 'active' &&
    branchIds.includes(branch.id) && Boolean(employeeLinks[branch.id]);
}

export function createWorkspaces(db, baseDirectory, identity, { maxRuntime, serviceStaffPinKey } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS platform_branches (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL,
      name TEXT NOT NULL,
      address TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_branch_modes (
      branch_id TEXT PRIMARY KEY REFERENCES platform_branches(id) ON DELETE CASCADE,
      enterprise TEXT NOT NULL CHECK (enterprise IN ('service', 'wash'))
    );
    CREATE TABLE IF NOT EXISTS platform_branch_types (
      branch_id TEXT PRIMARY KEY REFERENCES platform_branches(id) ON DELETE CASCADE,
      enterprise TEXT NOT NULL CHECK (enterprise = 'detailing')
    );
    CREATE TABLE IF NOT EXISTS platform_branch_requisites (
      branch_id TEXT PRIMARY KEY REFERENCES platform_branches(id) ON DELETE CASCADE,
      requisites TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_staff_sms_links (
      alias TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL UNIQUE REFERENCES platform_branches(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS platform_branches_org ON platform_branches (tenant_id, status, created_at);
  `);
  const columns = "b.id, b.tenant_id AS tenantId, b.name, b.address, b.status, b.created_at AS createdAt, COALESCE(t.enterprise, m.enterprise, 'service') AS enterprise";
  // Keep the original branch row shape for writes from a previous server version.
  const source = `FROM platform_branches b LEFT JOIN platform_branch_modes m ON m.branch_id = b.id
    LEFT JOIN platform_branch_types t ON t.branch_id = b.id`;
  const list = db.prepare(`SELECT ${columns} ${source} WHERE b.tenant_id = ? ORDER BY b.created_at, b.id`);
  const listWithRequisites = db.prepare(`SELECT ${columns}, r.requisites AS requisitesJson ${source}
    LEFT JOIN platform_branch_requisites r ON r.branch_id = b.id WHERE b.tenant_id = ? ORDER BY b.created_at, b.id`);
  const readRequisites = db.prepare('SELECT requisites FROM platform_branch_requisites WHERE branch_id = ?');
  const writeRequisites = db.prepare(`INSERT INTO platform_branch_requisites (branch_id, requisites) VALUES (?, ?)
    ON CONFLICT (branch_id) DO UPDATE SET requisites = excluded.requisites`);
  const deleteRequisites = db.prepare('DELETE FROM platform_branch_requisites WHERE branch_id = ?');
  const find = db.prepare(`SELECT ${columns} ${source} WHERE b.tenant_id = ? AND b.id = ?`);
  const findById = db.prepare('SELECT ' + columns + ' ' + source + ' WHERE b.id = ?');
  const staffCodeMatches = db.prepare('SELECT id FROM platform_branches WHERE id GLOB ? LIMIT 2');
  const staffSmsLinkByBranch = db.prepare('SELECT alias FROM platform_staff_sms_links WHERE branch_id = ?');
  const staffSmsLinkByAlias = db.prepare('SELECT branch_id AS branchId FROM platform_staff_sms_links WHERE alias = ?');
  const insertStaffSmsLink = db.prepare(`INSERT INTO platform_staff_sms_links (alias, branch_id) VALUES (?, ?)
    ON CONFLICT DO NOTHING`);
  const all = db.prepare(`SELECT ${columns} ${source} ORDER BY b.tenant_id, b.id`);
  const insert = db.prepare('INSERT INTO platform_branches (id, tenant_id, name, address, status, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const insertMode = db.prepare('INSERT INTO platform_branch_modes (branch_id, enterprise) VALUES (?, ?)');
  const insertType = db.prepare('INSERT INTO platform_branch_types (branch_id, enterprise) VALUES (?, ?)');
  const update = db.prepare('UPDATE platform_branches SET name = ?, address = ?, status = ? WHERE tenant_id = ? AND id = ?');
  const pool = new Map();
  const workspaceDirectory = join(baseDirectory, 'workspaces');
  let reconcilingSbp = false;

  function pathFor(branch) {
    if (!identifier.test(branch.tenantId) || !identifier.test(branch.id)) throw new Error('Invalid workspace identifier');
    return join(workspaceDirectory, branch.tenantId, `${branch.id}.sqlite`);
  }

  function branches(tenantId, { includeRequisites = false } = {}) {
    if (!includeRequisites) return list.all(tenantId);
    return listWithRequisites.all(tenantId).map(({ requisitesJson, ...branch }) => ({
      ...branch, requisites: JSON.parse(requisitesJson ?? 'null'),
    }));
  }

  function edit(actorId, tenantId, branchId, body, limit = null) {
    const current = branchId && find.get(tenantId, branchId);
    if (branchId && !current) throw new RequestError(404, 'Филиал не найден.');
    const enterprise = branchEnterprise(body.enterprise === undefined ? current?.enterprise : body.enterprise);
    if (current && current.enterprise !== enterprise) throw new RequestError(409, 'Тип созданного филиала изменить нельзя.');
    const status = body.status ?? current?.status ?? 'active';
    if (!['active', 'archived'].includes(status) || (!current && status !== 'active')) {
      throw new RequestError(400, 'Выберите доступный статус филиала.');
    }
    const active = branches(tenantId).filter((branch) => branch.status === 'active').length;
    if (status === 'active' && current?.status !== 'active' && limit != null && active >= limit) {
      throw new RequestError(409, 'Достигнут лимит филиалов по тарифу.');
    }
    const name = requireText(body.name ?? current?.name, 'Название филиала', 150);
    const rawAddress = body.address ?? current?.address ?? '';
    if (typeof rawAddress !== 'string' || rawAddress.trim().length > 280) {
      throw new RequestError(400, 'Проверьте адрес филиала.');
    }
    const address = rawAddress.trim();
    const id = current?.id ?? randomUUID();
    const changesRequisites = Object.hasOwn(body, 'requisites');
    db.exec('BEGIN IMMEDIATE');
    try {
      if (current) update.run(name, address, status, tenantId, id);
      else {
        insert.run(id, tenantId, name, address, status, new Date().toISOString());
        insertMode.run(id, enterprise === 'detailing' ? 'service' : enterprise);
        if (enterprise === 'detailing') insertType.run(id, enterprise);
      }
      if (changesRequisites) {
        const previous = JSON.parse(readRequisites.get(id)?.requisites ?? 'null');
        const requisites = normalizeBranchRequisites(body.requisites, previous);
        if (requisites) writeRequisites.run(id, JSON.stringify(requisites));
        else deleteRequisites.run(id);
      }
      identity.audit(actorId, tenantId, current ? 'branch.updated' : 'branch.created', {
        id, name, status, enterprise, ...(changesRequisites && { requisitesUpdated: true }),
      });
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { ...find.get(tenantId, id), requisites: JSON.parse(readRequisites.get(id)?.requisites ?? 'null') };
  }

  function forUser(tenantId, branchId, membership) {
    const branch = find.get(tenantId, branchId);
    if (!branch || !canUseBranch(branch, membership) || branch.status !== 'active') throw new RequestError(404, 'Филиал недоступен.');
    return branch;
  }

  function forWashStaff(tenantId, branchId, membership) {
    const branch = find.get(tenantId, branchId);
    if (!branch || !canUseWashStaffBranch(branch, membership)) throw new RequestError(404, 'Филиал недоступен.');
    return branch;
  }

  function forWorkplaces(tenantId, branchId, membership) {
    const branch = find.get(tenantId, branchId);
    if (!branch || branch.status !== 'active' ||
        (!canUseBranch(branch, membership) && !canUseWashStaffBranch(branch, membership))) {
      throw new RequestError(404, 'Филиал недоступен.');
    }
    return branch;
  }

  function activeStaffBranch(branchId) {
    const branch = findById.get(branchId);
    return branch?.status === 'active' && ['wash', 'service', 'detailing'].includes(branch.enterprise) ? branch : null;
  }

  function resolveWashStaffBranchId(code) {
    if (code.length === 36) return code;
    const matches = staffCodeMatches.all(code + '-*');
    return matches.length === 1 ? matches[0].id : null;
  }

  function staffSmsAlias(branchId) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const current = staffSmsLinkByBranch.get(branchId);
      if (current) return current.alias;
      const alias = randomInt(36 ** 6).toString(36).padStart(6, '0');
      if (insertStaffSmsLink.run(alias, branchId).changes) return alias;
    }
    throw new RequestError(503, 'Не удалось создать ссылку на вход сотрудника.');
  }

  function staffBranchFromSmsAlias(alias) {
    const link = staffSmsLinkByAlias.get(alias);
    return link ? activeStaffBranch(link.branchId) : null;
  }

  function washBranch(tenantId, branchId) {
    const branch = find.get(tenantId, branchId);
    if (branch?.enterprise !== 'wash') throw new RequestError(404, 'Филиал автомойки не найден.');
    return branch;
  }

  function washBoxes(tenantId, branchId) {
    return withWorkspace(washBranch(tenantId, branchId), (workspace) => workspace.washBoxes());
  }

  function saveWashBoxes(actorId, tenantId, branchId, input) {
    return withWorkspace(washBranch(tenantId, branchId), (workspace) => {
      const boxes = workspace.saveWashBoxes(input, actorId);
      identity.audit(actorId, tenantId, 'branch.wash_boxes_updated', {
        branchId, count: boxes.length, activeCount: boxes.filter(({ active }) => active).length,
      });
      return boxes;
    });
  }

  function serviceBranch(tenantId, branchId) {
    const branch = find.get(tenantId, branchId);
    if (!branch || branch.enterprise === 'wash') throw new RequestError(404, 'Филиал с рабочими постами не найден.');
    return branch;
  }

  function servicePosts(tenantId, branchId) {
    return withWorkspace(serviceBranch(tenantId, branchId), (workspace) => workspace.servicePosts());
  }

  function saveServicePosts(actorId, tenantId, branchId, input) {
    return withWorkspace(serviceBranch(tenantId, branchId), (workspace) => {
      const configuration = workspace.saveServicePosts(input, actorId);
      const { posts } = configuration;
      identity.audit(actorId, tenantId, 'branch.service_posts_updated', {
        branchId, count: posts.length, activeCount: posts.filter(({ active }) => active).length,
      });
      return configuration;
    });
  }

  function exolveLiveProfile(tenantId, branchId) {
    const branch = find.get(tenantId, branchId);
    if (!branch || branch.status !== 'active'
      || identity.organizationById(tenantId)?.status !== 'active') return null;
    return withWorkspace(branch, (workspace) => workspace.exolveLiveProfile());
  }

  function workspaceHandle(branch) {
    const current = pool.get(branch.id);
    if (current) {
      current.lastUsed = Date.now();
      return current;
    }
    if (pool.size >= 24) {
      const idle = [...pool.entries()].filter(([, item]) => !item.users)
        .sort(([, a], [, b]) => a.lastUsed - b.lastUsed)[0];
      if (idle) {
        idle[1].workspace.close();
        pool.delete(idle[0]);
      }
    }
    const workspaceEnterprise = branch.enterprise === 'detailing' ? 'service' : branch.enterprise;
    const branchMax = maxRuntime?.(branch);
    const workspace = createWorkspace(pathFor(branch), {
      branchEnterprise: branch.enterprise,
      ...(branch.enterprise === 'service' && { serviceStaffPinKey: serviceStaffPinKey?.(branch) }),
      ...(branch.enterprise === 'wash' && {
        seniorPayrollEmployeeIds: () => identity.seniorPayrollEmployeeIds?.(branch.tenantId, branch.id),
      }),
      branchSellerInn() {
        const requisites = JSON.parse(readRequisites.get(branch.id)?.requisites ?? 'null');
        return requisites?.inn || identity.organizationById(branch.tenantId)?.inn;
      },
      ...(branchMax && { maxRuntime: {
        ...branchMax,
        mayOperate: () => find.get(branch.tenantId, branch.id)?.status === 'active' &&
          identity.organizationById(branch.tenantId)?.status === 'active' && branchMax.mayOperate(),
      } }),
      companyProfile() {
        const company = identity.organizationById(branch.tenantId);
        if (!company?.shareRequisites) return undefined;
        return {
          name: company.legalName || company.name,
          inn: company.inn, kpp: company.kpp, ogrn: company.ogrn, phone: company.phone,
          address: company.legalAddress || find.get(branch.tenantId, branch.id)?.address,
        };
      },
    });
    const handle = { workspace, users: 0, lastUsed: Date.now() };
    pool.set(branch.id, handle);
    return handle;
  }

  async function withWorkspace(branch, operation) {
    const handle = workspaceHandle(branch);
    handle.users++;
    try {
      return await operation(handle.workspace);
    } finally {
      handle.users--;
      handle.lastUsed = Date.now();
    }
  }

  async function reconcileSbp() {
    if (reconcilingSbp) return;
    reconcilingSbp = true;
    try {
      for (const branch of all.all()) {
        // A saved provider connection creates this key before any order obtains a payable link.
        if (!existsSync(`${pathFor(branch)}.sbp-checkout.key`)) continue;
        try {
          await withWorkspace(branch, (workspace) => workspace.reconcileSbp());
        } catch (error) {
          console.error('Branch SBP status check failed', branch.id, error.name, error.code ?? '');
        }
      }
    } finally {
      reconcilingSbp = false;
    }
  }

  async function settleMotivationMonths(now, through, mayRun) {
    let completed = true;
    for (const branch of all.all()) {
      if (!mayRun()) return false;
      if (branch.status !== 'active' || identity.organizationById(branch.tenantId)?.status !== 'active') continue;
      try {
        const path = pathFor(branch);
        if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue;
        const database = new DatabaseSync(path, { readOnly: true });
        let due;
        try {
          due = scheduledMotivationMonthsDue(database, branch.enterprise, through);
        } finally {
          database.close();
        }
        if (due) await withWorkspace(branch, (workspace) => workspace.settleMotivationMonths(now));
      } catch (error) {
        completed = false;
        console.error('Branch monthly motivation settlement failed', branch.id, error.name, error.code ?? '');
      }
    }
    return completed;
  }

  function checkBranchIds(tenantId, values) {
    if (values === undefined) return;
    if (!Array.isArray(values) || values.length > 100 || values.some((id) =>
      typeof id !== 'string' || find.get(tenantId, id)?.status !== 'active')) {
      throw new RequestError(400, 'Выберите действующие филиалы этой компании.');
    }
  }

  async function roster(tenantId) {
    const entries = [];
    for (const branch of branches(tenantId)) {
      if (branch.status === 'active') {
        entries.push([branch.id, await withWorkspace(branch, (workspace) => workspace.employeeChoices())]);
      }
    }
    return Object.fromEntries(entries);
  }

  function checkEmployeeLinks(tenantId, links) {
    if (links === undefined) return;
    if (!links || typeof links !== 'object' || Array.isArray(links)) {
      throw new RequestError(400, 'Проверьте связь с карточками сотрудников.');
    }
    const entries = Object.entries(links);
    const linkedBranches = entries.map(([id]) => id);
    checkBranchIds(tenantId, linkedBranches);
    for (const [id, employeeId] of entries) {
      const branch = find.get(tenantId, id);
      if (typeof employeeId !== 'string' || !workspaceHandle(branch).workspace.hasEmployee(employeeId)) {
        throw new RequestError(400, `Выберите действующую карточку сотрудника в филиале «${branch.name}».`);
      }
    }
  }

  return { branches, edit, forUser, forWashStaff, forWorkplaces, activeStaffBranch, resolveWashStaffBranchId, staffSmsAlias, staffBranchFromSmsAlias,
    withWorkspace, washBoxes, saveWashBoxes, reconcileSbp, settleMotivationMonths,
    servicePosts, saveServicePosts, exolveLiveProfile, checkBranchIds, checkEmployeeLinks, roster, all: () => all.all(), pathFor,
    stopMaxMessenger() {
      for (const { workspace } of pool.values()) workspace.stopMaxMessenger();
    },
    refreshMaxOwnership() {
      for (const { workspace } of pool.values()) workspace.refreshMaxOwnership();
    },
  };
}

export function createBackups({ db, workspaces, directory, identity }) {
  let running = false;

  function readConnection(path) {
    return new DatabaseSync(path, { readOnly: true });
  }

  function verify(path) {
    const connection = readConnection(path);
    try {
      const result = connection.prepare('PRAGMA quick_check').get();
      if (Object.values(result)[0] !== 'ok') throw new Error('SQLite backup integrity check failed');
    } finally {
      connection.close();
    }
  }

  function latest() {
    if (!directory || !existsSync(directory)) return null;
    const completed = readdirSync(directory, { withFileTypes: true })
      .filter((item) => item.isDirectory() && /^\d{4}-\d{2}-\d{2}T/.test(item.name))
      .map(({ name }) => name).sort().reverse()
      .find((name) => existsSync(join(directory, name, 'complete')));
    return completed ? completed.replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/, 'T$1:$2:$3.$4Z') : null;
  }

  async function run(actorId) {
    if (!directory) throw new RequestError(409, 'Укажите защищённый каталог резервных копий.');
    if (running) throw new RequestError(409, 'Резервное копирование уже выполняется.');
    running = true;
    const date = new Date();
    const target = join(directory, targetName(date));
    let databases = 0;
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      mkdirSync(target, { mode: 0o700 });
      const platform = join(target, 'platform.sqlite');
      await backup(db, platform);
      verify(platform);
      const roster = readConnection(platform);
      let branches;
      try {
        branches = roster.prepare('SELECT id, tenant_id AS tenantId FROM platform_branches').all();
      } finally {
        roster.close();
      }
      for (const branch of branches) {
        const source = workspaces.pathFor(branch);
        if (!existsSync(source)) continue;
        const backupDirectory = join(target, 'workspaces', branch.tenantId);
        mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
        const destination = join(backupDirectory, `${branch.id}.sqlite`);
        const connection = readConnection(source);
        try {
          await backup(connection, destination);
          verify(destination);
          databases++;
        } finally {
          connection.close();
        }
      }
      mkdirSync(join(target, 'complete'), { mode: 0o700 });
      identity.audit(actorId, null, 'backup.completed', { date: date.toISOString(), databases });
      return { date: date.toISOString(), databases };
    } finally {
      running = false;
    }
  }

  return { latest, run, isRunning: () => running, configured: Boolean(directory) };
}
