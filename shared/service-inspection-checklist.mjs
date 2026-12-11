export const inspectionChecklistLimits = Object.freeze({ items: 20, results: 100, label: 100, note: 500 });

export const defaultServiceInspectionChecklistItems = Object.freeze([]);

export const inspectionChecklistStatusLabels = Object.freeze({
  ok: 'Исправно',
  issue: 'Есть замечание',
});

function readRows(value, limit, normalize) {
  if (!Array.isArray(value) || value.length > limit) return null;
  const rows = new Map();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        typeof entry.id !== 'string' || !/^[\w-]{1,80}$/.test(entry.id) || rows.has(entry.id) ||
        typeof entry.label !== 'string' || !entry.label.trim() || entry.label.length > inspectionChecklistLimits.label ||
        /[\r\n]/.test(entry.label) || entry.label.includes('\0')) return null;
    const row = normalize(entry, { id: entry.id, label: entry.label.trim() });
    if (!row) return null;
    rows.set(row.id, row);
  }
  return [...rows.values()];
}

export function readServiceInspectionChecklistItems(value) {
  const rows = readRows(value, inspectionChecklistLimits.items, (_, row) => row);
  if (!rows || new Set(rows.map(({ label }) => label.toLocaleLowerCase('ru'))).size !== rows.length) return null;
  return rows;
}

export function readServiceInspectionChecklistResults(value) {
  return readRows(value, inspectionChecklistLimits.results, (entry, row) => {
    if (typeof entry.status !== 'string' || !Object.hasOwn(inspectionChecklistStatusLabels, entry.status) || typeof entry.note !== 'string' ||
        entry.note.length > inspectionChecklistLimits.note || entry.note.includes('\0')) return null;
    return { ...row, status: entry.status, note: entry.status === 'issue' ? entry.note : '' };
  });
}

export function orderInspectionChecklistRows(template, checklist) {
  const rows = new Map(template.map((item) => [item.id, item]));
  for (const item of checklist) rows.set(item.id, item);
  return [...rows.values()];
}

export function updateInspectionChecklist(checklist, item, result) {
  if (!result) return checklist.filter(({ id }) => id !== item.id);
  const row = { id: item.id, label: item.label, status: result.status, note: result.status === 'issue' ? result.note : '' };
  return checklist.some(({ id }) => id === item.id)
    ? checklist.map((current) => current.id === item.id ? row : current)
    : [...checklist, row];
}

export function inspectionChecklistPhotoName(label, fileName) {
  const subject = Array.from(label, (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 || '/\\:'.includes(character) ? '_' : character;
  }).join('');
  return `${subject} — ${fileName.slice(-(177 - subject.length))}`;
}
