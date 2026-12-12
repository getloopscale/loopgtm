import { brandPublisher } from '../brand/publisher'
import { meetingPublisher } from '../meetings/publisher'
import { blogPublisher } from '../publishers/blog'
import { linkedinPublisher } from '../social/linkedin'
import { xPublisher } from '../social/x'
import type { Publisher } from './publish'

/**
 * The publisher of each channel. Module 13 adds Facebook, Instagram and TikTok
 * after LinkedIn and X; until a channel has one, its approved cards fail with a message that says so.
 */
const PUBLISHERS: Record<string, Publisher> = {
  blog: blogPublisher,
  // Approving a brand kit proposal activates it; only a person approves one (`AUTOPILOT_CHANNELS`).
  brand: brandPublisher(),
  // Approving a meeting action starts its owner bot's work; only a person approves one.
  meeting: meetingPublisher(),
  linkedin: linkedinPublisher(),
  x: xPublisher(),
}

export function publisherFor(channel: string): Publisher | undefined {
  return PUBLISHERS[channel]
}
