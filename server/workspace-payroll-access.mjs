import { isSeniorPayrollPosition } from '../shared/employee-positions.mjs';
import { reportBranchScope, withFinanceDatabase } from './owner-finance.mjs';
import { reportEmployeeDetails } from './owner-finance-employees.mjs';

const subordinateRoles = new Set(['administrator', 'receptionist']);
const legacyExecutorRoles = new Set(['staff', 'photo_staff']);

export function supervisesPayrollMember(live, member) {
  return Boolean(member && live.user.id !== member.id && member.status === 'active' &&
    (live.role === 'owner' ? member.role === 'manager' : live.role === 'manager' && subordinateRoles.has(member.role)));
}

export function assignedPayrollBranches(workspaces, live) {
  const assigned = new Set(live.branchIds);
  return new Set(workspaces.branches(live.tenant.id)
    .filter(({ id, status }) => status === 'active' && assigned.has(id)).map(({ id }) => id));
}

function linkedMembers(members, branchId) {
  const links = new Map();
  for (const member of members) {
    const employeeId = member.employeeLinks?.[branchId];
    if (!employeeId) continue;
    if (!links.has(employeeId)) links.set(employeeId, []);
    links.get(employeeId).push(member);
  }
  return links;
}

export function personalPayrollScope(workspaces, live, members) {
  const branchIds = assignedPayrollBranches(workspaces, live);
  const employeeIdsByBranch = new Map();
  for (const branchId of branchIds) {
    const employeeId = live.employeeLinks?.[branchId];
    const links = linkedMembers(members, branchId).get(employeeId) ?? [];
    if (employeeId && links.length === 1 && links[0].id === live.user.id && links[0].status === 'active') {
      employeeIdsByBranch.set(branchId, new Set([employeeId]));
    }
  }
  return { branchIds, employeeIdsByBranch };
}

export function subordinatePayrollCards(cards, members, branchId, userId) {
  const links = linkedMembers(members, branchId);
  const eligible = [];
  for (const card of cards) {
    const attached = links.get(card.id) ?? [];
    if (isSeniorPayrollPosition(card.position) || attached.length > 1) continue;
    const member = attached[0];
    if (member && (member.id === userId || member.status !== 'active' ||
        (!subordinateRoles.has(member.role) && !legacyExecutorRoles.has(member.role)) ||
        !member.branchIds.includes(branchId))) continue;
    const { id: employeeKey, name } = reportEmployeeDetails(branchId, card.id, card, member);
    eligible.push({ employeeId: card.id, employeeKey, memberId: member?.id ?? null,
      role: subordinateRoles.has(member?.role) ? member.role : 'executor', name, position: card.position ?? '',
      ...(member?.email && { email: member.email }), ...(card.phone && { phone: card.phone }) });
  }
  return eligible;
}

export function subordinatePayrollScope(workspaces, live, members, query, branchIds) {
  const { selectedBranches } = reportBranchScope(workspaces, live.tenant.id, query, branchIds);
  const employeeIdsByBranch = new Map();
  for (const branch of selectedBranches) {
    if (!branch.path) continue;
    const cards = withFinanceDatabase(branch, (database, enterprise) => {
      const hasCatalog = database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'catalog'").get();
      if (!hasCatalog) return [];
      return database.prepare(`
        SELECT id, json_extract(document, '$.name') AS name, json_extract(document, '$.position') AS position
        FROM catalog WHERE enterprise = ? AND type = 'employees'
      `).all(enterprise);
    });
    const allowed = subordinatePayrollCards(cards, members, branch.id, live.user.id);
    employeeIdsByBranch.set(branch.id, new Set(allowed.map(({ employeeId }) => employeeId)));
  }
  return { branchIds, employeeIdsByBranch };
}
