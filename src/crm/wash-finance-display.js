export function washFinanceValueStyle(...values) {
  const widths = values.map(value => {
    const spaces = value.match(/\s/g)?.length ?? 0
    // Leave room for the fallback font while Jura loads.
    return (value.length - spaces) * .72 + spaces * .35
  })
  return { '--wash-finance-value-width': Math.max(1, ...widths) }
}
