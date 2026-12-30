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

    expect(path).toBe('/api/avatars/drop-violet-1.png')
  })

  it('names the hair, the headwear and the rest of a picked face', () => {
    const look = { shape: 'cat', color: 'pink', hair: 'wave', item: 'pen' } as const
    const path = avatarPath({ handle: 'nova', stage: 'content', preset: false, look })

    expect(path).toBe('/api/avatars/cat-pink-1-hair.wave-item.pen.png')
    expect(readAvatarFile(path.replace('/api/avatars/', ''))).toEqual({ ...look, accessory: true })
  })

  it('names the minimal style, so Slack shows the face the owner picked', () => {
    const look = { shape: 'round', color: 'blue', style: 'minimal' } as const
    const path = avatarPath({ handle: 'nova', stage: 'content', preset: false, look })

    expect(path).toBe('/api/avatars/round-blue-1-style.minimal.png')
    expect(readAvatarFile(path.replace('/api/avatars/', ''))).toEqual({ ...look, accessory: true })
  })

  it('reads the address of a message sent before the shapes had new names, and nothing else', () => {
    expect(readAvatarFile('quill-violet-1.png')).toEqual({
      shape: 'drop',
      color: 'violet',
      accessory: true,
    })
    expect(readAvatarFile('gauge-green-0.png')).toEqual({
      shape: 'dome',
      color: 'green',
      accessory: false,
    })
    expect(readAvatarFile('dragon-violet-1.png')).toBeNull()
    expect(readAvatarFile('quill-black-1.png')).toBeNull()
    expect(readAvatarFile('drop-violet-1-hair.crown.png')).toBeNull()
    expect(readAvatarFile('drop-violet-1-name.nova.png')).toBeNull()
    expect(readAvatarFile('../quill-violet-1.png')).toBeNull()
    expect(readAvatarFile('quill-violet-1.svg')).toBeNull()
  })
})

it('draws the face as a square PNG Slack can show', async () => {
  const png = await avatarPng({ shape: 'round', color: 'blue', accessory: true })

  const meta = await sharp(png).metadata()
  expect(meta.format).toBe('png')
  expect([meta.width, meta.height]).toEqual([256, 256])
})
