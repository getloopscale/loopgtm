import { describe, expect, it } from 'vitest'

import { auditSite, seoFacts, type AuditFinding } from './audit'

const site = 'https://site.example/'
const html = (head: string, body: string) =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`
const full = (path: string, title: string, extra = '') =>
  html(
    `<title>${title}</title><meta name="description" content="About ${title}"><link rel="canonical" href="${site}${path}">`,
    `<h1>${title}</h1>${extra}`,
  )

const PAGES: Record<string, { status: number; body: string }> = {
  'https://site.example/sitemap.xml': {
    status: 200,
    body: `<urlset><url><loc>${site}</loc></url><url><loc>${site}a</loc></url><url><loc>${site}b</loc></url><url><loc>${site}gone</loc></url></urlset>`,
  },
  'https://site.example/robots.txt': { status: 404, body: '' },
  [site]: {
    status: 200,
    body: full(
      '',
      'Home',
      `<a href="/a">A</a><a href="/hidden#top">Hidden</a><a href="https://other.example/dead">Dead</a><img src="/logo.png"><a href="https://blocked.example/pkg">npm</a><a href="/cdn-cgi/l/email-protection#abc">mail</a>`,
    ),
  },
  [`${site}a`]: { status: 200, body: full('a', 'Same', '<img src="/x.png" alt="">') },
  [`${site}b`]: {
    status: 200,
    body: html('<title>Same</title>', '<h1>One</h1><h1>Two</h1><a href="/a">A</a>'),
  },
  [`${site}gone`]: { status: 404, body: '' },
  [`${site}hidden`]: { status: 200, body: full('hidden', 'Hidden') },
  'https://other.example/dead': { status: 404, body: '' },
  'https://blocked.example/pkg': { status: 403, body: '' },
}

const fetch = async (url: string) => {
  const page = PAGES[url]
  if (!page) throw new Error(`unexpected fetch ${url}`)
  return new Response(page.body, {
    status: page.status,
    headers: { 'content-type': url.endsWith('.xml') ? 'application/xml' : 'text/html' },
  })
}

const kinds = (findings: AuditFinding[], url: string) =>
  findings
    .filter((f) => f.pageUrl === url)
    .map((f) => f.kind)
    .sort()

describe('seoFacts', () => {
  it('reads the title, description, H1s, canonical, images without alt and links of a page', () => {
    const facts = seoFacts(PAGES[site]!.body, site)
    expect(facts).toMatchObject({
      title: 'Home',
      description: 'About Home',
      h1: ['Home'],
      canonical: site,
      imagesMissingAlt: ['https://site.example/logo.png'],
    })
    expect(facts.links).toEqual([
      'https://site.example/a',
      'https://site.example/hidden',
      'https://other.example/dead',
      'https://blocked.example/pkg',
    ])
  })
})

describe('auditSite', () => {
  it('finds each problem on the page it belongs to, with a fix that names what to change', async () => {
    const { findings, pages } = await auditSite({ siteUrl: site, fetch })
    expect(pages).toBe(4)
    expect(kinds(findings, site)).toEqual(['broken_link', 'image_missing_alt', 'outside_sitemap'])
    expect(kinds(findings, `${site}a`)).toEqual(['duplicate_title'])
    expect(kinds(findings, `${site}b`)).toEqual([
      'duplicate_title',
      'missing_canonical',
      'missing_description',
      'multiple_h1',
    ])
    expect(kinds(findings, `${site}gone`)).toEqual(['bad_status'])

    const broken = findings.find((f) => f.kind === 'broken_link')!
    expect(broken.detail).toContain('https://other.example/dead')
    expect(broken.detail).toContain('404')
    expect(broken.fix).toMatch(/https:\/\/other\.example\/dead/)
    const outside = findings.find((f) => f.kind === 'outside_sitemap')!
    expect(outside.detail).toContain('https://site.example/hidden')
    const duplicate = findings.find(
      (f) => f.kind === 'duplicate_title' && f.pageUrl === `${site}a`,
    )!
    expect(duplicate.detail).toContain(`${site}b`)
  })

  it('flags a title or description longer than search results show, with its length', async () => {
    const long = (n: number) => 'x'.repeat(n)
    const pageHtml = (title: string, description: string) =>
      `<html><head><title>${title}</title><meta name="description" content="${description}"><link rel="canonical" href="${site}"></head><body><h1>Home</h1></body></html>`
    const one = (async (url: string) => {
      const u = String(url)
      if (u.endsWith('sitemap.xml'))
        return new Response(`<urlset><url><loc>${site}</loc></url></urlset>`, { status: 200 })
      if (u.endsWith('robots.txt')) return new Response('', { status: 404 })
      return new Response(pageHtml(long(61), long(161)), {
        status: 200,
        headers: { 'content-type': 'text/html' },
      })
    }) as unknown as typeof fetch
    const { findings } = await auditSite({ siteUrl: site, fetch: one })
    expect(kinds(findings, site)).toEqual(['long_description', 'long_title'])
    expect(findings.find((f) => f.kind === 'long_title')!.detail).toContain('61 characters')
    expect(findings.find((f) => f.kind === 'long_description')!.detail).toContain('161 characters')
  })

  it('does not count an image with an empty alt, which marks a decorative image', async () => {
    const { findings } = await auditSite({ siteUrl: site, fetch })
    expect(findings.some((f) => f.pageUrl === `${site}a` && f.kind === 'image_missing_alt')).toBe(
      false,
    )
  })

  it('does not call a link broken when the site only refuses robots, and skips Cloudflare email links', async () => {
    const { findings, linksUnverified } = await auditSite({ siteUrl: site, fetch })
    expect(findings.filter((f) => f.kind === 'broken_link').map((f) => f.detail)).toEqual([
      'The link to https://other.example/dead answers 404.',
    ])
    expect(linksUnverified).toEqual([{ url: 'https://blocked.example/pkg', status: 403 }])
  })
})
