import { describe, expect, it } from 'vitest'

import { readSummary } from './read-summary'

describe('the line a news read ends with', () => {
  it('names one source in the singular', () => {
    expect(readSummary(1, 196)).toBe('Read 1 source: 196 new stories.')
  })

  it('names one new story in the singular', () => {
    expect(readSummary(3, 1)).toBe('Read 3 sources: 1 new story.')
  })

  it('keeps the plural for none and for many', () => {
    expect(readSummary(2, 0)).toBe('Read 2 sources: 0 new stories.')
  })
})
