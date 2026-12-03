import { blogPublisher } from '../publishers/blog'
import type { Publisher } from './publish'

/**
 * The publisher of each channel. Module 13 of docs/SPEC.md adds X, LinkedIn, Facebook, Instagram and
 * TikTok; until a channel has one, its approved cards fail with a message that says so.
 */
const PUBLISHERS: Record<string, Publisher> = { blog: blogPublisher }

export function publisherFor(channel: string): Publisher | undefined {
  return PUBLISHERS[channel]
}
