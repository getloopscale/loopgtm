import type { BrandKit } from '../../shared/brand'
import type { Database } from '../db'
import { BrandFontError, DEFAULT_STYLE, kitStyle, type BrandStyle } from '../images/brand-style'
import { activeKit, readAsset } from './store'

/**
 * The project's active kit with the bytes of its sans font files, or null when it has no kit.
 * Only files of the project's own font assets are read: a kit that names any other asset is refused.
 */
export async function activeKitFonts(
  db: Database,
  projectId: string,
): Promise<{ kit: BrandKit; fontBytes: Map<string, Uint8Array> } | null> {
  const version = await activeKit(db, projectId)
  if (!version) return null
  const sans = version.kit.fonts.sans
  const fontBytes = new Map<string, Uint8Array>()
  // A font of unknown licence is never drawn, so its files are not read either.
  if (sans.licence !== 'unknown') {
    for (const file of sans.files.filter((f) => f.style === 'normal')) {
      const asset = await readAsset(db, file.assetId)
      if (!asset || asset.projectId !== projectId || asset.kind !== 'font') {
        throw new BrandFontError(
          `Brand kit version ${version.number} of project ${projectId} names font file ${file.assetId}, which is not a font of the project`,
        )
      }
      fontBytes.set(file.assetId, asset.bytes)
    }
  }
  return { kit: version.kit, fontBytes }
}

/**
 * The style the project's diagrams and slides are drawn in: its active kit, with the bytes of the
 * kit's font, or the style from before kits when the project has none. Read it once per job and
 * pass it to every image the job draws.
 */
export async function brandStyle(db: Database, projectId: string): Promise<BrandStyle> {
  const found = await activeKitFonts(db, projectId)
  return found ? kitStyle(found.kit, found.fontBytes) : DEFAULT_STYLE
}
