export function isDetailingDemoBranch(tenant, branch) {
  return tenant?.id === '5df5e668-1b31-4b0c-81f0-29296724f15e' && tenant.slug === 'solve-demo' &&
    branch?.tenantId === tenant.id && branch.id === '471ad4b3-cd0a-4eeb-b711-d679b3035776' &&
    branch.name === 'Детейлинг Демо' && ['service', 'detailing'].includes(branch.enterprise) && branch.status === 'active';
}
