import { describe, expect, it, vi } from 'vitest'

import { storyOf, storySchema } from '../../shared/story'

import { storyPlanner } from './plan'
import { problemsOf, reviewPrompt, verdictSchema, writeReviewed, type StoryPiece } from './review'
import { STORY } from './story-fixture'

const good = {
  readerIsHero: true,
  painIsTheReaders: true,
  proofHolds: true,
  textTellsStory: true,
  problems: [],
}
const piece = (text: string): StoryPiece => ({ format: 'post', text, story: STORY, sources: 'S' })

describe('a story', () => {
  it.each(['reader', 'pain', 'turn', 'proof', 'source', 'offer'] as const)(
    'is refused without its %s',
    (field) => {
      expect(storySchema.safeParse(STORY).success).toBe(true)
      expect(storySchema.safeParse({ ...STORY, [field]: ' ' }).success).toBe(false)
    },
  )

  it('is undefined on a card written before stories existed', () => {
    expect(storyOf(undefined)).toBeUndefined()
    expect(storyOf(STORY)).toEqual(STORY)
  })
})

describe('the verdict of the reviewer', () => {
  it('asks for nothing when every check passed, whatever else it remarks', () => {
    expect(problemsOf({ ...good, problems: ['The close could be shorter.'] })).toEqual([])
  })

  it('returns the problems when the company is the hero', () => {
    const problems = ['"We are proud" is about the company; say what the reader can do.']
    expect(problemsOf({ ...good, readerIsHero: false, problems })).toEqual(problems)
  })

  it('is not valid when a check fails and nothing says what to change', () => {
    expect(verdictSchema.safeParse({ ...good, proofHolds: false }).success).toBe(false)
  })

  it('reads the text, the stated story and the sources', () => {
    const { message } = reviewPrompt({ ...piece('The text.'), sources: 'Deploys take 40 seconds.' })
    expect(message).toContain('The text.')
    expect(message).toContain(STORY.pain)
    expect(message).toContain('Deploys take 40 seconds.')
  })
})

describe('writing with a reviewer', () => {
  it('keeps a first version the reviewer accepts', async () => {
    const write = vi.fn(async () => 'one')
    const done = await writeReviewed({ write, piece, review: async () => [] })
    expect(done).toEqual({ written: 'one', problems: [] })
    expect(write).toHaveBeenCalledOnce()
  })

  it('writes once more with the problems and the text sent back', async () => {
    const write = vi.fn(async (feedback: string) => (feedback ? 'two' : 'one'))
    const review = vi.fn(async (p: StoryPiece) => (p.text === 'one' ? ['Name the reader.'] : []))
    const done = await writeReviewed({ write, piece, review })
    expect(done).toEqual({ written: 'two', problems: [] })
    expect(write.mock.calls[1]![0]).toContain('one')
    expect(write.mock.calls[1]![0]).toContain('Name the reader.')
  })

  it('stops after the second refusal and says what is still wrong', async () => {
    const write = vi.fn(async () => 'same')
    const done = await writeReviewed({ write, piece, review: async () => ['Still no proof.'] })
    expect(done.problems).toEqual(['Still no proof.'])
    expect(write).toHaveBeenCalledTimes(2)
  })
})

describe('planning the story of a film', () => {
  const input = {
    project: { id: 'p', name: 'Acme', language: 'en' },
    topic: 'Deploys',
    sources: 'Deploys take 40 seconds.',
  }

  it('plans again with what the reviewer sent back', async () => {
    const better = { ...STORY, reader: 'A founder with no engineers' }
    const write = vi.fn(async ({ message }: { message: string }) =>
      message.includes('Too generic.') ? better : STORY,
    )
    const review = async (p: StoryPiece) => (p.story === better ? [] : ['Too generic.'])
    expect(await storyPlanner({ write, review })(input)).toEqual(better)
  })

  it('throws what was wrong after two refusals, before the studio starts', async () => {
    const plan = storyPlanner({ write: async () => STORY, review: async () => ['No pain named.'] })
    await expect(plan(input)).rejects.toThrow('No pain named.')
  })
})
