/**
 * Raised by a publisher. `created: false` is a promise that the platform made nothing (a refusal
 * before any write), which is the only case where publishing again cannot post twice.
 */
export class PublishError extends Error {
  readonly created: false | 'unknown'
  /** False when sending again would fail the same way: a missing publisher, a revoked token. */
  readonly retryable: boolean
  constructor(message: string, opts: { created: false | 'unknown'; retryable?: boolean }) {
    super(message)
    this.name = 'PublishError'
    this.created = opts.created
    this.retryable = opts.retryable ?? true
  }
}

/**
 * Raised by a publisher that sent nothing and wants the card held until `at`, such as a reply that
 * would follow the last one too soon. The card is scheduled for then, and the attempt is not counted.
 */
export class PublishLaterError extends Error {
  override readonly name = 'PublishLaterError'
  constructor(
    message: string,
    readonly at: Date,
  ) {
    super(message)
  }
}

/** Publishes one card on one channel and returns where it can be seen. */
export type Publisher = (card: {
  id: string
  /** The card's project and the handle of the bot or agent that wrote it, when the account depends on them. */
  projectId?: string
  agent?: string
  title: string | null
  body: string
  media: { url: string; alt: string }[]
  /** Which publish attempt of this card this is, from 1; a later one may follow a lost answer. */
  attempt: number
  /** What the channel needs besides the text, such as the article of a blog card. */
  payload?: Record<string, unknown>
}) => Promise<{ externalUrl: string }>

/** Publishing again is allowed once, and only when the platform proved nothing was created. */
const MAX_PUBLISH_ATTEMPTS = 2

export function classifyPublishError(
  error: unknown,
  attempt: number,
): 'retry' | 'failed' | 'needs_check' {
  if (error instanceof PublishError && error.created === false) {
    return error.retryable && attempt < MAX_PUBLISH_ATTEMPTS ? 'retry' : 'failed'
  }
  return 'needs_check'
}
