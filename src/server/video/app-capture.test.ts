import { describe, expect, it } from 'vitest'

import { deniedPhrase, sameApp, tourPages } from './app-capture'

const APP = 'https://app.acme.com/dashboard'
const link = (href: string, text = 'Page') => ({ href, text })

describe('the pages of a signed-in tour', () => {
  it('follows links of the same app, in page order, after the start page', () => {
    const pages = tourPages(
      [
        link('https://app.acme.com/dashboard', 'Home'),
        link('https://app.acme.com/reports', 'Reports'),
        link('https://acme.com/pricing', 'Pricing'),
        link('https://app.acme.com/agents', 'Agents'),
      ],
      APP,
      3,
    )
    expect(pages).toEqual(['https://app.acme.com/reports', 'https://app.acme.com/agents'])
  })

  it('never opens a link that could sign out or change something, since opening is a request', () => {
    const pages = tourPages(
      [
        link('https://app.acme.com/logout', 'Log out'),
        link('https://app.acme.com/session/end', 'Sign out'),
        link('https://app.acme.com/items/4/delete', 'Remove'),
        link('https://app.acme.com/billing', 'Billing'),
        link('https://app.acme.com/unsubscribe?u=1', 'Unsubscribe'),
        link('https://app.acme.com/export.csv', 'Export'),
        link('https://app.acme.com/reports', 'Reports'),
      ],
      APP,
      5,
    )
    expect(pages).toEqual(['https://app.acme.com/reports'])
  })

  it('opens each page once and stops at the most it may take', () => {
    const pages = tourPages(
      [
        link('https://app.acme.com/a#top'),
        link('https://app.acme.com/a'),
        link('https://app.acme.com/b'),
        link('https://app.acme.com/c'),
      ],
      APP,
      2,
    )
    expect(pages).toEqual(['https://app.acme.com/a', 'https://app.acme.com/b'])
  })

  it('ignores links that are not web pages', () => {
    const pages = tourPages(
      [link('mailto:help@acme.com'), link('javascript:void(0)'), link('http://app.acme.com/x')],
      APP,
      3,
    )
    expect(pages).toEqual([])
  })
})

describe('the labels a video never shows', () => {
  it('finds a label that says the data on screen is not real', () => {
    expect(deniedPhrase('Revenue | An example request with made-up data | Runs')).toBe(
      'made-up data',
    )
    expect(deniedPhrase('Painel com dados de exemplo')).toBe('dados de exemplo')
    expect(deniedPhrase('SAMPLE DATA')).toBe('sample data')
  })

  it('lets ordinary words through, such as an example address in a form', () => {
    expect(deniedPhrase('Email you@example.com | For example, a refund')).toBeNull()
  })
})

describe('where the browser landed', () => {
  it('is the same app after a redirect that only adds or drops www', () => {
    expect(sameApp('https://acme.com/', 'https://www.acme.com/')).toBe(true)
    expect(sameApp('https://www.acme.com/a', 'https://acme.com/b')).toBe(true)
  })

  it('is somewhere else after a redirect to another host, such as a sign-in service', () => {
    expect(sameApp('https://app.acme.com/', 'https://auth.acme.com/login')).toBe(false)
    expect(sameApp('https://app.acme.com/', 'https://acme.us.auth0.com/u/login')).toBe(false)
    expect(sameApp('https://app.acme.com/', 'http://app.acme.com/')).toBe(false)
  })
})
