export const detailingDefectZoneLabels = {
  front: 'Перед', left: 'Левый бок', top: 'Вид сверху', right: 'Правый бок', rear: 'Зад',
};
export const detailingDefectTypeLabels = {
  scratch: 'Царапина', chip: 'Скол', dent: 'Вмятина', scuff: 'Потёртость', crack: 'Трещина', other: 'Другое',
};
export const detailingDefectLimits = { defects: 100, noteLength: 800, photos: 10 };
export const detailingPhotoAngles = ['Весь автомобиль', 'Спереди', 'Сзади', 'Левый борт', 'Правый борт', 'Салон', 'Багажник'];
export const detailingTeamPayBasis = 'team_services';

const identifier = (value) => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const coordinate = (value) => Number.isFinite(value) && value >= 0 && value <= 100;

export function detailingGeneralPhotos(photos, defects = []) {
  const linked = new Set(defects.flatMap(({ photoIds = [] }) => photoIds));
  return photos.filter(({ id, stage, name }) => stage === 'intake' && !linked.has(id) && !name?.startsWith('Дефект — '));
}

export function withoutDetailingPhoto(defects, photoId) {
  if (!defects?.some(({ photoIds }) => photoIds?.includes(photoId))) return defects;
  return defects.map((defect) => defect.photoIds?.includes(photoId)
    ? { ...defect, photoIds: defect.photoIds.filter((id) => id !== photoId) } : defect);
}

export function detailingClientIssue(data) {
  if (!data.clientName?.trim()) return { field: 'clientName', message: 'Укажите имя клиента.' };
  const phone = data.phone ?? '';
  const digits = phone.replace(/\D/g, '');
  const minimum = /^\s*\+\s*7/.test(phone) ? 11 : 10;
  if (digits.length < minimum) return { field: 'phone', message: 'Введите телефон клиента полностью.' };
  return null;
}

export function detailingIntakeIssue(data, { clientOnly = false, requirePlate = true, photos } = {}) {
  if ((requirePlate || data.plate?.trim()) && !/[\p{L}\p{N}]/u.test(data.plate ?? '')) {
    return { field: 'plate', message: 'Укажите госномер автомобиля.' };
  }
  if (!data.vehicle?.trim()) return { field: 'vehicle', message: 'Укажите марку и модель.' };
  const clientIssue = detailingClientIssue(data);
  if (clientIssue || clientOnly) return clientIssue;
  if (!data.detailDefects?.length && !data.inspection?.trim()) {
    return { field: 'detailDefects', message: 'Отметьте дефекты на схеме или укажите результат осмотра.' };
  }
  if (photos !== undefined && !detailingGeneralPhotos(photos, data.detailDefects).length) {
    return { field: 'intakePhotos', message: 'Добавьте хотя бы одну общую фотографию автомобиля.' };
  }
  if (!data.items?.some(({ kind, approval }) => (!kind || kind === 'service') && (!approval || approval === 'approved'))) {
    return { field: 'items', message: 'Добавьте хотя бы одну согласованную услугу.' };
  }
  return null;
}

export function effectiveDetailingMotivation(employee, staffGroups = [], { ownServices = true } = {}) {
  const scheme = staffGroups.find(({ id }) => id === employee?.motivationId);
  const compensation = scheme?.compensation ?? employee?.compensation;
  const { amount, type } = compensation ?? {};
  const fallback = type === 'percent' ? [{ id: 'legacy-order', type, amount, basis: 'order', trigger: 'delivered' }]
    : type === 'salary' || type === 'fixed' ? [{ id: 'legacy-month', type: 'fixed', amount, basis: 'month', trigger: 'month_end' }] : [];
  const rules = scheme?.rules?.length ? scheme.rules : fallback;
  if (!ownServices) return rules;
  return rules.flatMap((rule) => {
    if (rule.basis === 'order') return [{ ...rule, basis: 'work' }];
    return rule.basis === 'work' || rule.basis === 'month' ? [rule] : [];
  });
}

export function detailingPercentageRules(employee, staffGroups, snapshots = [], { team = false } = {}) {
  const frozen = new Map(snapshots.flatMap(({ trigger, participants }) => {
    const saved = participants.find(({ employeeId }) => employeeId === employee?.id);
    return saved ? [[trigger, saved.rules]] : [];
  }));
  const savedRules = [...frozen.values()].flat();
  const savedIds = new Set(team ? savedRules.map(({ id }) => id) : []);
  const remaining = effectiveDetailingMotivation(employee, staffGroups)
    .filter(({ id, trigger }) => !frozen.has(trigger) && !savedIds.has(id));
  return [...remaining, ...savedRules].filter(({ type, basis }) =>
    type === 'percent' && (basis === 'work' || basis === 'order'));
}

export function detailingTeamShare(performers, employees, staffGroups, snapshots) {
  const people = new Map(employees.map((employee) => [employee.id, employee]));
  return performers.reduce((sum, { employeeId, percent, payMode, rateOverrides }) => {
    if (payMode !== 'motivation') return sum + Math.round((Number(percent) || 0) * 100);
    const rules = detailingPercentageRules(people.get(employeeId), staffGroups, snapshots, { team: true });
    return sum + rules.reduce((subtotal, { id, amount }) =>
      subtotal + Math.round((Number(rateOverrides?.[id] ?? amount) || 0) * 100), 0);
  }, 0) / 100;
}

export function readDetailingDefects(value) {
  if (!Array.isArray(value) || value.length > detailingDefectLimits.defects) return null;
  const defects = [];
  const ids = new Set();
  for (const defect of value) {
    if (!defect || typeof defect !== 'object' || Array.isArray(defect)) return null;
    const { id, zone, x, y, type, note = '', photoIds = [] } = defect;
    if (!identifier(id) || ids.has(id) || typeof zone !== 'string' || !Object.hasOwn(detailingDefectZoneLabels, zone) ||
      !coordinate(x) || !coordinate(y) || typeof type !== 'string' || !Object.hasOwn(detailingDefectTypeLabels, type) ||
      typeof note !== 'string' || note.length > detailingDefectLimits.noteLength || note.includes('\0') ||
      !Array.isArray(photoIds) || photoIds.length > detailingDefectLimits.photos ||
      photoIds.some((photoId) => !identifier(photoId)) || new Set(photoIds).size !== photoIds.length) return null;
    ids.add(id);
    defects.push({ id, zone, x, y, type, note: note.trim(), photoIds });
  }
  return defects;
}

export function readDetailingPerformers(value) {
  if (!Array.isArray(value) || value.length > 100) return null;
  const performers = [];
  const ids = new Set();
  for (const performer of value) {
    if (!performer || typeof performer !== 'object' || Array.isArray(performer)) return null;
    const { employeeId, percent, payMode, rateOverrides } = performer;
    if (!identifier(employeeId) || ids.has(employeeId) ||
      (payMode !== undefined && (payMode !== 'motivation' || percent !== 0)) ||
      !Number.isFinite(percent) || percent < 0 || percent > 100) return null;
    const hundredths = Math.round(percent * 100);
    if (hundredths / 100 !== percent) return null;
    let rates;
    if (rateOverrides !== undefined) {
      if (payMode !== 'motivation' || !rateOverrides || typeof rateOverrides !== 'object' || Array.isArray(rateOverrides)) return null;
      const entries = Object.entries(rateOverrides);
      if (entries.length > 50 || entries.some(([rule, amount]) => !identifier(rule) ||
        !Number.isFinite(amount) || amount < 0 || amount > 100 || Math.round(amount * 100) / 100 !== amount)) return null;
      rates = Object.fromEntries(entries.sort(([first], [second]) => first.localeCompare(second)));
    }
    ids.add(employeeId);
    performers.push({ employeeId, percent, ...(payMode && { payMode }), ...(rates && { rateOverrides: rates }) });
  }
  return performers;
}

export function supportsVehicleInspection(enterprise) {
  return enterprise === 'service' || enterprise === 'detailing';
}
