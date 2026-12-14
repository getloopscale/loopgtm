import { describe, expect, it } from 'vitest'

import { chromeArgs, startPage } from './chrome-args.mjs'

describe('the arguments Chrome starts with', () => {
  it('opens the page it was asked for, as its last argument', () => {
    const args = chromeArgs({
      profile: '/profiles/app-x',
      mode: 'login',
      url: 'https://app.x.test/',
    })
    expect(args.at(-1)).toBe('https://app.x.test/')
  })

  it('opens no debugging port in login mode, so no script can drive the sign-in', () => {
    const args = chromeArgs({ profile: '/profiles/app-x', mode: 'login', url: undefined })
    expect(args.some((a) => a.startsWith('--remote-debugging-port'))).toBe(false)
  })

  it('opens the debugging port in agent mode', () => {
    const args = chromeArgs({
      profile: '/profiles/bot',
      mode: 'agent',
      url: undefined,
      cdpPort: 9222,
    })
    expect(args).toContain('--remote-debugging-port=9222')
  })
})

describe('the page a session asks to open', () => {
  it('takes an http or https address', () => {
    expect(startPage('https://app.x.test/')).toBe('https://app.x.test/')
    expect(startPage(undefined)).toBeUndefined()
  })

  it('refuses anything else, which Chrome would read as a flag or a local file', () => {
    expect(() => startPage('--remote-debugging-port=9222')).toThrow(/http or https/)
    expect(() => startPage('file:///etc/passwd')).toThrow(/http or https/)
    expect(() => startPage(42)).toThrow(/http or https/)
  })
})
