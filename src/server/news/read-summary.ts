const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The first sentence of a news read: how many sources were read and how many stories were new. */
export function readSummary(sourceCount: number, added: number): string {
  return `Read ${plural(sourceCount, 'source', 'sources')}: ${plural(added, 'new story', 'new stories')}.`
}
