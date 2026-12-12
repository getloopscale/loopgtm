import { describe, expect, it } from 'vitest'

import { slackCardMessage } from '../slack/cards'
import { cardMessage } from '../telegram/cards'
import { cardBody, meetingLink } from './actions'
import { iceOf } from './rounds'
import { testAction } from './test-kit'

const LINK = meetingLink('https://gtm.example', 'p1', 'm1', 'a1')
const action = testAction()
const body = cardBody({
  action: { ...action, kickoff: { kind: 'task', task: 'seo-audit' }, ice: iceOf(action) },
  metricLabel: 'latest visits',
  baseline: '49',
  target: '60',
  rationale: 'Visits fell to 49 from 70 in a week.',
  link: LINK,
})

const card = {
  id: '6f1c2a4e-0b7d-4c55-9d43-3a1f8e2b9c10',
  agent: 'atlas',
  channel: 'meeting',
  title: 'Run an SEO audit of the pricing page',
  body,
  rationale: 'From the weekly diagnosis meeting led by @gauge',
  projectName: 'LoopScale',
  payload: { meetingId: 'm1', meetingActionId: 'a1', agenda: 'weekly-diagnosis' },
}

describe('a meeting action card in the chat apps', () => {
  it('reads as an action from its meeting on Telegram, with owner, baseline to target and the link', () => {
    const { text } = cardMessage(card)
    expect(text).toMatch(
      /^Action from the weekly diagnosis meeting · LoopScale\nRun an SEO audit of the pricing page\n/,
    )
    expect(text).toContain('Owner: @atlas')
    expect(text).toContain('latest visits, 49 → 60')
    expect(text).toContain(LINK)
  })

  it('reads as an action from its meeting in Slack, which starts only on Publish', () => {
    const { text, blocks } = slackCardMessage(
      { ...card, article: null },
      { sender: 'Gauge', queueUrl: 'https://gtm.example/queue' },
    )
    expect(text).toContain('Action from the weekly diagnosis meeting')
    expect(text).toContain('starts only when you tap Publish')
    const all = JSON.stringify(blocks)
    expect(all).toContain('Owner: @atlas')
    expect(all).toContain('49 → 60')
    expect(all).toContain(LINK)
  })
})
