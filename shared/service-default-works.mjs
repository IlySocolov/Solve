export function isDefaultWorkService(item) {
  return Boolean(item?.id && (item.kind ?? 'service') === 'service');
}

export function serviceDefaultWorkEntries(services, selectedIds) {
  if (!Array.isArray(selectedIds) || !selectedIds.length) return [];
  const byId = new Map((services ?? []).filter(isDefaultWorkService).map((service) => [service.id, service]));
  return [...new Set(selectedIds)].map((id) => byId.get(id)).filter(Boolean);
}
