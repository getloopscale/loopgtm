import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { modalStudio, StudioError } from './studio'
import {
  forgetModalToken,
  modalTokenSchema,
  saveModalToken,
  storedModalToken,
  studioConnection,
} from './studio-token'

const token = { tokenId: 'ak-abc123', tokenSecret: 'as-def456' }
let env: Record<string, string>
beforeEach(() => {
  env = { LOOPZERO_AUTH_HOME: mkdtempSync(join(tmpdir(), 'studio-token-')) }
})
afterEach(() => rmSync(env.LOOPZERO_AUTH_HOME!, { recursive: true, force: true }))

describe('the studio Modal token', () => {
  it('is stored once Modal accepts it', async () => {
    const verify = vi.fn(async () => {})
    await saveModalToken(token, env, verify)
    expect(verify).toHaveBeenCalledWith(token)
    expect(storedModalToken(env)).toEqual(token)
    expect(studioConnection(env)).toEqual({ source: 'setup' })
  })

  it('is not stored when Modal refuses it', async () => {
    const verify = vi.fn(async () => {
      throw new StudioError('Modal refused the token')
    })
    await expect(saveModalToken(token, env, verify)).rejects.toThrow('Modal refused the token')
    expect(storedModalToken(env)).toBeUndefined()
    expect(studioConnection(env)).toEqual({ source: null })
  })

  it('is gone after it is forgotten', async () => {
    await saveModalToken(token, env, async () => {})
    forgetModalToken(env)
    expect(storedModalToken(env)).toBeUndefined()
  })

  it('reports the environment as the source when the instance turns the studio on there', () => {
    expect(studioConnection({ ...env, LOOPGTM_STUDIO: 'modal' })).toEqual({
      source: 'environment',
    })
  })

  it('rejects a value that is not a Modal token', () => {
    expect(modalTokenSchema.safeParse({ tokenId: 'as-x', tokenSecret: 'as-y' }).success).toBe(false)
    expect(modalTokenSchema.safeParse({ tokenId: 'ak-x', tokenSecret: 'ak-y' }).success).toBe(false)
  })
})

describe('modalStudio with a stored token', () => {
  it('turns the studio on', async () => {
    await saveModalToken(token, env, async () => {})
    expect('make' in modalStudio(env)).toBe(true)
  })

  it('is off and points to Setup without a token', () => {
    expect(modalStudio(env)).toEqual({
      off: 'The studio is off: connect Modal on the Setup page',
    })
  })
})
