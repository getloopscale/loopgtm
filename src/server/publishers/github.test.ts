import { describe, expect, it } from 'vitest'

import { readFile, readFileBytes, type GitHubRepo } from './github'

/** Serves one file through the contents API, and answers 404 for every other path. */
function repoWith(path: string, bytes: Buffer, answer?: object): GitHubRepo {
  const fetch = (async (url: string) => {
    const wanted = `/repos/o/r/contents/${path}`
    return new URL(url).pathname === wanted
      ? Response.json(answer ?? { content: bytes.toString('base64'), encoding: 'base64' })
      : Response.json({ message: 'Not Found' }, { status: 404 })
  }) as typeof globalThis.fetch
  return { owner: 'o', name: 'r', base: 'main', token: 't', fetch }
}

describe('reading a file of the base branch as bytes', () => {
  const font = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0x00, 0xff, 0xfe, 0x80])

  it('answers the bytes as stored, where the text reader would change them', async () => {
    const repo = repoWith('public/fonts/a.woff2', font)
    const bytes = await readFileBytes(repo, 'public/fonts/a.woff2')
    expect(bytes?.equals(font)).toBe(true)
    const text = await readFile(repo, 'public/fonts/a.woff2')
    expect(Buffer.from(text!, 'utf8').equals(font)).toBe(false)
  })

  it('answers null for a file that does not exist', async () => {
    expect(await readFileBytes(repoWith('a', font), 'b')).toBeNull()
  })

  it('refuses a file too large for the contents API instead of answering empty bytes', async () => {
    const repo = repoWith('big.woff2', font, { content: '', encoding: 'none', size: 2_000_000 })
    await expect(readFileBytes(repo, 'big.woff2')).rejects.toThrow(/big\.woff2 is 2000000 bytes/)
  })
})
