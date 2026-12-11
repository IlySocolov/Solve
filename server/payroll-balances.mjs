import { dateKey, payoutAccruals } from '../shared/payout-accruals.mjs';

export function employeePayrollBalances({ orders, employeeMotivationAccruals, employeePayouts, employees = [] }, now) {
  const today = dateKey.format(new Date(now));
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
  for (const { employeeId, amount } of payoutAccruals(orders, { to: today, monthly: employeeMotivationAccruals })) {
    row(employeeId).accruedKopecks += Math.round(amount * 100);
  }
  for (const { employeeId, amount, paidOn, voidedAt } of employeePayouts) {
    if (!voidedAt && paidOn <= today) row(employeeId).paidKopecks += Math.round(amount * 100);
  }
  for (const balance of rows.values()) {
    balance.amountKopecks = Math.max(0, balance.accruedKopecks - balance.paidKopecks);
  }
  return [...rows.values()];
}
