import { describe, expect, it } from 'vitest'

import { inSite, projectSite, siteLabel, siteName, siteRoot } from './site'

describe('a project site', () => {
  it('keeps the path of a product that lives under a shared host, with one trailing slash', () => {
    expect(projectSite('https://www.getloopscale.com/loopgtm?x=1#top')).toBe(
      'https://www.getloopscale.com/loopgtm/',
    )
  })

  it('is the origin when the address has no path', () => {
    expect(projectSite('https://acme.dev')).toBe('https://acme.dev/')
  })

  it('refuses an address that is not http(s)', () => {
    expect(() => projectSite('ftp://acme.dev/')).toThrow('http(s)')
  })

  it('finds robots and sitemaps at the root of the host', () => {
    expect(siteRoot('https://www.getloopscale.com/loopgtm/')).toBe('https://www.getloopscale.com/')
  })

  it('holds only the pages under its path, with or without www', () => {
    const site = 'https://www.getloopscale.com/loopgtm/'

    expect(inSite(site, 'https://getloopscale.com/loopgtm/pricing')).toBe(true)
    expect(inSite(site, 'https://www.getloopscale.com/loopgtm')).toBe(true)
    expect(inSite(site, 'https://www.getloopscale.com/loopgtm-old/')).toBe(false)
    expect(inSite(site, 'https://www.getloopscale.com/')).toBe(false)
    expect(inSite('https://www.getloopscale.com/', 'https://www.getloopscale.com/loopgtm/')).toBe(
      true,
    )
  })

  it('reads as the host without www and the path', () => {
    expect(siteLabel('https://www.getloopscale.com/loopgtm/')).toBe('getloopscale.com/loopgtm')
    expect(siteLabel('https://www.acme.dev/')).toBe('acme.dev')
  })

  it('is named by its path when it has one, else by its host', () => {
    expect(siteName('https://www.getloopscale.com/loopgtm/')).toBe('loopgtm')
    expect(siteName('https://www.getloopscale.com/')).toBe('getloopscale')
  })
})
