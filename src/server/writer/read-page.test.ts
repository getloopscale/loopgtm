import { describe, expect, it } from 'vitest'

import { readPageText } from './read-page'

const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', ...headers } })

/** A body that never ends unless the reader stops, like a huge file sent without a length. */
function endless(contentType: string) {
  let sent = 0
  const chunk = new TextEncoder().encode('<p>' + 'x'.repeat(65_536) + '</p>')
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += chunk.length
      controller.enqueue(chunk)
    },
  })
  return { res: new Response(body, { headers: { 'content-type': contentType } }), sent: () => sent }
}

describe('readPageText', () => {
  it('returns the text a reader sees on an HTML page', async () => {
    const text = await readPageText('https://example.com/a', {
      fetch: async () => html('<html><body><h1>Pricing</h1><p>Pro is $20</p></body></html>'),
    })
    expect(text).toBe('Pricing Pro is $20')
  })

  it('skips a PDF or a plain text file without reading it', async () => {
    for (const type of ['application/pdf', 'text/plain']) {
      const page = endless(type)
      expect(
        await readPageText('https://example.com/f', { fetch: async () => page.res }),
      ).toBeNull()
      expect(page.sent()).toBeLessThan(200_000)
    }
  })

  it('skips a page whose declared length is over the limit', async () => {
    const text = await readPageText('https://example.com/big', {
      fetch: async () => html('<p>small</p>', { 'content-length': '50000000' }),
      maxBytes: 1_000_000,
    })
    expect(text).toBeNull()
  })

  it('stops reading a page with no declared length once it passes the limit', async () => {
    const page = endless('text/html')
    const text = await readPageText('https://example.com/stream', {
      fetch: async () => page.res,
      maxBytes: 1_000_000,
    })
    expect(text).toBeNull()
    expect(page.sent()).toBeLessThan(1_500_000)
  })

  it('returns null for an error status', async () => {
    const text = await readPageText('https://example.com/gone', {
      fetch: async () =>
        new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } }),
    })
    expect(text).toBeNull()
  })
})
