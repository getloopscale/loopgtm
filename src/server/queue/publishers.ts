import { blogPublisher } from '../publishers/blog'
import { linkedinPublisher } from '../social/linkedin'
import type { Publisher } from './publish'

/**
 * The publisher of each channel. Module 13 of docs/SPEC.md adds X, Facebook, Instagram and TikTok
 * after LinkedIn; until a channel has one, its approved cards fail with a message that says so.
 */
const PUBLISHERS: Record<string, Publisher> = {
  blog: blogPublisher,
  linkedin: linkedinPublisher(),
}

export function publisherFor(channel: string): Publisher | undefined {
  return PUBLISHERS[channel]
}
