import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { startDoing, teamDoing } from './doing'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('what the team is doing', () => {
  it('names the kind of tool a bot is running, in its project only', () => {
    const turn = startDoing('p1', 'scout')
    expect(teamDoing('p1')).toEqual({})

    turn.toolStarted('read_news')

    expect(teamDoing('p1')).toEqual({ scout: 'searching' })
    expect(teamDoing('p2')).toEqual({})
    turn.finished()
  })

  it('goes on saying it for as long as the tool runs', () => {
    const turn = startDoing('p1', 'scout')
    turn.toolStarted('browser_open')
    vi.advanceTimersByTime(120_000)

    expect(teamDoing('p1')).toEqual({ scout: 'browsing' })
    turn.finished()
  })

  it('keeps a quick tool on show for a moment, then the bot is only thinking', () => {
    const turn = startDoing('p1', 'scout')
    turn.toolStarted('read_document')
    turn.toolEnded('read_document')
    vi.advanceTimersByTime(3_000)
    expect(teamDoing('p1')).toEqual({ scout: 'reading' })

    vi.advanceTimersByTime(3_000)
    expect(teamDoing('p1')).toEqual({})
    turn.finished()
  })

  it('shows the tool still running when another one ends', () => {
    const turn = startDoing('p1', 'scout')
    turn.toolStarted('read_news')
    turn.toolStarted('read_document')
    turn.toolEnded('read_document')
    vi.advanceTimersByTime(10_000)

    expect(teamDoing('p1')).toEqual({ scout: 'searching' })
    turn.finished()
  })

  it('says nothing for a tool it has no word for', () => {
    const turn = startDoing('p1', 'scout')
    turn.toolStarted('current_time')

    expect(teamDoing('p1')).toEqual({})
    turn.finished()
  })

  it('says nothing once the turn is over, and leaves another turn of the same bot alone', () => {
    const app = startDoing('p1', 'scout')
    const slack = startDoing('p1', 'scout')
    app.toolStarted('read_news')
    slack.toolStarted('write_article')
    app.finished()
    expect(teamDoing('p1')).toEqual({ scout: 'writing' })

    slack.finished()
    expect(teamDoing('p1')).toEqual({})
  })
})
