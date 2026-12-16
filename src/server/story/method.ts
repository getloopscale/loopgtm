/**
 * How everything LoopGTM writes tells a story that sells, taken from the launch film the owner
 * approved on 2026-12-15: the reader is the hero, the company is the guide, and the product is the
 * plan. One text for every writer, with a shape per format, so a post, an article and a film never
 * disagree on what a good story is.
 */
export type StoryFormat = 'post' | 'change' | 'article' | 'film'

const METHOD = [
  '## The story',
  'Everything you write tells one story, and its hero is the reader. The company is the guide who hands them a plan; it is never the hero. The beats, in order:',
  '1. Pain: what bothers the reader today, in words they would say themselves.',
  '2. It gets worse: what that pain costs them when nothing changes.',
  '3. Turn: the moment it could be different.',
  '4. Plan: how, in at most three steps, with the product doing the work.',
  '5. Obstacle: what goes wrong on the way, and how it is solved.',
  '6. Relief and proof: the reader after it, with one real fact that shows it.',
  '7. Offer: the one next step, or none when the piece only teaches.',
  'Rules of the story:',
  '- Speak to the reader as "you". What the company built, shipped or measured enters as the plan or as the proof, never as the subject of the piece. When another instruction asks you to write about what the team did, tell what it changes for the reader and keep what the team did as the proof.',
  '- Beats connect with "but" and "so". If you could join them with "and then", there is no story yet.',
  '- One promise per piece, plain enough for someone outside the field. A list of features or product names is a catalogue, not a plan: each step is something the reader does or gets, and a product is named only where it is the one that does it.',
  '- The pain is one the documents or the sources show this reader has. Never invent a customer, a scene presented as real, a quote, a number or a result. When the sources hold no proof of a claim, make a smaller claim.',
  '- A product or feature the sources say is not open yet is never written as something the reader can use today: say when it opens, or what the reader can do until then.',
]

/** How a text sounds: calm for what teaches, selling for a promo film (owner, 2026-12-16). */
const CALM_TONE =
  '- The tone stays calm and concrete. The story changes the angle, never adds hype, drama or fear.'
const SELLING_TONE =
  '- The film sells. It may exaggerate a feeling or the stakes to stop the scroll ("your marketing team never sleeps"), but never a fact: no number, customer, result, price or date the sources do not hold, and nothing shown that the product does not do.'

const SHAPE: Record<StoryFormat, string> = {
  post: 'In a post: the first line is the pain or the turn, as the reader lives it ("Still matching visits to signups by hand?") and not as the topic of the piece ("Which channels bring signups?"), the middle is the plan and the proof, and the close is the offer, if there is one. Beats 2 and 5 fit in half a sentence or are left out. An announcement still opens by naming the product; its next sentence says what the reader no longer has to do, or can do now.',
  change:
    'In a post about one change of a product: the story is told in two or three plain sentences. What changed comes first, then what it saves the reader from or lets them do, then how to use it. The pain may stay implied, as long as the reader recognises it in what changed. The proof is the line of the release notes.',
  article:
    'In an article: the first paragraph answers the question and names the situation the reader is in. The body follows the plan, and shows what goes wrong on the way and how to get past it. The proof is cited where it is used. The last section is the next step, for the reader and not for the company.',
  film: 'In a film: the hook and the brand are on screen in the first 3 seconds; the hook is a person and a conflict, never a feature. The product enters at the turn, doing the work on a real screen. Something goes wrong and the product solves it on screen. The end is the proof and the one call to action.',
}

/** The method as a section of a writer's system prompt, with the shape of what it writes. */
export function storyMethod(...formats: StoryFormat[]): string {
  const tone = formats.includes('film') ? SELLING_TONE : CALM_TONE
  return [...METHOD, tone, ...formats.map((format) => `- ${SHAPE[format]}`)].join('\n')
}

/** What a writer is told about the field that carries the story. */
export const STORY_FIELD =
  '"story" states the story the text tells: reader, pain, turn, proof, source (where the proof comes from) and offer ("none" when the piece only teaches). An independent reviewer reads the text against it and against the sources, and sends back a text whose hero is the company or whose proof the sources do not hold.'
