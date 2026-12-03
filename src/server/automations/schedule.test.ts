import { describe, expect, it } from 'vitest'

import { dueFire, validateSchedule } from './schedule'

describe('dueFire', () => {
  const since = new Date('2026-12-03T08:00:00Z')

  it('returns the latest fire time after the last check, or null when none came', () => {
    expect(dueFire('0 9 * * *', 'UTC', since, new Date('2026-12-03T09:00:30Z'))).toEqual(
      new Date('2026-12-03T09:00:00Z'),
    )
    expect(dueFire('0 9 * * *', 'UTC', since, new Date('2026-12-03T08:59:00Z'))).toBeNull()
  })

  it('runs once for several missed fire times, at the latest one', () => {
    expect(dueFire('*/10 * * * *', 'UTC', since, new Date('2026-12-03T08:35:00Z'))).toEqual(
      new Date('2026-12-03T08:30:00Z'),
    )
  })

  it('reads the schedule in the automation time zone', () => {
    // 9:00 in Sao Paulo is 12:00 UTC.
    expect(
      dueFire('0 9 * * *', 'America/Sao_Paulo', since, new Date('2026-12-03T12:00:10Z')),
    ).toEqual(new Date('2026-12-03T12:00:00Z'))
    expect(
      dueFire('0 9 * * *', 'America/Sao_Paulo', since, new Date('2026-12-03T09:30:00Z')),
    ).toBeNull()
  })

  it('does not fire again for the time it already fired', () => {
    const fired = new Date('2026-12-03T09:00:00Z')
    expect(dueFire('0 9 * * *', 'UTC', fired, new Date('2026-12-03T09:00:40Z'))).toBeNull()
  })
})

describe('validateSchedule', () => {
  it('accepts a five field cron and a known time zone, and names what is wrong otherwise', () => {
    expect(validateSchedule('0 9 * * 1-5', 'UTC')).toBeNull()
    expect(validateSchedule('every day', 'UTC')).toMatch(/schedule/)
    expect(validateSchedule('0 9 * * *', 'Mars/Base')).toMatch(/time zone/)
  })

  it('refuses a schedule that fires more than once an hour, which would only burn model calls', () => {
    expect(validateSchedule('*/5 * * * *', 'UTC')).toMatch(/once an hour/)
  })
})
