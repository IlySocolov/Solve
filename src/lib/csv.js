/** Builds a CSV from rows of cells and hands it to the browser as a download. */
export function downloadCsv(filename, rows, { delimiter = ',', bom = false } = {}) {
  const cell = (v) => {
    const value = String(v ?? '')
    const safe = typeof v === 'string' && /^[=+\-@]/.test(value.replaceAll('\0', '').trimStart()) ? `'${value}` : value
    return /["\r\n]/.test(safe) || safe.includes(delimiter) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  const csv = rows.map((r) => r.map(cell).join(delimiter)).join('\r\n')
  const url = URL.createObjectURL(new Blob([bom ? '\uFEFF' : '', csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}
