import { brandPublisher } from '../brand/publisher'
import { meetingPublisher } from '../meetings/publisher'
import { blogPublisher } from '../publishers/blog'
import { defaultBrowserService } from '../browser/service'
import { getDb } from '../db'
import { loadCardMedia } from '../social/card-media'
import { linkedinPublisher } from '../social/linkedin'
import { linkedinAccountPublisher } from '../social/linkedin-browser'
import { xApiAccount, xOtherAccounts, xPublisher } from '../social/x'
import { xAccountPublisher } from '../social/x-browser-post'
import { xReplyPublisher } from '../social/x-reply'
import { xRepostPublisher } from '../social/x-repost'
import type { Publisher } from './publish'

/**
 * The publisher of each channel. Module 13 adds Facebook, Instagram and TikTok
 * after LinkedIn and X; until a channel has one, its approved cards fail with a message that says so.
 */
const linkedinApi = linkedinPublisher()
const xApi = xPublisher({ load: (url) => loadCardMedia(getDb(), url) })

const PUBLISHERS: Record<string, Publisher> = {
  blog: blogPublisher,
  // Approving a brand kit proposal activates it; only a person approves one (`AUTOPILOT_CHANNELS`).
  brand: brandPublisher(),
  // Approving a meeting action starts its owner bot's work; only a person approves one.
  meeting: meetingPublisher(),
  // From the Chrome of a bot with a LinkedIn browser profile, else through the API.
  linkedin: (card) =>
    linkedinAccountPublisher({
      db: getDb(),
      service: defaultBrowserService(),
      api: linkedinApi,
    })(card),
  // Through the API, or from the Chrome of a bot whose profile is another X account.
  x: (card) =>
    xAccountPublisher({
      db: getDb(),
      service: defaultBrowserService(),
      api: xApi,
      apiAccount: xApiAccount,
      otherAccounts: xOtherAccounts,
      apiAs: (account) => xPublisher({ account, load: (url) => loadCardMedia(getDb(), url) }),
    })(card),
  // A reply on someone else's post, typed by the Chrome of the bot that wrote it.
  'x-reply': (card) => xReplyPublisher({ db: getDb(), service: defaultBrowserService() })(card),
  // A repost of a post on X, pressed by the Chrome of the bot that queued it.
  'x-repost': (card) => xRepostPublisher({ db: getDb(), service: defaultBrowserService() })(card),
}

export function publisherFor(channel: string): Publisher | undefined {
  return PUBLISHERS[channel]
}
