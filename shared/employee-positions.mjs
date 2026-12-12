export const employeePositions = Object.freeze(['Управляющий', 'Администратор', 'Мастер-приёмщик', 'Мастер']);
const washExecutorPosition = 'Мойщик';

const seniorPayrollPositions = new Set(['управляющий', 'управляющий администратор', 'владелец', 'владелец компании', 'собственник']);

export function isSeniorPayrollPosition(position) {
  return typeof position === 'string' &&
    seniorPayrollPositions.has(position.normalize('NFKC').trim().toLowerCase().replace(/[\s\-‐‑–—]+/g, ' '));
}

export function employeePositionChoices(savedPosition, enterprise = 'service') {
  const executorPosition = enterprise === 'wash' ? washExecutorPosition : 'Мастер';
  return savedPosition && savedPosition !== executorPosition ? [executorPosition, savedPosition] : [executorPosition];
}

export function isEmployeePositionAllowed(position, enterprise) {
  return employeePositions.includes(position) || (enterprise === 'wash' && position === washExecutorPosition);
}
