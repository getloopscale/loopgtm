import { describe, expect, it, vi } from 'vitest'

import { RendererError, rendererClient } from './renderer'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('the client of the render service', () => {
  it('asks for screenshots of the site and returns them', async () => {
    const fetch = vi.fn(async () =>
      json(200, { shots: [{ ref: 'S1', file: 'shot-1.png', text: 'Put your AI agent online.' }] }),
    )
    const client = rendererClient({ baseUrl: 'http://renderer:8090', fetch })
    const shots = await client.shots('a-video', 'https://www.getloopscale.com/', 4)
    expect(shots).toEqual([{ ref: 'S1', file: 'shot-1.png', text: 'Put your AI agent online.' }])
    expect(fetch).toHaveBeenCalledWith(
      'http://renderer:8090/shots',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ folder: 'a-video', url: 'https://www.getloopscale.com/', count: 4 }),
      }),
    )
  })

  it('names the aspect ratio folder without a colon', async () => {
    const fetch = vi.fn(async () => json(200, { file: '9x16.mp4', bytes: 1000, seconds: 30 }))
    const client = rendererClient({ baseUrl: 'http://renderer:8090', fetch })
    expect(await client.render('a-video', '9:16')).toEqual({
      file: '9x16.mp4',
      bytes: 1000,
      seconds: 30,
    })
    expect(fetch).toHaveBeenCalledWith(
      'http://renderer:8090/render',
      expect.objectContaining({ body: JSON.stringify({ folder: 'a-video', ratio: '9x16' }) }),
    )
  })

  it('fails with the service message when a call fails', async () => {
    const client = rendererClient({
      baseUrl: 'http://renderer:8090',
      fetch: async () => json(500, { error: 'hyperframes render failed: Chrome cannot launch' }),
    })
    await expect(client.render('a-video', '1:1')).rejects.toThrow(
      new RendererError(
        'The render service answered 500 to /render: hyperframes render failed: Chrome cannot launch',
      ),
    )
  })

  it('says the service is unreachable when the request does not get through', async () => {
    const client = rendererClient({
      baseUrl: 'http://renderer:8090',
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
    await expect(client.shots('a-video', 'https://example.com/', 2)).rejects.toThrow(
      /The render service at http:\/\/renderer:8090 is unreachable \(fetch failed\)/,
    )
  })

  it('asks for one still of a composition and returns the file it wrote', async () => {
    const fetch = vi.fn(async () => json(200, { file: '1x1-frame.png' }))
    const client = rendererClient({ baseUrl: 'http://renderer:8090', fetch })
    expect(await client.frame('a-video', '1:1', 1.5)).toBe('1x1-frame.png')
    expect(fetch).toHaveBeenCalledWith(
      'http://renderer:8090/frame',
      expect.objectContaining({
        body: JSON.stringify({ folder: 'a-video', ratio: '1x1', at: 1.5 }),
      }),
    )
  })

  it('refuses a frame file name that could leave the folder', async () => {
    const client = rendererClient({
      baseUrl: 'http://renderer:8090',
      fetch: async () => json(200, { file: '../../etc/passwd' }),
    })
    await expect(client.frame('a-video', '1:1', 1.5)).rejects.toThrow(RendererError)
  })

  it('asks for stills at several times and returns the files it wrote, in order', async () => {
    const fetch = vi.fn(async () => json(200, { files: ['9x16-still-1.jpg', '9x16-still-2.jpg'] }))
    const client = rendererClient({ baseUrl: 'http://renderer:8090', fetch })
    expect(await client.stills('a-video', '9:16', [1.2, 4.5])).toEqual([
      '9x16-still-1.jpg',
      '9x16-still-2.jpg',
    ])
    expect(fetch).toHaveBeenCalledWith(
      'http://renderer:8090/stills',
      expect.objectContaining({
        body: JSON.stringify({ folder: 'a-video', ratio: '9x16', ats: [1.2, 4.5] }),
      }),
    )
  })

  it('refuses a still list that is not one file per time asked', async () => {
    const client = rendererClient({
      baseUrl: 'http://renderer:8090',
      fetch: async () => json(200, { files: ['9x16-still-1.jpg'] }),
    })
    await expect(client.stills('a-video', '9:16', [1.2, 4.5])).rejects.toThrow(RendererError)
  })

  it('refuses a still file name that could leave the folder', async () => {
    const client = rendererClient({
      baseUrl: 'http://renderer:8090',
      fetch: async () => json(200, { files: ['../secret.jpg'] }),
    })
    await expect(client.stills('a-video', '9:16', [1.2])).rejects.toThrow(RendererError)
  })
})
