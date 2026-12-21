import { describe, expect, it } from 'vitest'

import type { ProjectView } from '../../shared/panel'

import { setupReport } from './setup'

const project: ProjectView = {
  id: 'p',
  name: 'LoopScale',
  siteUrl: 'https://www.getloopscale.com/',
  language: 'en',
  linkedinLanguage: null,
  linkedinPage: null,
  linkedinArticleSummaries: true,
  role: 'owner',
  team: true,
  createdAt: '2026-12-02T00:00:00Z',
}
const connected = { connected: true, login: { status: 'idle' as const } }
const notConnected = { connected: false, login: { status: 'idle' as const } }

describe('setupReport', () => {
  it('is unknown until both the connection and the projects were read', () => {
    expect(setupReport(undefined, [project])).toBeUndefined()
    expect(setupReport(connected, undefined)).toBeUndefined()
  })

  it('is ready with ChatGPT connected and a project', () => {
    expect(setupReport(connected, [project])).toEqual({
      ready: true,
      items: [
        { id: 'chatgpt', status: 'ok' },
        { id: 'project', status: 'ok' },
      ],
    })
  })

  it('names each missing part, ChatGPT first', () => {
    expect(setupReport(notConnected, [])).toEqual({
      ready: false,
      items: [
        { id: 'chatgpt', status: 'missing' },
        { id: 'project', status: 'missing' },
      ],
    })
    expect(setupReport(connected, [])?.ready).toBe(false)
    expect(setupReport(notConnected, [project])?.ready).toBe(false)
  })
})
