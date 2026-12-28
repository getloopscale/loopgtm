// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/crumbs.ts. See NOTICE.
import type { Copy } from '../../lib/copy/en'
import { CHAT_PATH } from '../../lib/paths'

import { placeFor } from './active'

/** The path from the menu to the page the owner is on, as the names the menu uses. */
export function crumbs(pathname: string, t: Copy): string[] {
  if (pathname === CHAT_PATH) return [t.topBar.chat]
  const place = placeFor(pathname)
  return place ? [t.menu.groups.workspace, t.places[place]] : []
}
