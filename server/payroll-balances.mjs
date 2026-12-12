import { dateKey, payoutAccruals } from '../shared/payout-accruals.mjs';

function payrollRecords({ orders, employeeMotivationAccruals, employeePayouts }, now, employeeId) {
  const today = dateKey.format(new Date(now));
  return {
    accruals: payoutAccruals(orders, { employeeId, to: today, monthly: employeeMotivationAccruals }),
    payouts: employeePayouts.filter((record) => !record.voidedAt && record.paidOn <= today &&
      (!employeeId || record.employeeId === employeeId)),
  };
}

function payrollBalances({ accruals, payouts }, employees) {
  const rows = new Map();
  function row(employeeId) {
    let balance = rows.get(employeeId);
    if (!balance) {
      balance = { employeeId, accruedKopecks: 0, paidKopecks: 0, amountKopecks: 0 };
      rows.set(employeeId, balance);
    }
    return balance;
  }
  for (const employee of employees) row(employee.id);
  for (const { employeeId, amount } of accruals) {
    row(employeeId).accruedKopecks += Math.round(amount * 100);
  }
  for (const { employeeId, amount } of payouts) {
    row(employeeId).paidKopecks += Math.round(amount * 100);
  }
  for (const balance of rows.values()) {
    balance.amountKopecks = Math.max(0, balance.accruedKopecks - balance.paidKopecks);
  }
  return [...rows.values()];
}

export function employeePayrollBalances(snapshot, now) {
  return payrollBalances(payrollRecords(snapshot, now), snapshot.employees ?? []);
}

export function employeePayrollFinance(snapshot, employeeId, now, { range, pagination } = {}) {
  const records = payrollRecords(snapshot, now, employeeId);
  const employees = [{ id: employeeId }];
  const [balance] = payrollBalances(records, employees);
  const included = range ? {
    accruals: records.accruals.filter(({ stamp }) => {
      const date = dateKey.format(stamp);
      return date >= range.from && date <= range.to;
    }),
    payouts: records.payouts.filter(({ paidOn }) => paidOn >= range.from && paidOn <= range.to),
  } : records;
  const [{ accruedKopecks, paidKopecks }] = range ? payrollBalances(included, employees) : [balance];
  const entries = [
    ...included.accruals.map(({ id, stamp, amount, name }) => ({
      id: `accrual:${id}`, kind: 'accrual', date: dateKey.format(stamp), amountKopecks: Math.round(amount * 100),
      ...(name && { label: name }),
    })),
    ...included.payouts.map(({ id, paidOn, amount }) => ({
      id: `payout:${id}`, kind: 'payout', date: paidOn, amountKopecks: Math.round(amount * 100),
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const totals = { accruedKopecks, paidKopecks, balanceKopecks: balance.amountKopecks };
  if (!range) return { ...totals, entries: entries.slice(0, 50) };
  const { page, offset, through } = pagination;
  return { ...range, ...totals, entries: entries.slice(offset, through), totalEntries: entries.length,
    page, hasMore: entries.length > through };
}
