export const teamInvitationRoles = Object.freeze({
  manager: 'Управляющий',
  administrator: 'Администратор',
  receptionist: 'Приёмщик',
});

export const companyAssignableRoles = Object.freeze(['owner', ...Object.keys(teamInvitationRoles)]);

export const invitationNameLimit = 120;

export function isCompanyRoleBranchEligible(role, branch) {
  return role !== 'receptionist' || ['service', 'detailing'].includes(branch.enterprise);
}
