/**
 * The pages a document cited whose content changed, or which the last crawl no longer found, since
 * the document was written. A document with any of them is one the interface offers to regenerate.
 */
export function staleSources(
  cited: Record<string, string>,
  current: ReadonlyMap<string, string>,
): string[] {
  return Object.entries(cited)
    .filter(([url, hash]) => current.get(url) !== hash)
    .map(([url]) => url)
}
