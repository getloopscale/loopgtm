import { describe, expect, it } from 'vitest'

import { AGENTS } from '../automations/agents'
import { PRESET_BOTS } from '../bots/presets'
import { WEEK_STEP_BOT, WEEK_STEP_KEYS } from '../../shared/week'
import { weekGeo, weekGeoTask } from './geo'
import { weekMeetingTask } from './meeting'
import { WEEK_TASKS } from './run'

describe('the steps of a week', () => {
  it('are agents an automation can run, so each step calls real work, besides the meeting', () => {
    for (const key of WEEK_STEP_KEYS.filter((k) => k !== 'meeting')) {
      expect(AGENTS[key], key).toBeDefined()
    }
  })

  it('end with the meeting, led by @gauge, so it reads the fresh crawl, GEO and audit', () => {
    expect(WEEK_STEP_KEYS.at(-1)).toBe('meeting')
    expect(WEEK_STEP_BOT.meeting).toBe('gauge')
  })

  it('are shown with preset bots of the team', () => {
    const handles = PRESET_BOTS.map((b) => b.handle)
    for (const key of WEEK_STEP_KEYS) expect(handles, key).toContain(WEEK_STEP_BOT[key])
  })

  it('runs each step after the ones whose output it reads', () => {
    const at = (key: (typeof WEEK_STEP_KEYS)[number]) => WEEK_STEP_KEYS.indexOf(key)
    // The strategy writes from the crawled pages; the news, GEO questions and posts read the strategy.
    expect(at('crawler')).toBeLessThan(at('strategy'))
    for (const reader of ['news', 'geo', 'x', 'linkedin', 'writer'] as const) {
      expect(at('strategy'), reader).toBeLessThan(at(reader))
    }
  })
})

describe('the tasks a week runs', () => {
  it('use the GEO step of the week, which adds buyer questions first', () => {
    expect(WEEK_TASKS.geo).toBe(weekGeoTask)
  })

  it('use the meeting step of the week, which queues a meeting and does not wait for it', () => {
    expect(WEEK_TASKS.meeting).toBe(weekMeetingTask)
  })

  it('use the automation agent for every other step', () => {
    for (const key of WEEK_STEP_KEYS.filter((k) => k !== 'geo' && k !== 'meeting')) {
      expect(WEEK_TASKS[key], key).toBe(AGENTS[key]!.run)
    }
  })
})

describe('the GEO step of a week', () => {
  const ctx = {
    db: null,
    signal: new AbortController().signal,
    extendLease: async () => {},
  }

  it('adds the suggested buyer questions when the project has none, then asks them', async () => {
    const added: string[][] = []
    const result = await weekGeo('p1', ctx, {
      countQuestions: async () => 0,
      suggest: async () => ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7'],
      add: async (_db, _id, prompts) => {
        added.push(prompts)
      },
      run: async () => 'Asked 5 questions.',
    })
    expect(added).toEqual([['q1', 'q2', 'q3', 'q4', 'q5']])
    expect(result).toBe('Added 5 buyer questions. Asked 5 questions.')
  })

  it('keeps the questions the owner already tracks', async () => {
    let suggested = false
    const result = await weekGeo('p1', ctx, {
      countQuestions: async () => 3,
      suggest: async () => {
        suggested = true
        return []
      },
      add: async () => {},
      run: async () => 'Asked 3 questions.',
    })
    expect(suggested).toBe(false)
    expect(result).toBe('Asked 3 questions.')
  })
})
