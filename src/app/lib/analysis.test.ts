import { describe, expect, it } from 'vitest'

import type { Column } from '../../shared/analysis'
import { resultCsv, sortRows } from './analysis'

const columns: Column[] = [
  { key: 'week', label: 'Week', role: 'dimension', unit: 'date' },
  { key: 'source', label: 'Source', role: 'dimension', unit: 'text' },
  { key: 'visits', label: 'Visits', role: 'measure', unit: 'count' },
]

describe('a result as CSV', () => {
  it('has the column keys, raw numbers, and quotes text that holds a comma', () => {
    const csv = resultCsv({
      columns,
      rows: [
        { week: '2026-11-30', source: 'x, organic', visits: 1205 },
        { week: '2026-12-07', source: 'direct', visits: null },
      ],
    })
    expect(csv).toBe('week,source,visits\n2026-11-30,"x, organic",1205\n2026-12-07,direct,')
  })
})

describe('sorting the rows of a table', () => {
  const rows = [
    { week: 'a', source: 'b', visits: 10 },
    { week: 'b', source: 'a', visits: null },
    { week: 'c', source: 'c', visits: 30 },
  ]

  it('orders by a number either way, with empty cells last', () => {
    expect(sortRows(rows, columns[2]!, 'desc').map((r) => r.visits)).toEqual([30, 10, null])
    expect(sortRows(rows, columns[2]!, 'asc').map((r) => r.visits)).toEqual([10, 30, null])
  })

  it('orders by text', () => {
    expect(sortRows(rows, columns[1]!, 'asc').map((r) => r.source)).toEqual(['a', 'b', 'c'])
  })
})
