import { describe, expect, it } from 'vitest'

import { browserProfileSchema, profileSite } from './browser-profile'

describe('a shared browser profile', () => {
  it('is named after its site and account', () => {
    expect(browserProfileSchema.safeParse('x-luisgutenberg').success).toBe(true)
    expect(profileSite('x-luisgutenberg')).toBe('x')
    expect(profileSite('linkedin-acme')).toBe('linkedin')
  })

  it('has no site to check when its first word names none', () => {
    expect(profileSite('research')).toBeNull()
    expect(profileSite('xavier-notes')).toBeNull()
  })

  it('refuses a name that could leave the profiles folder', () => {
    for (const name of ['../etc', 'X-Upper', '', 'a/b', '-x', 'x'.repeat(41)]) {
      expect(browserProfileSchema.safeParse(name).success).toBe(false)
    }
  })
})
