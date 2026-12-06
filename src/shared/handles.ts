/**
 * The bot a message is for, when it starts with its handle (`@quill write a post`), with the
 * request after the handle. Null for a message with no handle in front.
 */
export function addressedBot(text: string): { handle: string; text: string } | null {
  const match = /^@([A-Za-z][A-Za-z0-9-]{1,23})\s+(\S[\s\S]*)$/.exec(text.trim())
  if (!match) return null
  return { handle: match[1]!.toLowerCase(), text: match[2]!.trim() }
}
