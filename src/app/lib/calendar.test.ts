import { describe, expect, it } from 'vitest'

import {
  addDays,
  dayKey,
  fromDayKey,
  fromLocalInput,
  moveToDay,
  periodOf,
  sameDay,
  shiftPeriod,
  startOfWeek,
  toLocalInput,
} from './calendar'

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min)

describe('the weeks of the calendar', () => {
  it('start on Monday, whatever day the date is', () => {
    expect(dayKey(startOfWeek(local(2026, 12, 3, 15)))).toBe('2026-11-30')
    expect(dayKey(startOfWeek(local(2026, 12, 6)))).toBe('2026-11-30')
    expect(dayKey(startOfWeek(local(2026, 12, 7)))).toBe('2026-12-07')
  })

  it('make a week view of seven days, Monday to Sunday', () => {
    const { from, to, days } = periodOf('week', local(2026, 12, 3))
    expect(days.map(dayKey)).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ])
    expect(dayKey(from)).toBe('2026-11-30')
    expect(dayKey(to)).toBe('2026-12-07')
  })

  it('make a month view of every whole week the month touches', () => {
    const { days } = periodOf('month', local(2026, 12, 17))
    expect(dayKey(days[0]!)).toBe('2026-11-30')
    expect(dayKey(days.at(-1)!)).toBe('2027-01-03')
    expect(days).toHaveLength(35)
    expect(days.length % 7).toBe(0)
  })

  it('never ask the server for more than the 62 days it allows', () => {
    for (let month = 0; month < 24; month++) {
      const { from, to } = periodOf('month', new Date(2026, month, 1))
      expect((to.getTime() - from.getTime()) / 86_400_000).toBeLessThanOrEqual(62)
    }
  })

  it('move a period back and forth by a week or a month', () => {
    expect(dayKey(shiftPeriod('week', local(2026, 12, 3), 1))).toBe('2026-12-10')
    expect(dayKey(shiftPeriod('month', local(2026, 12, 31), 1))).toBe('2027-01-01')
    expect(dayKey(shiftPeriod('month', local(2026, 3, 31), -1))).toBe('2026-02-01')
  })
})

describe('days and times', () => {
  it('round trip a day key, and refuse what is not one', () => {
    expect(dayKey(fromDayKey('2026-12-03')!)).toBe('2026-12-03')
    expect(fromDayKey('03/12/2026')).toBeUndefined()
    expect(fromDayKey(null)).toBeUndefined()
  })

  it('move a moment to another day and keep its time of day', () => {
    const moved = moveToDay(local(2026, 12, 3, 9, 30), local(2026, 12, 10))
    expect(moved).toEqual(local(2026, 12, 10, 9, 30))
  })

  it('round trip the value of a datetime-local field in local time', () => {
    expect(toLocalInput(local(2026, 1, 5, 8, 7))).toBe('2026-01-05T08:07')
    expect(fromLocalInput('2026-01-05T08:07')).toEqual(local(2026, 1, 5, 8, 7))
    expect(fromLocalInput('2026-01-05')).toBeUndefined()
  })

  it('tell whether two moments fall on the same local day', () => {
    expect(sameDay(local(2026, 12, 3, 0, 1), local(2026, 12, 3, 23, 59))).toBe(true)
    expect(sameDay(local(2026, 12, 3, 23, 59), addDays(local(2026, 12, 3, 23, 59), 1))).toBe(false)
  })
})
