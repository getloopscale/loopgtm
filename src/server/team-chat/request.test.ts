import { describe, expect, it } from 'vitest'

import { namedTeammate, readRequest } from './request'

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

describe('a teammate named at the start of a request', () => {
  const team = [
    { handle: 'gauge', name: 'Gauge' },
    { handle: 'quill', name: 'Quill Writer' },
  ]

  it('matches the name followed by a comma, in any case', () => {
    expect(namedTeammate('gauge, how did the week go?', team)).toEqual({
      handle: 'gauge',
      text: 'how did the week go?',
    })
  })

  it('matches a name of two words followed by a colon', () => {
    expect(namedTeammate('Quill Writer: a post on the launch', team)).toEqual({
      handle: 'quill',
      text: 'a post on the launch',
    })
  })

  it('matches the handle with its @', () => {
    expect(namedTeammate('@quill, a post', team)).toEqual({ handle: 'quill', text: 'a post' })
  })

  it('matches nothing when the name is not followed by a comma or a colon', () => {
    expect(namedTeammate('Gauge how did the week go?', team)).toBeNull()
  })

  it('matches nothing when the name is not at the start', () => {
    expect(namedTeammate('Ask Gauge, please', team)).toBeNull()
  })

  it('matches nothing when nothing follows the name', () => {
    expect(namedTeammate('Gauge,', team)).toBeNull()
  })
})
