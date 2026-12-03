// Adapted from getloopscale/aifactory (Apache-2.0), src/app/components/shell/crumbs.ts. See NOTICE.
import type { Copy } from '../../lib/copy/en'

import { placeFor } from './active'

/** The path from the menu to the page the owner is on, as the names the menu uses. */
export function crumbs(pathname: string, t: Copy): string[] {
  if (pathname === '/') return [t.topBar.chat]
  const place = placeFor(pathname)
  return place ? [t.menu.groups.workspace, t.places[place]] : []
}
