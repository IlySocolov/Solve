import { readDetailingDefects, readDetailingPerformers } from './detailing-intake.mjs';
import { readServiceInspectionChecklistResults } from './service-inspection-checklist.mjs';

const textFields = [
  'plate', 'vin', 'vehicle', 'vehicleCategoryId', 'clientName', 'organizationId', 'ownerId', 'issuerCompanyId',
  'phone', 'notes', 'clientNote', 'bayId', 'employeeId', 'status', 'scheduledAt', 'promisedAt', 'readinessMode', 'inspection',
  'intakeEquipment', 'diagnosis', 'urgentRecommendations', 'recommendations', 'waitReason', 'discountMode', 'detailPayBasis',
];
const valueFields = ['productionYear', 'mileage', 'pieceworkCost', 'contractorCost', 'discount'];
const itemTextFields = [
  'kind', 'partName', 'employeeId', 'serviceId', 'bodyPartId', 'stockProductId', 'stockUnit',
  'stockWarehouseId', 'supplier', 'supplierId', 'procurementEta', 'procurementStatus', 'approval', 'approvalPhotoId',
  'approvalReason', 'approvedBy', 'approvedAt', 'decisionBy', 'decisionAt',
];
const itemValueFields = ['price', 'duration', 'quantity', 'costPrice', 'pieceworkAccrued'];
const object = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const text = (value) => typeof value === 'string' && value.length <= 20_000 && !value.includes('\0');
const optionalText = (value) => value === null || text(value);
const scalar = (value) => value === null || Number.isFinite(value) || (text(value) && value.length <= 64);
const itemRules = [[['id', 'name'], text], [itemTextFields, optionalText],
  [itemValueFields, scalar], [['repeatable'], (value) => typeof value === 'boolean']];
const formRules = [[textFields, text], [valueFields, scalar]];

function read(source, rules, strict) {
  const result = {};
  for (const [fields, valid] of rules) {
    for (const key of fields) {
      if (!Object.hasOwn(source, key)) continue;
      if (valid(source[key])) result[key] = source[key];
      else if (strict) return null;
    }
  }
  return result;
}

export function normalizeOrderDraft(source, { strict = false } = {}) {
  if (!object(source)) return strict ? null : {};
  const result = read(source, formRules, strict);
  if (!result) return null;
  for (const [field, normalize] of [
    ['detailDefects', readDetailingDefects],
    ['detailPerformers', readDetailingPerformers],
    ['inspectionChecklist', readServiceInspectionChecklistResults],
  ]) {
    if (!Object.hasOwn(source, field)) continue;
    const entries = normalize(source[field]);
    if (entries) result[field] = entries;
    else if (strict) return null;
  }
  if (!Object.hasOwn(source, 'items')) return result;
  if (!Array.isArray(source.items)) return strict ? null : result;
  if (strict && source.items.length > 100) return null;
  const items = source.items.slice(0, 100).map((item) => object(item) ? read(item, itemRules, strict) : null);
  if (strict && items.includes(null)) return null;
  result.items = items.filter(Boolean);
  return result;
}
