import { authFilePath } from 'loopzero-agents/auth'
import { describe, expect, it } from 'vitest'

import { CHATGPT_STORE } from './chatgpt-store'
import { useOwnCredentialHome } from './credential-home'

describe('the credential home', () => {
  it('keeps the ChatGPT credential apart from the one loopfactory uses', () => {
    const env: NodeJS.ProcessEnv = {}
    useOwnCredentialHome(env, '/home/owner')
    expect(authFilePath(CHATGPT_STORE, env)).toBe('/home/owner/.loopgtm/auth.json')
    expect(authFilePath(CHATGPT_STORE, {})).toContain('.loopzero')
  })

  it('keeps a directory the deploy already chose', () => {
    const env: NodeJS.ProcessEnv = { LOOPZERO_AUTH_HOME: '/data/credentials' }
    expect(useOwnCredentialHome(env, '/home/owner')).toBe('/data/credentials')
  })
})
