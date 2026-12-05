import { describe, expect, it } from 'vitest'

import { parseFeed } from './feeds'

describe('reading a feed', () => {
  it('reads RSS items with their link, date and text without markup', () => {
    const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title>
      <item><title>First &amp; best</title><link>https://a.example/1</link>
        <pubDate>Fri, 04 Dec 2026 10:00:00 GMT</pubDate>
        <description><![CDATA[<p>Hello <b>world</b></p>]]></description></item>
      <item><title>No link</title></item>
    </channel></rss>`
    expect(parseFeed(xml)).toEqual([
      {
        title: 'First & best',
        url: 'https://a.example/1',
        publishedAt: new Date('2026-12-04T10:00:00Z'),
        summary: 'Hello world',
      },
    ])
  })

  it('reads Atom entries, preferring the alternate link', () => {
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Atom post</title>
      <link rel="self" href="https://a.example/self"/><link rel="alternate" href="https://a.example/post"/>
      <updated>2026-12-03T08:00:00Z</updated><summary>Short</summary></entry></feed>`
    expect(parseFeed(xml)).toEqual([
      {
        title: 'Atom post',
        url: 'https://a.example/post',
        publishedAt: new Date('2026-12-03T08:00:00Z'),
        summary: 'Short',
      },
    ])
  })

  it('says what it got when the document is not a feed', () => {
    expect(() => parseFeed('<html><body>Hi</body></html>')).toThrow(
      'Not an RSS or Atom feed: the document starts with <html>',
    )
  })
})
