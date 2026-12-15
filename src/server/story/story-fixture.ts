import type { Story } from '../../shared/story'

/** A whole story for the tests of everything that carries one. */
export const STORY: Story = {
  reader: 'A developer who deploys by hand',
  pain: 'Every deploy takes the whole afternoon.',
  turn: 'A push is enough, so the afternoon comes back.',
  proof: 'Deploys went from 10 minutes to 40 seconds.',
  source: 'product document',
  offer: 'none',
}

/** A reviewer that finds every story sound. */
export const acceptsStory = async () => []
