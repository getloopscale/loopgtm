import sharp from 'sharp'

/** The size the site checks at build time, which is also the Open Graph size. */
export const BLOG_COVER = { width: 1200, height: 630 }

/** Crops an image to the blog's cover size, around its centre, as WebP. */
export async function blogCover(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp(bytes)
      .resize({ ...BLOG_COVER, fit: 'cover', position: 'centre' })
      .webp({ quality: 80 })
      .toBuffer(),
  )
}
