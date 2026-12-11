import type { Database } from '../db'
import { BrandFontError, DEFAULT_STYLE, kitStyle, type BrandStyle } from '../images/brand-style'
import { activeKit, readAsset } from './store'

/**
 * The style the project's diagrams and slides are drawn in: its active kit, with the bytes of the
 * kit's font, or the style from before kits when the project has none. Read it once per job and
 * pass it to every image the job draws.
 */
export async function brandStyle(db: Database, projectId: string): Promise<BrandStyle> {
  const version = await activeKit(db, projectId)
  if (!version) return DEFAULT_STYLE
  const sans = version.kit.fonts.sans
  const bytes = new Map<string, Uint8Array>()
  // A font of unknown licence is never drawn, so its files are not read either.
  if (sans.licence !== 'unknown') {
    for (const file of sans.files.filter((f) => f.style === 'normal')) {
      const asset = await readAsset(db, file.assetId)
      if (!asset || asset.projectId !== projectId || asset.kind !== 'font') {
        throw new BrandFontError(
          `Brand kit version ${version.number} of project ${projectId} names font file ${file.assetId}, which is not a font of the project`,
        )
      }
      bytes.set(file.assetId, asset.bytes)
    }
  }
  return kitStyle(version.kit, bytes)
}
