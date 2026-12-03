import { describe, expect, it } from 'vitest'

import { DOCUMENT_KINDS as SERVER_KINDS } from '../server/strategy/kinds'

import { DOCUMENT_KINDS } from './panel'

describe('the document kinds the interface knows', () => {
  it('are the server kinds, in the same order', () => {
    expect([...DOCUMENT_KINDS]).toEqual(SERVER_KINDS.map((k) => k.kind))
  })
})
