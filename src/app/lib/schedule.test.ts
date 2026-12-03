import { describe, expect, it } from 'vitest'

import { cronOf, presetOf, weekdayName } from './schedule'

describe('the schedule presets', () => {
  it('read a stored cron back as the choice that wrote it', () => {
    expect(presetOf(null)).toEqual({ kind: 'manual' })
    expect(presetOf('0 9 * * *')).toEqual({ kind: 'daily', time: '09:00' })
    expect(presetOf('30 18 * * 1-5')).toEqual({ kind: 'weekdays', time: '18:30' })
    expect(presetOf('5 7 * * 1')).toEqual({ kind: 'weekly', day: 1, time: '07:05' })
    expect(presetOf('0 7 * * 7')).toEqual({ kind: 'weekly', day: 0, time: '07:00' })
  })

  it('keep anything else as written, for the advanced field', () => {
    for (const cron of ['0 * * * *', '0 9 1 * *', '*/90 9 * * *', '0 9 * * 1,3', 'nonsense']) {
      expect(presetOf(cron)).toEqual({ kind: 'custom', cron })
    }
  })

  it('write the cron each choice stands for, and nothing for an agent run by hand', () => {
    expect(cronOf({ kind: 'manual' })).toBeNull()
    expect(cronOf({ kind: 'daily', time: '09:00' })).toBe('0 9 * * *')
    expect(cronOf({ kind: 'weekdays', time: '18:30' })).toBe('30 18 * * 1-5')
    expect(cronOf({ kind: 'weekly', day: 0, time: '07:05' })).toBe('5 7 * * 0')
    expect(cronOf({ kind: 'custom', cron: ' 0 */2 * * * ' })).toBe('0 */2 * * *')
  })

  it('go there and back without changing the schedule', () => {
    for (const cron of ['0 9 * * *', '30 18 * * 1-5', '5 7 * * 3']) {
      expect(cronOf(presetOf(cron))).toBe(cron)
    }
  })

  it('name the days of the week as cron counts them, from Sunday', () => {
    expect(weekdayName(0, 'en')).toBe('Sunday')
    expect(weekdayName(1, 'pt-BR')).toBe('segunda-feira')
  })
})
