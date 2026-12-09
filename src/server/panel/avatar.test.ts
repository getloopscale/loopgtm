import { describe, expect, it, vi } from 'vitest'

import { avatarResponse } from './avatar'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])
const image = (type = 'image/png', body: BodyInit = PNG) =>
  vi.fn(async () => new Response(body, { headers: { 'content-type': type } }))

describe('the profile photo', () => {
  it('passes on the photo from Google or GitHub, cached only by this browser', async () => {
    for (const url of [
      'https://lh3.googleusercontent.com/a/photo=s96-c',
      'https://avatars.githubusercontent.com/u/1?v=4',
    ]) {
      const fetch = image()
      const res = await avatarResponse(url, fetch)
      expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: 'error' }))
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      expect(res.headers.get('cache-control')).toMatch(/^private/)
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG)
    }
  })

  it('never fetches an address outside Google and GitHub photos, or without https', async () => {
    const fetch = image()
    for (const url of [
      'https://evil.example.com/a.png',
      'http://lh3.googleusercontent.com/a/photo',
      'https://lh3.googleusercontent.com.evil.example.com/a',
      'not a url',
    ]) {
      expect((await avatarResponse(url, fetch)).status).toBe(404)
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('answers 404 without a photo in the session', async () => {
    expect((await avatarResponse(null, image())).status).toBe(404)
  })

  it('refuses an answer that is not an image, or one too large', async () => {
    expect(
      (await avatarResponse('https://lh3.googleusercontent.com/a', image('text/html'))).status,
    ).toBe(502)
    const big = image('image/png', new Uint8Array(600_000))
    expect((await avatarResponse('https://lh3.googleusercontent.com/a', big)).status).toBe(502)
  })
})
