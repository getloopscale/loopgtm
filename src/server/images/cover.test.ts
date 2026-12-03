import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { blogCover } from './cover'

describe('blogCover', () => {
  it('crops any image to the 1200x630 WebP the site requires', async () => {
    const wide = await sharp({
      create: { width: 1600, height: 900, channels: 3, background: '#38a' },
    })
      .png()
      .toBuffer()
    const meta = await sharp(await blogCover(wide)).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 1200, 630])
  })
})
