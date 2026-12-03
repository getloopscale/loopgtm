import { extractPage } from '../crawl/extract'

/**
 * A search result can be a 40 MB PDF or a word list of two million lines. Read whole and parsed,
 * one of those ran the server out of heap, so the writer reads HTML only and stops at this size.
 */
export const MAX_PAGE_BYTES = 2_000_000

const HTML = /^(text\/html|application\/xhtml\+xml)\b/i

/** Reads at most `maxBytes` of the body; returns null when the body is longer. */
async function readCapped(res: Response, maxBytes: number): Promise<string | null> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const parts: string[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      return null
    }
    parts.push(decoder.decode(value, { stream: true }))
  }
  parts.push(decoder.decode())
  return parts.join('')
}

/** The text a reader sees on a web page, or null when it is not a readable HTML page of a sane size. */
export async function readPageText(
  url: string,
  deps: { fetch: (url: string) => Promise<Response>; maxBytes?: number },
): Promise<string | null> {
  const maxBytes = deps.maxBytes ?? MAX_PAGE_BYTES
  const res = await deps.fetch(url)
  const declared = Number(res.headers.get('content-length') ?? '0')
  if (!res.ok || !HTML.test(res.headers.get('content-type') ?? '') || declared > maxBytes) {
    await res.body?.cancel()
    return null
  }
  const html = await readCapped(res, maxBytes)
  return html === null ? null : extractPage(html).text
}
