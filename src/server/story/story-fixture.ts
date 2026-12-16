import type { FilmConcept, FilmPlan } from '../../shared/film-plan'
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

/** A concept of a promo film built on STORY. */
export const CONCEPT: FilmConcept = {
  framework: 'old-game-new-game',
  trend: 'Agents with a life of their own',
  hooks: [
    'My deploys finished before my coffee.',
    'Deploying by hand is over.',
    'POV: you push and go home.',
  ],
  beats: [
    '0-3 s: the hook and the brand.',
    '3-20 s: the afternoon lost to deploys.',
    '20-50 s: one push on a real screen.',
    '50-65 s: join the waitlist.',
  ],
  voiceover: [
    'Every afternoon went to deploys.',
    'Now one push does it, and you watch it land.',
    'Join the waitlist.',
  ],
  story: STORY,
}

/** The plan a film is directed from in the tests. */
export const PLAN: FilmPlan = {
  concept: CONCEPT,
  hook: CONCEPT.hooks[0]!,
  hookScore: 4,
  score: 21,
  note: 'Show the push sooner.',
}
