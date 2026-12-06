import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { avatarPath, avatarPng, readAvatarFile } from './avatar'

describe("a teammate's face address", () => {
  it('names the face, not the bot: a picked face, with its crest and accent', () => {
    const path = avatarPath({
      handle: 'nova',
      stage: 'content',
      preset: false,
      look: { shape: 'quill', color: 'violet' },
    })

    expect(path).toBe('/api/avatars/quill-violet-1.png')
  })

  it('reads back what it wrote, and nothing else', () => {
    expect(readAvatarFile('quill-violet-1.png')).toEqual({
      shape: 'quill',
      color: 'violet',
      accessory: true,
    })
    expect(readAvatarFile('gauge-green-0.png')).toEqual({
      shape: 'gauge',
      color: 'green',
      accessory: false,
    })
    expect(readAvatarFile('dragon-violet-1.png')).toBeNull()
    expect(readAvatarFile('quill-black-1.png')).toBeNull()
    expect(readAvatarFile('../quill-violet-1.png')).toBeNull()
    expect(readAvatarFile('quill-violet-1.svg')).toBeNull()
  })
})

it('draws the face as a square PNG Slack can show', async () => {
  const png = await avatarPng({ shape: 'scout', color: 'blue', accessory: true })

  const meta = await sharp(png).metadata()
  expect(meta.format).toBe('png')
  expect([meta.width, meta.height]).toEqual([256, 256])
})
