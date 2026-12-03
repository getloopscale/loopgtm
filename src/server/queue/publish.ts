/**
 * Raised by a publisher. `created: false` is a promise that the platform made nothing (a refusal
 * before any write), which is the only case where publishing again cannot post twice.
 */
export class PublishError extends Error {
  readonly created: false | 'unknown'
  constructor(message: string, opts: { created: false | 'unknown' }) {
    super(message)
    this.name = 'PublishError'
    this.created = opts.created
  }
}

/** Publishes one card on one channel and returns where it can be seen. */
export type Publisher = (card: {
  id: string
  title: string | null
  body: string
  media: { url: string; alt: string }[]
}) => Promise<{ externalUrl: string }>

/** Publishing again is allowed once, and only when the platform proved nothing was created. */
const MAX_PUBLISH_ATTEMPTS = 2

export function classifyPublishError(
  error: unknown,
  attempt: number,
): 'retry' | 'failed' | 'needs_check' {
  if (error instanceof PublishError && error.created === false) {
    return attempt < MAX_PUBLISH_ATTEMPTS ? 'retry' : 'failed'
  }
  return 'needs_check'
}
