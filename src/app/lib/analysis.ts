import type { Cell, Column, MetricResult, Row } from '../../shared/analysis'

/** A cell as CSV text: raw numbers, so a spreadsheet reads them as numbers. */
function csvCell(value: Cell): string {
  if (value === null) return ''
  const text = String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** A result as CSV: a header of column keys, then one line per row, numbers unformatted. */
export function resultCsv(result: Pick<MetricResult, 'columns' | 'rows'>): string {
  const keys = result.columns.map((c) => c.key)
  return [
    keys.join(','),
    ...result.rows.map((row) => keys.map((k) => csvCell(row[k] ?? null)).join(',')),
  ].join('\n')
}

/** Rows sorted by one column; empty cells always last, whichever the direction. */
export function sortRows(rows: readonly Row[], column: Column, direction: 'asc' | 'desc'): Row[] {
  const sign = direction === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = a[column.key] ?? null
    const y = b[column.key] ?? null
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign
    return String(x).localeCompare(String(y)) * sign
  })
}
