import { describe, expect, it } from 'vitest'

import { BrowserBusyError, type BrowserService } from './service'
import { withBrowserTurn } from './turn'

function fakeService() {
  const calls: string[] = []
  const service: BrowserService = {
    viewerUrl: '/computer/',
    current: async () => ({ state: 'off' as const }),
    start: async (botId, mode, profile) => {
      calls.push(`start ${botId} ${profile}`)
      return { state: 'on' as const, botId, mode, cdpPort: 9222, startedAt: '', lastUsedAt: '' }
    },
    signedIn: async () => true,
    stop: async () => {
      calls.push('stop')
    },
    touch: async () => {},
    cdpEndpoint: async () => 'http://10.0.0.2:9222',
  }
  return { service, calls }
}

describe('a turn on the bots browser', () => {
  it('refuses a second action of the same bot while the first runs, so neither stops Chrome under the other', async () => {
    const { service, calls } = fakeService()
    let release = () => {}
    const first = withBrowserTurn(service, 'luis', 'x-luis', async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })

    const second = await withBrowserTurn(service, 'luis', 'x-luis', async () => 'acted').catch(
      (e: unknown) => e,
    )
    release()
    await first

    expect(second).toBeInstanceOf(BrowserBusyError)
    expect(calls).toEqual(['start luis x-luis', 'stop'])
  })

  it('gives the turn back after an action that throws', async () => {
    const { service } = fakeService()
    await withBrowserTurn(service, 'luis', 'x-luis', async () => {
      throw new Error('X did not load')
    }).catch(() => undefined)

    const result = await withBrowserTurn(service, 'luis', 'x-luis', async (endpoint) => endpoint)

    expect(result).toBe('http://10.0.0.2:9222')
  })

  it('gives the turn back when the browser service refuses to start Chrome', async () => {
    const { service } = fakeService()
    const start = service.start
    service.start = async () => {
      throw new BrowserBusyError('gauge')
    }
    await withBrowserTurn(service, 'luis', 'x-luis', async () => 'acted').catch(() => undefined)
    service.start = start

    const result = await withBrowserTurn(service, 'luis', 'x-luis', async () => 'acted')

    expect(result).toBe('acted')
  })
})
