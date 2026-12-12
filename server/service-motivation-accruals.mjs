import { detailingTeamPayBasis, effectiveDetailingMotivation } from '../shared/detailing-intake.mjs';
import { dateKey, payoutAccruals } from '../shared/payout-accruals.mjs';
import { serviceLineKopecks } from '../shared/service-order-money.mjs';
import { netPaidAmount, storedOrderStatus } from './orders.mjs';
import { washDiscountCents, washLineCents } from '../shared/wash-checkout.mjs';

const orderTriggers = ['ready', 'delivered', 'paid'];
const basisLabels = {
  work: 'Собственные работы',
  parts_revenue: 'Продажа запчастей и материалов',
  parts_margin: 'Прибыль с запчастей и материалов',
  order: 'Стоимость заказ-наряда',
};

const cents = (amount) => Number.isFinite(amount) ? Math.round(amount * 100) : 0;
const isMaterial = ({ kind }) => kind === 'part' || kind === 'consumable';
const accrualKey = ({ employeeId, trigger, schemeId, ruleId }) => JSON.stringify([employeeId, trigger, schemeId, ruleId]);
const detailingOwnServices = 'own_services';
const approvedWashItem = ({ approval }) => !approval || approval === 'approved';

export function markDailyWorkCompletion(order, previous, now, { detailing = false } = {}) {
  if (order.dailyWorkCompletionRecorded || order.washRetailSale) return null;
  const alreadyFinished = previous?.dailyWorkCompletionRecorded || previous?.completedAt || previous?.deliveredAt ||
    ['ready', 'delivered', 'closed'].includes(previous?.status) ||
    previous?.motivationSnapshots?.some(({ trigger }) => trigger === 'ready');
  if (alreadyFinished) {
    order.dailyWorkCompletionRecorded = true;
    return null;
  }
  if (!['ready', 'delivered'].includes(order.status)) return null;
  const stamp = order.completedAt ?? (order.status === 'delivered' && previous?.startedAt ? order.deliveredAt : null);
  if (!stamp || Date.parse(stamp) !== Date.parse(now)) return null;

  // Keep the completion even if no scheme is assigned. Later edits must not turn it into a new accrual.
  order.dailyWorkCompletionRecorded = true;
  const work = (order.items ?? []).filter((item) => (item.kind ?? 'service') === 'service' &&
    !item.stockProductId && (item.approval ?? 'approved') === 'approved' && (item.quantity ?? 1) > 0);
  if (!work.length) return null;
  const team = detailing && order.detailPerformers?.length ? order.detailPerformers.map(({ employeeId }) => employeeId) : [];
  const employeeIds = detailing && order.detailPayBasis === detailingTeamPayBasis && team.length
    ? team
    : work.flatMap(({ employeeId }) => {
      if (order.enterprise === 'wash') return [employeeId === undefined ? order.employeeId : employeeId];
      return employeeId ? [employeeId] : team.length ? team : [order.employeeId];
    });
  return { stamp, employeeIds: [...new Set(employeeIds.filter(Boolean))] };
}

function fullyDiscountedWash(order) {
  return order.enterprise === 'wash' && order.total === 0 && cents(order.discount) > 0 &&
    (order.items ?? []).some((item) => approvedWashItem(item) && washLineCents(item) > 0);
}

function triggersReached(order, enterprise) {
  if (order?.enterprise !== enterprise || order.status === 'cancelled') return new Set();
  const status = storedOrderStatus(order);
  const total = cents(order.total);
  const paid = cents(order.paid ?? netPaidAmount(order.payments, order.refunds));
  const triggers = new Set();
  if (status === 'ready' || status === 'delivered') triggers.add('ready');
  if (status === 'delivered') triggers.add('delivered');
  if ((total > 0 && paid >= total) || (status === 'delivered' && paid === 0 && fullyDiscountedWash(order))) triggers.add('paid');
  return triggers;
}

// Monetary quantities fit safe integers on their own, but the ratio's intermediate product can exceed that range.
function roundedShare(amount, share, total) {
  return Number((2n * BigInt(amount) * BigInt(share) + BigInt(total)) / (2n * BigInt(total)));
}

function sourceLine(item, revenue) {
  return typeof item.name === 'string' && item.name.trim() ? { lineId: item.id, name: item.name, netAmount: revenue / 100 } : null;
}

function sourceLines(lines, useGross = false) {
  return lines.map(({ item, gross, revenue }) => sourceLine(item, useGross ? gross : revenue)).filter(Boolean);
}

function calculationFields(rateType, rate, base, sources) {
  return { rateType, rate, ...(rateType === 'percent' && { baseAmount: base / 100 }),
    ...(sources?.length && { sourceLines: sources }) };
}

function emptyServiceBases(orderTotal) {
  return { order: orderTotal, workByEmployee: new Map(), parts_revenue: null, parts_margin: null };
}

function orderBases(order) {
  const approved = (order.items ?? []).filter(({ approval }) => approval === 'approved')
    .map((item) => ({ item, gross: serviceLineKopecks(item.price, item.quantity) }))
    .sort((left, right) => left.item.id.localeCompare(right.item.id));
  const gross = approved.reduce((sum, line) => sum + line.gross, 0);
  const net = cents(order.total);
  const before = emptyServiceBases(approved.length ? gross : null);
  const after = emptyServiceBases(approved.length ? net : null);
  const employees = new Set(order.employeeId ? [order.employeeId] : []);
  let distributed = 0;
  let grossThroughLine = 0;

  for (const line of approved) {
    const { item, gross: lineGross } = line;
    grossThroughLine += lineGross;
    // Cumulative rounding gives every line a deterministic share and keeps their sum equal to the order total.
    const netThroughLine = gross ? roundedShare(net, grossThroughLine, gross) : 0;
    const revenue = netThroughLine - distributed;
    line.revenue = revenue;
    distributed = netThroughLine;
    const amounts = [[before, lineGross], [after, revenue]];
    if (isMaterial(item)) {
      const cost = Number.isFinite(item.stockCostTotal) ? cents(item.stockCostTotal)
        : Number.isFinite(item.costPrice) ? serviceLineKopecks(item.costPrice, item.quantity) : null;
      line.cost = cost;
      for (const [totals, sales] of amounts) {
        totals.parts_revenue = (totals.parts_revenue ?? 0) + sales;
        if (cost != null) totals.parts_margin = (totals.parts_margin ?? 0) + sales - cost;
      }
    } else {
      const employeeId = item.employeeId || order.employeeId;
      if (!employeeId) continue;
      employees.add(employeeId);
      if (item.pieceworkAccrued == null) {
        for (const [totals, amount] of amounts) {
          totals.workByEmployee.set(employeeId, (totals.workByEmployee.get(employeeId) ?? 0) + amount);
        }
      }
    }
  }

  return {
    employees,
    forEmployee(employeeId, basis, useGross) {
      const totals = useGross ? before : after;
      const value = basis === 'work' ? totals.workByEmployee.get(employeeId)
        : employeeId === order.employeeId ? totals[basis] : null;
      if (value == null || (basis === 'parts_margin' && value <= 0)) return null;
      const selected = basis === 'order' ? approved : approved.filter(({ item, cost }) => basis === 'work'
        ? !isMaterial(item) && item.pieceworkAccrued == null && (item.employeeId || order.employeeId) === employeeId
        : isMaterial(item) && (basis !== 'parts_margin' || cost != null));
      return { value, sourceLines: sourceLines(selected, useGross) };
    },
  };
}

function washOrderBases(order) {
  const lines = (order.items ?? []).filter(approvedWashItem)
    .map((item) => {
      const gross = washLineCents(item);
      return {
        item, gross, discounted: gross - washDiscountCents(gross, item.washDiscount),
        employeeId: item.employeeId === undefined ? order.employeeId : item.employeeId,
        material: isMaterial(item) || Boolean(item.stockProductId),
      };
    }).sort((left, right) => left.item.id.localeCompare(right.item.id));
  const employees = new Set(lines.map(({ employeeId }) => employeeId).filter(Boolean));
  const discountedTotal = lines.reduce((sum, line) => sum + line.discounted, 0);
  const net = cents(order.total);
  let through = 0;
  let distributed = 0;
  for (const line of lines) {
    through += line.discounted;
    const netThroughLine = discountedTotal ? roundedShare(net, through, discountedTotal) : 0;
    line.revenue = netThroughLine - distributed;
    distributed = netThroughLine;
  }

  return {
    employees,
    forEmployee(employeeId, basis, useGross) {
      const own = lines.filter((line) => line.employeeId === employeeId);
      const attributable = employees.size === 1 && own.length > 0 ? lines : own;
      const selected = basis === 'work' ? own.filter(({ material }) => !material)
        : basis === 'order' ? attributable : attributable.filter(({ material }) => material);
      if (!selected.length) return null;
      let value = 0;
      const sources = [];
      for (const line of selected) {
        const { item } = line;
        const revenue = useGross ? line.gross : line.revenue;
        let contribution = revenue;
        if (basis === 'parts_margin') {
          const cost = Number.isFinite(item.stockCostTotal) ? item.stockCostTotal
            : Number.isFinite(item.costPrice) ? item.costPrice * (item.quantity ?? 1) : null;
          if (cost == null) continue;
          contribution -= cents(cost);
        }
        const source = sourceLine(item, revenue);
        if (source) sources.push(source);
        value += contribution;
      }
      return basis === 'parts_margin' && value <= 0 ? null : { value, sourceLines: sources };
    },
  };
}

function participant(employeeId, trigger, employeeById, schemeById) {
  const employee = employeeById.get(employeeId);
  const scheme = employee?.motivationId && schemeById.get(employee.motivationId);
  const rules = (scheme?.rules ?? []).filter((rule) => rule.trigger === trigger && Object.hasOwn(basisLabels, rule.basis));
  return { employeeId, schemeId: scheme?.id ?? null, schemeName: scheme?.name ?? '', rules };
}

function desiredEntries(order, snapshots, reached, bases) {
  const desired = new Map();
  for (const { trigger, participants } of snapshots) {
    if (!reached.has(trigger)) continue;
    for (const { employeeId, schemeId, schemeName, rules } of participants) {
      for (const { id: ruleId, type, amount, basis, discountBasis } of rules) {
        if (type === 'fixed' && trigger === 'paid' && order.enterprise === 'wash' && order.total === 0) continue;
        const useGross = type === 'percent' && (order.enterprise === 'wash' ? discountBasis !== 'after' : discountBasis === 'before');
        const detail = bases.forEmployee(employeeId, basis, useGross);
        const base = detail?.value;
        if (base == null) continue;
        const accrual = type === 'fixed' ? cents(amount) : roundedShare(base, cents(amount), 10_000);
        if (!accrual) continue;
        const entry = {
          employeeId, orderId: order.id, orderNumber: order.number,
          name: `${schemeName} · ${order.enterprise === 'wash' && basis === 'order' ? 'Стоимость заказа' : basisLabels[basis]}`,
          basis, trigger, ruleId, schemeId,
          ...calculationFields(type, amount, base, detail.sourceLines),
          ...(order.enterprise === 'wash' && type === 'fixed' && { baseAmount: base / 100 }),
          amount: accrual,
        };
        desired.set(accrualKey(entry), entry);
      }
    }
  }
  return desired;
}

export function estimateWashOrderEarnings(order, employee, schemesById) {
  const employeeId = employee.id;
  const employees = new Map([[employeeId, employee]]);
  const reached = new Set(orderTriggers.filter((trigger) => trigger !== 'paid' || order.total > 0 || fullyDiscountedWash(order)));
  const snapshots = orderTriggers.map((trigger) => {
    const saved = order.motivationSnapshots?.find((snapshot) => snapshot.trigger === trigger);
    const own = saved?.participants.find((entry) => entry.employeeId === employeeId);
    return { trigger, participants: [own ?? participant(employeeId, trigger, employees, schemesById)] };
  });
  if (!snapshots.some(({ participants }) => participants[0].rules.length)) return undefined;
  const expected = desiredEntries(order, snapshots, reached, washOrderBases(order));
  if (!expected.size) return undefined;
  return [...expected.values()].reduce((sum, entry) => sum + entry.amount, 0) / 100;
}

function reconcileAccruals(order, previous, desired, now) {
  const entries = [...(previous?.motivationAccruals ?? [])];
  const actual = new Map();
  for (const entry of entries) {
    const key = accrualKey(entry);
    actual.set(key, { entry, amount: (actual.get(key)?.amount ?? 0) + cents(entry.amount) });
  }

  const previouslyReached = triggersReached(previous, order.enterprise);
  for (const key of new Set([...actual.keys(), ...desired.keys()])) {
    const expected = desired.get(key);
    const recorded = actual.get(key);
    const change = (expected?.amount ?? 0) - (recorded?.amount ?? 0);
    if (!change) continue;
    const basisEntry = expected ?? recorded.entry;
    entries.push({
      ...basisEntry,
      id: `${order.id}:motivation:${entries.length + 1}`,
      stamp: now,
      amount: change / 100,
      adjustment: Boolean(recorded) || previouslyReached.has(basisEntry.trigger),
    });
  }
  return entries;
}

function discountedLines(order) {
  const approved = (order.items ?? []).filter(({ approval }) => approval === 'approved')
    .map((item) => ({ item, gross: serviceLineKopecks(item.price, item.quantity) }))
    .sort((left, right) => left.item.id.localeCompare(right.item.id));
  const gross = approved.reduce((sum, line) => sum + line.gross, 0);
  const net = cents(order.total);
  let distributed = 0;
  let grossThroughLine = 0;
  return approved.map(({ item, gross: lineGross }) => {
    grossThroughLine += lineGross;
    // Cumulative rounding gives every line a deterministic share and keeps their sum equal to the order total.
    const netThroughLine = gross ? roundedShare(net, grossThroughLine, gross) : 0;
    const revenue = netThroughLine - distributed;
    distributed = netThroughLine;
    return { item, gross: lineGross, revenue };
  });
}

function legacyDetailingBases(order, lines, useGross) {
  const workByEmployee = new Map();
  const inherited = new Set((order.detailPerformers ?? [])
    .filter(({ payMode }) => payMode === 'motivation').map(({ employeeId }) => employeeId));
  const orderWide = new Set(inherited);
  if (order.employeeId) orderWide.add(order.employeeId);
  const employees = new Set(orderWide);
  let partsRevenue = null;
  let partsMargin = null;
  for (const { item, gross, revenue } of lines) {
    const sales = useGross ? gross : revenue;
    if (isMaterial(item)) {
      partsRevenue = (partsRevenue ?? 0) + sales;
      const cost = Number.isFinite(item.stockCostTotal) ? cents(item.stockCostTotal)
        : Number.isFinite(item.costPrice) ? serviceLineKopecks(item.costPrice, item.quantity) : null;
      if (cost != null) partsMargin = (partsMargin ?? 0) + sales - cost;
    } else {
      const assigned = item.employeeId ? [item.employeeId] : orderWide;
      for (const employeeId of assigned) {
        employees.add(employeeId);
        if (item.pieceworkAccrued == null) {
          workByEmployee.set(employeeId, (workByEmployee.get(employeeId) ?? 0) + sales);
        }
      }
    }
  }

  return {
    employees, workByEmployee, partsRevenue, orderWide, inherited,
    orderTotal: lines.length ? (useGross ? lines.reduce((sum, { gross }) => sum + gross, 0) : cents(order.total)) : null,
    partsMargin: partsMargin > 0 ? partsMargin : null,
  };
}

function detailingBases(order, lines, useGross) {
  const manual = new Map((order.detailPerformers ?? [])
    .filter(({ payMode }) => payMode !== 'motivation').map(({ employeeId, percent }) => [employeeId, percent]));
  const workByEmployee = new Map();
  const profitByEmployee = new Map();
  for (const { item, gross, revenue } of lines) {
    const { employeeId, kind } = item;
    if (!employeeId || (kind && kind !== 'service') || item.pieceworkAccrued != null) continue;
    const cost = serviceLineKopecks(item.costPrice, item.quantity);
    const sales = useGross ? gross : revenue;
    profitByEmployee.set(employeeId, (profitByEmployee.get(employeeId) ?? 0) + sales - cost);
    if (!manual.has(employeeId)) {
      workByEmployee.set(employeeId, (workByEmployee.get(employeeId) ?? 0) + sales);
    }
  }
  const employees = new Set(workByEmployee.keys());
  return { employees, inherited: employees, workByEmployee, profitByEmployee, manual };
}

function detailingTeamBases(order, lines, useGross) {
  const manual = new Map((order.detailPerformers ?? [])
    .filter(({ payMode }) => payMode !== 'motivation').map(({ employeeId, percent }) => [employeeId, percent]));
  const services = lines.filter(({ item }) => !item.kind || item.kind === 'service');
  const profit = services.reduce((total, { item, gross, revenue }) =>
    total + (useGross ? gross : revenue) - serviceLineKopecks(item.costPrice, item.quantity), 0);
  const teamProfit = Math.max(0, profit);
  const employees = new Set(services.length ? (order.detailPerformers ?? [])
    .filter(({ payMode }) => payMode === 'motivation').map(({ employeeId }) => employeeId) : []);
  const workByEmployee = new Map([...employees].map((employeeId) => [employeeId, teamProfit]));
  return { employees, inherited: employees, workByEmployee, teamProfit, manual };
}

function detailingParticipant(employeeId, trigger, employeeById, schemeById, inherited, ownServices, detailing) {
  const employee = employeeById.get(employeeId);
  const scheme = employee?.motivationId && schemeById.get(employee.motivationId);
  const effective = inherited ? effectiveDetailingMotivation(employee, scheme ? [scheme] : [], { ownServices }) : (scheme?.rules ?? []);
  const rules = effective.filter((rule) => rule.trigger === trigger && Object.hasOwn(basisLabels, rule.basis))
    .map((rule) => {
      if (rule.type !== 'percent') return rule;
      return { ...rule,
        ...(ownServices && rule.basis === 'work' && { deductServiceCost: true }),
        // Older snapshots used discounted totals regardless of their configured discount basis.
        ...(detailing && rule.discountBasis === 'before' && { detailingBeforeDiscount: true }),
      };
    });
  return { employeeId, schemeId: scheme?.id ?? null,
    schemeName: scheme?.name ?? (rules.length ? 'Мотивация сотрудника' : ''), rules };
}

function ownDetailingLines(lines, employeeId) {
  return lines.filter(({ item }) => item.employeeId === employeeId && (!item.kind || item.kind === 'service') && item.pieceworkAccrued == null);
}

function detailingSourceLines(lines, basis, employeeId, bases, ownServices, teamPay, useGross) {
  if (teamPay) return sourceLines(lines.filter(({ item }) => !item.kind || item.kind === 'service'), useGross);
  if (ownServices) return sourceLines(ownDetailingLines(lines, employeeId), useGross);
  if (basis === 'order') return sourceLines(lines, useGross);
  return sourceLines(lines.filter(({ item }) => {
    if (basis === 'work') return !isMaterial(item) && item.pieceworkAccrued == null &&
      (item.employeeId ? item.employeeId === employeeId : bases.orderWide.has(employeeId));
    return isMaterial(item) && (basis !== 'parts_margin' || Number.isFinite(item.stockCostTotal) || Number.isFinite(item.costPrice));
  }), useGross);
}

function desiredDetailingEntries(order, snapshots, reached, { bases, grossBases, lines, ownServices, detailing, teamShares }) {
  const desired = new Map();
  const overrides = new Map((detailing ? order.detailPerformers ?? [] : [])
    .filter(({ payMode, rateOverrides }) => payMode === 'motivation' && rateOverrides)
    .map(({ employeeId, rateOverrides }) => [employeeId, rateOverrides]));
  for (const { trigger, participants } of snapshots) {
    if (!reached.has(trigger)) continue;
    for (const { employeeId, schemeId, schemeName, rules } of participants) {
      for (const { id: ruleId, type, amount, basis: ruleBasis, deductServiceCost, detailingBeforeDiscount: useGross } of rules) {
        const basis = ownServices && ruleBasis === 'order' ? 'work' : ruleBasis;
        const selectedBases = useGross ? grossBases : bases;
        const orderEmployeeBases = { order: selectedBases.orderTotal,
          parts_revenue: selectedBases.partsRevenue, parts_margin: selectedBases.partsMargin };
        const work = selectedBases.workByEmployee.get(employeeId);
        const usesServiceProfit = !teamShares && ownServices && basis === 'work' && type === 'percent' && deductServiceCost;
        const base = basis === 'work' ? (usesServiceProfit && work != null ? Math.max(0, selectedBases.profitByEmployee.get(employeeId)) : work)
          : selectedBases.orderWide?.has(employeeId) ? orderEmployeeBases[basis] : null;
        if (base == null) continue;
        const rates = overrides.get(employeeId);
        const rate = type === 'percent' && (ruleBasis === 'work' || ruleBasis === 'order') && rates &&
          Object.hasOwn(rates, ruleId) ? rates[ruleId] : amount;
        const entry = {
          employeeId, orderId: order.id, orderNumber: order.number,
          name: `${schemeName} · ${usesServiceProfit ? 'Прибыль за свои работы' : basisLabels[basis]}`, basis, trigger, ruleId, schemeId,
        };
        if (teamShares && type === 'percent') {
          teamShares.push({ entry: { ...entry, name: `${schemeName} · Прибыль по услугам заказа` }, rate, base, useGross });
          continue;
        }
        const accrual = type === 'fixed' ? cents(amount) : roundedShare(base, cents(rate), 10_000);
        if (accrual) {
          const sources = detailingSourceLines(lines, basis, employeeId, selectedBases, ownServices, Boolean(teamShares), useGross);
          desired.set(accrualKey(entry), { ...entry, ...calculationFields(type, rate, base, sources), amount: accrual });
        }
      }
    }
  }
  return desired;
}

function profitShareEntry(order, employeeId, name) {
  return {
    employeeId, orderId: order.id, orderNumber: order.number, name,
    basis: 'detail_profit', trigger: 'ready', ruleId: 'detail_profit', schemeId: null,
  };
}

function addProfitShare(order, employeeId, amount, desired, name, rate, base, sources) {
  if (!amount) return;
  const entry = profitShareEntry(order, employeeId, name);
  desired.set(accrualKey(entry), { ...entry, ...calculationFields('percent', rate, base, sources), amount });
}

function apportionTeamShares(desired, shares, sources) {
  let totalRate = 0;
  let weightedTotal = 0n;
  let distributed = 0;
  // Shares use one 100% limit even when different rules apply to profit before and after the discount.
  shares.sort(({ entry: first }, { entry: second }) => orderTriggers.indexOf(first.trigger) - orderTriggers.indexOf(second.trigger) ||
    first.employeeId.localeCompare(second.employeeId) || first.ruleId.localeCompare(second.ruleId));
  for (const { entry, rate, base, useGross } of shares) {
    const previousRate = totalRate;
    totalRate = Math.min(10_000, totalRate + cents(rate));
    const appliedRate = totalRate - previousRate;
    weightedTotal += BigInt(base) * BigInt(appliedRate);
    const throughRate = Number((weightedTotal + 5_000n) / 10_000n);
    const amount = throughRate - distributed;
    distributed = throughRate;
    if (amount) desired.set(accrualKey(entry), {
      ...entry, ...calculationFields('percent', appliedRate / 100, base, useGross ? sources.before : sources.after), amount,
    });
  }
}

function addOwnServiceProfitShares(order, bases, desired, lines) {
  for (const [employeeId, profit] of bases.profitByEmployee) {
    const percent = bases.manual.get(employeeId);
    if (profit <= 0 || !percent) continue;
    addProfitShare(order, employeeId, roundedShare(profit, cents(percent), 10_000), desired,
      'Доля прибыли за свои работы', percent, profit, sourceLines(ownDetailingLines(lines, employeeId)));
  }
}

function addDetailingProfitShares(order, reached, desired, lines) {
  if (!reached.has('ready') || !order.detailPerformers?.length) return;
  let cost = cents(order.pieceworkCost) + cents(order.contractorCost);
  for (const { amount } of desired.values()) cost += amount;
  for (const item of order.items ?? []) {
    if (item.approval !== 'approved') continue;
    cost += cents(item.pieceworkAccrued);
    if (Number.isFinite(item.stockCostTotal)) cost += cents(item.stockCostTotal);
    else if (Number.isFinite(item.costPrice)) cost += serviceLineKopecks(item.costPrice, item.quantity);
    else if (isMaterial(item)) return;
  }
  const profit = cents(order.total) - cost;
  if (profit <= 0) return;
  let share = 0;
  let distributed = 0;
  const performers = order.detailPerformers.filter(({ payMode }) => payMode !== 'motivation')
    .sort((first, second) => first.employeeId.localeCompare(second.employeeId));
  const sources = sourceLines(lines);
  for (const { employeeId, percent } of performers) {
    share += cents(percent);
    const throughPerformer = roundedShare(profit, share, 10_000);
    const amount = throughPerformer - distributed;
    distributed = throughPerformer;
    addProfitShare(order, employeeId, amount, desired, 'Доля прибыли детейлинга', percent, profit, sources);
  }
}

function sameDetailingPay(first = [], second = []) {
  const team = new Map(first.map((member) => [member.employeeId, member]));
  return team.size === second.length && second.every(({ employeeId, percent, payMode }) => {
    const member = team.get(employeeId);
    return member?.percent === percent && member?.payMode === payMode;
  });
}

function syncDetailingOrderMotivation(order, previous, employeeById, schemeById, now, { detailing = false } = {}) {
  if (order.enterprise !== 'service') return null;
  const teamPay = detailing && order.detailPayBasis === detailingTeamPayBasis;
  const reached = triggersReached(order, 'service');
  const previousSnapshots = new Map((previous?.motivationSnapshots ?? []).map((snapshot) => [snapshot.trigger, snapshot]));
  const legacyJournal = previousSnapshots.size || previous?.motivationAccruals?.length;
  const introducedTeamPay = teamPay && previous?.detailPayBasis !== detailingTeamPayBasis && !legacyJournal;
  const previouslyReached = triggersReached(introducedTeamPay ? null : previous, 'service');
  const applicableTriggers = orderTriggers.filter((trigger) => previousSnapshots.has(trigger) ||
    (reached.has(trigger) && !previouslyReached.has(trigger)));
  const hadDetailingShares = previous?.motivationAccruals?.some(({ basis }) => basis === 'detail_profit');
  const ownServices = detailing && (teamPay || previous?.detailMotivationScope === detailingOwnServices || !legacyJournal ||
    !sameDetailingPay(order.detailPerformers, previous?.detailPerformers));
  if (!applicableTriggers.length && (!order.detailPerformers?.length || ownServices) && !hadDetailingShares) return null;

  const lines = discountedLines(order);
  const buildBases = teamPay ? detailingTeamBases : ownServices ? detailingBases : legacyDetailingBases;
  const bases = buildBases(order, lines, false);
  const lockedRules = teamPay ? new Set([...previousSnapshots.values()].flatMap(({ participants }) =>
    participants.flatMap(({ employeeId, rules }) => rules.map(({ id }) => `${employeeId}:${id}`)))) : null;
  const snapshots = applicableTriggers.map((trigger) => {
    const saved = previousSnapshots.get(trigger);
    if (saved && !reached.has(trigger)) return saved;
    const participants = [...(saved?.participants ?? [])];
    const seen = new Set(participants.map(({ employeeId }) => employeeId));
    for (const employeeId of bases.employees) {
      if (!seen.has(employeeId)) {
        const row = detailingParticipant(employeeId, trigger, employeeById, schemeById, bases.inherited.has(employeeId), ownServices, detailing);
        if (lockedRules) row.rules = row.rules.filter(({ id }) => !lockedRules.has(`${employeeId}:${id}`));
        participants.push(row);
      }
    }
    return { trigger, participants };
  });

  const teamShares = teamPay ? [] : null;
  const usesGross = snapshots.some(({ participants }) => participants.some(({ rules }) => rules.some((rule) => rule.detailingBeforeDiscount)));
  const grossBases = usesGross ? buildBases(order, lines, true) : bases;
  const desired = desiredDetailingEntries(order, snapshots, reached, { bases, grossBases, lines, ownServices, detailing, teamShares });
  if (teamPay) {
    if (reached.has('ready') && applicableTriggers.includes('ready')) {
      for (const [employeeId, rate] of bases.manual) {
        teamShares.push({ entry: profitShareEntry(order, employeeId, 'Доля прибыли по услугам заказа'), rate, base: bases.teamProfit });
      }
    }
    const services = lines.filter(({ item }) => !item.kind || item.kind === 'service');
    apportionTeamShares(desired, teamShares, { before: sourceLines(services, true), after: sourceLines(services) });
  } else if (ownServices) {
    if (reached.has('ready') && applicableTriggers.includes('ready')) addOwnServiceProfitShares(order, bases, desired, lines);
  } else {
    addDetailingProfitShares(order, reached, desired, lines);
  }
  const entries = reconcileAccruals(order, previous, desired, now);
  return { snapshots, entries, ...(ownServices && { detailMotivationScope: teamPay ? detailingTeamPayBasis : detailingOwnServices }) };
}

export function detailingOrderEarnings(order, employeeId, employeeById, schemeById, now) {
  const options = { employeeId, to: dateKey.format(new Date(now)) };
  const accrued = payoutAccruals([order], options);
  const sumKopecks = (rows) => rows.reduce((sum, { amount }) => sum + cents(amount), 0);
  const actual = sumKopecks(accrued);
  if (actual) return { amountKopecks: actual, status: 'accrued' };

  const forecastOrder = {
    ...order, status: 'delivered', completedAt: order.completedAt || now,
    paid: Math.max(order.paid ?? 0, order.total ?? 0), motivationAccruals: [],
  };
  const usesServiceProfit = order.detailPayBasis === detailingTeamPayBasis || order.detailMotivationScope === detailingOwnServices ||
    (order.detailPerformers?.length && !order.motivationSnapshots?.length && !order.motivationAccruals?.length);
  if (usesServiceProfit) {
    const journal = syncDetailingOrderMotivation(forecastOrder, order, employeeById, schemeById, now, { detailing: true });
    forecastOrder.motivationAccruals = journal?.entries ?? [];
  }
  const expected = sumKopecks(payoutAccruals([forecastOrder], options));
  if (expected > 0) return { amountKopecks: expected, status: 'planned' };
  return { amountKopecks: 0, status: accrued.length ? 'accrued' : 'unconfigured' };
}

export function syncOrderMotivation(order, previous, employeeById, schemeById, now, { enterprise = 'service', detailing = false } = {}) {
  if (enterprise === 'service' && (order.detailPayBasis === detailingTeamPayBasis || order.detailPerformers?.length ||
      previous?.detailPerformers?.length || previous?.detailMotivationScope)) {
    return syncDetailingOrderMotivation(order, previous, employeeById, schemeById, now, { detailing });
  }
  if (order.enterprise !== enterprise) return null;
  const reached = triggersReached(order, enterprise);
  const previouslyReached = triggersReached(previous, enterprise);
  const previousSnapshots = new Map((previous?.motivationSnapshots ?? []).map((snapshot) => [snapshot.trigger, snapshot]));
  const applicableTriggers = orderTriggers.filter((trigger) => previousSnapshots.has(trigger) ||
    (reached.has(trigger) && !previouslyReached.has(trigger)));
  if (!applicableTriggers.length) return null;

  const bases = enterprise === 'wash' ? washOrderBases(order) : orderBases(order);
  const snapshots = applicableTriggers.map((trigger) => {
    const saved = previousSnapshots.get(trigger);
    if (saved && !reached.has(trigger)) return saved;
    const participants = [...(saved?.participants ?? [])];
    const seen = new Set(participants.map(({ employeeId }) => employeeId));
    for (const employeeId of bases.employees) {
      if (!seen.has(employeeId)) participants.push(participant(employeeId, trigger, employeeById, schemeById));
    }
    return { trigger, participants };
  });

  const desired = desiredEntries(order, snapshots, reached, bases);
  const entries = reconcileAccruals(order, previous, desired, now);
  return { snapshots, entries };
}
