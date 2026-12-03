import { describe, expect, it } from 'vitest'

import { dateTime, pathOf, shortDateTime, timeOfDay } from './format'

describe('pathOf', () => {
  it('keeps the path and the query of a page, and / for the home page', () => {
    expect(pathOf('https://www.getloopscale.com/')).toBe('/')
    expect(pathOf('https://www.getloopscale.com/pt/blog?x=1')).toBe('/pt/blog?x=1')
  })

  it('shows an address it cannot read as it is', () => {
    expect(pathOf('not a url')).toBe('not a url')
  })
})

describe('dateTime', () => {
  it('writes the moment in the language of the owner', () => {
    const iso = '2026-12-02T15:04:00Z'
    const en = dateTime(iso, 'en')
    const pt = dateTime(iso, 'pt-BR')
    expect(en).toMatch(/2026/)
    expect(en).toMatch(/Dec/)
    expect(pt).toMatch(/dez/)
    expect(pt).not.toBe(en)
  })
})

describe('timeOfDay', () => {
  it('writes only the hour and the minute, in the language of the owner', () => {
    const at = new Date(2026, 11, 3, 9, 5)
    expect(timeOfDay(at, 'pt-BR')).toBe('09:05')
    expect(timeOfDay(at, 'en')).toMatch(/^09:05\s?AM$/)
  })
})

describe('a moment in few characters', () => {
  it('is the short date and the time of day, in the language asked', () => {
    const iso = new Date(2026, 11, 3, 8, 39).toISOString()
    expect(shortDateTime(iso, 'pt-BR')).toBe('03/12/2026, 08:39')
    expect(shortDateTime(iso, 'en')).toBe('12/3/26, 8:39 AM')
  })
})
