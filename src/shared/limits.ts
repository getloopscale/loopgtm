/**
 * What fits each channel, checked when a draft is written, when the owner edits it and once more
 * right before it is published, so text that cannot go out never reaches a platform.
 */
import twitter from 'twitter-text'

/** A line holding only three dashes separates the posts of an X thread in a card's text. */
const THREAD_BREAK = /\n[ \t]*---[ \t]*(?:\n|$)/

const LINKEDIN_MAX = 3000
const REDDIT_MAX = 10_000

/** The posts of a card's text, in order. Text without a break is one post, paragraphs and all. */
export function splitThread(body: string): string[] {
  return body.split(THREAD_BREAK).map((post) => post.trim())
}

/** The card text of a thread: its posts separated by a line holding only three dashes. */
export function joinThread(posts: string[]): string {
  return posts.join('\n\n---\n\n')
}

/** Why this text cannot go out on this channel; empty when it can. */
export function postIssues(channel: string, body: string): string[] {
  switch (channel) {
    case 'x':
      return splitThread(body).flatMap((post, i) => {
        if (!post) return [`Post ${i + 1} of the X thread is empty`]
        // X weighs characters (a link is 23, an emoji or a CJK character is 2), with its own rules.
        const { weightedLength } = twitter.parseTweet(post)
        return weightedLength > 280
          ? [
              `Post ${i + 1} of the X thread has ${weightedLength} of 280 characters, as X counts them`,
            ]
          : []
      })
    // The body of a repost card only names the post; nothing of it is published.
    case 'x-repost':
      return []
    case 'x-reply': {
      if (splitThread(body).length > 1) return ['An X reply is one post, not a thread']
      const { weightedLength } = twitter.parseTweet(body)
      return weightedLength > 280
        ? [`The X reply has ${weightedLength} of 280 characters, as X counts them`]
        : []
    }
    case 'linkedin': {
      if (splitThread(body).length > 1) return ['A LinkedIn post is one post, not a thread']
      return body.length > LINKEDIN_MAX
        ? [`The LinkedIn post has ${body.length} of ${LINKEDIN_MAX} characters`]
        : []
    }
    case 'reddit':
      return body.length > REDDIT_MAX
        ? [`The Reddit reply has ${body.length} of ${REDDIT_MAX} characters`]
        : []
    default:
      return []
  }
}
