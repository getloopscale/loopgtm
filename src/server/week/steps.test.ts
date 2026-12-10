import { describe, expect, it } from 'vitest'

import { AGENTS } from '../automations/agents'
import { PRESET_BOTS } from '../bots/presets'
import { WEEK_STEP_BOT, WEEK_STEP_KEYS } from '../../shared/week'

describe('the steps of a week', () => {
  it('are agents an automation can run, so each step calls real work', () => {
    for (const key of WEEK_STEP_KEYS) expect(AGENTS[key], key).toBeDefined()
  })

  it('are shown with preset bots of the team', () => {
    const handles = PRESET_BOTS.map((b) => b.handle)
    for (const key of WEEK_STEP_KEYS) expect(handles, key).toContain(WEEK_STEP_BOT[key])
  })
})
