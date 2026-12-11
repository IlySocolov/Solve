export function companyAccessInput(fields) {
  return {
    email: fields.get('email') ?? undefined,
    role: fields.get('role'),
    status: fields.get('status') ?? undefined,
    branchIds: fields.getAll('branchIds'),
    employeeLinks: Object.fromEntries([...fields].filter(([name, value]) => name.startsWith('employee:') && value)
      .map(([name, value]) => [name.slice('employee:'.length), value])),
  }
}

export function companyMemberAccessInput(form, member, fields = new FormData(form)) {
  const { role, status, branchIds, employeeLinks } = companyAccessInput(fields)
  const newRole = role && role !== member.role ? role : undefined
  const assignmentsChanged = Array.from(form.elements).some((field) => {
    if (field.name === 'branchIds') return field.checked !== Boolean(member.branchIds?.includes(field.value))
    if (!field.name?.startsWith('employee:')) return false
    const employeeId = member.employeeLinks?.[field.name.slice('employee:'.length)] || ''
    const currentValue = Array.from(field.options).some(({ value }) => value === employeeId) ? employeeId : ''
    return field.value !== currentValue
  })
  return {
    status,
    role: newRole,
    ...(newRole || assignmentsChanged ? { branchIds, employeeLinks } : {}),
  }
}
