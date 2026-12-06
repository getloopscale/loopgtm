import { describe, expect, it } from 'vitest'

import { readRequest } from './request'

describe('a request to the team, once the mention of the bot is gone', () => {
  it('asks for help when nothing is left', () => {
    expect(readRequest('   ', null)).toEqual({ kind: 'help' })
  })

  it('goes to the teammate named first, and keeps the whole text for a name that is no teammate', () => {
    expect(readRequest('  @quill   a post on the launch ', null)).toEqual({
      kind: 'ask',
      text: 'a post on the launch',
      handle: 'quill',
      whole: '@quill a post on the launch',
      replyTo: null,
    })
  })

  it('names nobody when no handle comes first, and carries the message it replies to', () => {
    expect(readRequest('make it shorter', '1712345678.123456')).toEqual({
      kind: 'ask',
      text: 'make it shorter',
      handle: null,
      whole: 'make it shorter',
      replyTo: '1712345678.123456',
    })
  })
})
