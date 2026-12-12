const uuid = '[a-f\\d]{8}-[a-f\\d]{4}-[a-f\\d]{4}-[a-f\\d]{4}-[a-f\\d]{12}';

export const WASH_STAFF_ORIGIN = 'https://staff.solveerp.ru';
export const WASH_STAFF_RESOLVE_PATH = '/api/wash-staff/resolve';
export const washStaffPageRoute = new RegExp('^/wash-staff/(' + uuid + ')/?$');
export const washStaffApiRoute = new RegExp('^/api/wash-staff/(' + uuid + ')/(access|manifest\\.webmanifest|login|logout|session|stream|finance|schedule|workplaces)$');
const branchIdPattern = new RegExp('^' + uuid + '$');

export function washStaffBranchCode(branchId) {
  if (!branchIdPattern.test(branchId)) return '';
  return branchId.replaceAll('-', '').slice(0, 12).toUpperCase().match(/.{4}/g).join('-');
}

export function normalizeWashStaffBranchCode(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  const code = value.trim().toLowerCase();
  if (branchIdPattern.test(code)) return code;
  const compact = code.replace(/[\s-]/g, '');
  return /^[a-f\d]{12}$/.test(compact) ? compact.slice(0, 8) + '-' + compact.slice(8) : null;
}

export function washStaffPath(branchId) {
  return '/wash-staff/' + branchId;
}

export function washStaffManifestPath(branchId) {
  return '/api' + washStaffPath(branchId) + '/manifest.webmanifest';
}
