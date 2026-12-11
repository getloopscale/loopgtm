import { describe, expect, it } from 'vitest'

import { chromeTime, signedIn } from './sign-in.mjs'

const now = new Date('2026-12-11T12:00:00Z')
const later = chromeTime(new Date('2027-06-01T00:00:00Z'))
const before = chromeTime(new Date('2026-12-01T00:00:00Z'))

describe('reading a sign-in from a Chrome profile', () => {
  it('finds an X sign-in while its cookie has not expired', () => {
    expect(
      signedIn([{ host_key: '.x.com', name: 'auth_token', expires_utc: later }], 'x', now),
    ).toBe(true)
  })

  it('takes an expired or missing sign-in cookie as signed out', () => {
    expect(
      signedIn([{ host_key: '.x.com', name: 'auth_token', expires_utc: before }], 'x', now),
    ).toBe(false)
    expect(signedIn([{ host_key: '.x.com', name: 'guest_id', expires_utc: later }], 'x', now)).toBe(
      false,
    )
  })

  it('does not take another site cookie of the same name', () => {
    expect(
      signedIn([{ host_key: '.example.com', name: 'auth_token', expires_utc: later }], 'x', now),
    ).toBe(false)
  })
})
