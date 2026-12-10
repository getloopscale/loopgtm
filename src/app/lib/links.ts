import type { MouseEvent } from 'react'

/**
 * A click on a link to another site, inside rendered Markdown, opens it in a new tab, so reading a
 * source does not leave the page the owner is working on.
 */
export function openOutside(event: MouseEvent<HTMLElement>) {
  const anchor = (event.target as HTMLElement).closest('a')
  const href = anchor?.getAttribute('href')
  if (!href || !/^https?:\/\//i.test(href)) return
  event.preventDefault()
  window.open(href, '_blank', 'noopener,noreferrer')
}
