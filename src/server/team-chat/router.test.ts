import { describe, expect, it } from 'vitest'

import type { runForResult } from '../models/run'
import { chooseTeammate, NoTeammateError, routerPrompt, routerSchema } from './router'

const team = [
  { handle: 'gauge', name: 'Gauge', role: 'Measures what each channel brought' },
  { handle: 'quill', name: 'Quill', role: 'Writes the posts, replies and articles' },
]

describe('the router', () => {
  it('lists every teammate with what it does', () => {
    const prompt = routerPrompt('telegram', team)
    expect(prompt).toContain('- @gauge (Gauge): Measures what each channel brought')
    expect(prompt).toContain('- @quill (Quill): Writes the posts, replies and articles')
    expect(prompt).toContain('a request from a Telegram group')
  })

  it('accepts only a handle of the team', () => {
    const schema = routerSchema(team)
    expect(schema.safeParse({ handle: 'quill' }).success).toBe(true)
    const wrong = schema.safeParse({ handle: 'atlas' })
    expect(wrong.success).toBe(false)
    expect(JSON.stringify(wrong.error?.issues)).toContain('must be one of: gauge, quill')
  })

  it("answers with the model's pick, booked to the project", async () => {
    let call: Parameters<typeof runForResult>[0] | undefined
    const run = (async (input: Parameters<typeof runForResult>[0]) => {
      call = input
      return { result: { handle: 'gauge' }, model: 'm', cost: 0, costUnknown: false }
    }) as typeof runForResult
    const handle = await chooseTeammate(
      { platform: 'telegram', projectId: 'p1', text: 'how many visits?', team },
      run,
    )
    expect(handle).toBe('gauge')
    expect(call?.ledger).toEqual({ agent: 'telegram-router', projectId: 'p1' })
    expect(call?.message).toBe('how many visits?')
  })

  it('needs no model call for a team of one', async () => {
    const run = (async () => {
      throw new Error('should not run')
    }) as typeof runForResult
    expect(
      await chooseTeammate(
        { platform: 'telegram', projectId: 'p1', text: 'hi', team: [team[0]!] },
        run,
      ),
    ).toBe('gauge')
  })

  it('fails clearly when no teammate is turned on', async () => {
    await expect(
      chooseTeammate({ platform: 'telegram', projectId: 'p1', text: 'hi', team: [] }),
    ).rejects.toBeInstanceOf(NoTeammateError)
  })
})
