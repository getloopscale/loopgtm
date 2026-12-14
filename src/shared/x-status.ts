/** The address of one post on X: `https://x.com/<account>/status/<id>`, twitter.com accepted. */
const STATUS =
  /^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d+)(?:[/?#].*)?$/

/** The account and id of the post at `url`, with its address on x.com; null for anything else. */
export function xStatus(url: string): { user: string; id: string; url: string } | null {
  const match = STATUS.exec(url.trim())
  if (!match || match[1]!.toLowerCase() === 'i') return null
  const [, user, id] = match
  return { user: user!, id: id!, url: `https://x.com/${user}/status/${id}` }
}
