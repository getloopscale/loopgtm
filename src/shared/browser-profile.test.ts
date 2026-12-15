import { describe, expect, it } from 'vitest'

import { browserProfileSchema, profileAccount, profileSite } from './browser-profile'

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

describe('the account of a browser profile', () => {
  it('is the part of the name after the site', () => {
    expect(profileAccount('x-loopscaledevs')).toBe('loopscaledevs')
    expect(profileAccount('linkedin-mariana-martins')).toBe('mariana-martins')
  })
})
