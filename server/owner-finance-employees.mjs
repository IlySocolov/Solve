import { RequestError } from './orders.mjs';

const employeeKeyPattern = /^(?:member:[\w-]{1,100}|card:[\w-]{1,100}:[\w-]{1,100})$/;

export function reportEmployeeFilter(query, { required = false } = {}) {
  const [employee = null, extraEmployee] = query.getAll('employee');
  if (extraEmployee !== undefined || (employee === null ? required : !employeeKeyPattern.test(employee))) {
    throw new RequestError(400, 'Выберите одного сотрудника.');
  }
  return employee;
}

export function reportCardAccounts(branches, members) {
  const byBranch = new Map(branches.map(({ id }) => [id, new Map()]));
  for (const { id, name, branchIds, employeeLinks } of members) {
    for (const branchId of new Set(branchIds)) {
      const employeeId = employeeLinks?.[branchId];
      const accounts = byBranch.get(branchId);
      if (!employeeId || !accounts) continue;
      if (accounts.has(employeeId)) accounts.set(employeeId, null);
      else accounts.set(employeeId, { id, name });
    }
  }
  return byBranch;
}

export function reportEmployeeDetails(branchId, employeeId, card, account) {
  return {
    id: account ? `member:${account.id}` : `card:${branchId}:${employeeId}`,
    name: account?.name || card?.name || 'Сотрудник без карточки',
    position: card?.position || '',
  };
}
