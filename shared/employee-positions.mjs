export const employeePositions = Object.freeze(['Управляющий', 'Администратор', 'Мастер-приёмщик', 'Мастер']);

const seniorPayrollPositions = new Set(['управляющий', 'управляющий администратор', 'владелец', 'владелец компании', 'собственник']);

export function isSeniorPayrollPosition(position) {
  return typeof position === 'string' &&
    seniorPayrollPositions.has(position.normalize('NFKC').trim().toLowerCase().replace(/[\s\-‐‑–—]+/g, ' '));
}

export function employeePositionChoices(savedPosition) {
  return savedPosition && !employeePositions.includes(savedPosition)
    ? [...employeePositions, savedPosition]
    : employeePositions;
}
