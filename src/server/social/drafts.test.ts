import { describe, expect, it } from 'vitest'

import {
  answerSchema,
  CHANNEL_RULES,
  LINKEDIN_WRITING_RULES,
  linkedinRuleIssues,
  socialPrompt,
  toDrafts,
  toItems,
  withAddress,
  type SocialPost,
} from './drafts'
import { STORY } from '../story/story-fixture'

const docs = {
  strategy: '# Content strategy\n\nPlan: weekly posts about deploying agents.',
  voice: '# Brand voice\n\nPlain words, first person, no hype.',
}

describe('the social drafter prompt', () => {
  it('writes a release post in the announcement register, opening with Introducing', () => {
    const release = {
      repo: 'acme/widget',
      tag: 'v1.2.0',
      name: null,
      url: 'https://github.com/acme/widget/releases/tag/v1.2.0',
      notes: 'Adds CSV export.',
      description: null,
    }
    const prompt = socialPrompt({ channel: 'x', ...docs, recent: [], language: 'en', release })
    expect(prompt.system).toContain('announcement register')
    expect(prompt.system).toContain('"Introducing <name>"')
    expect(prompt.system).toContain('no exclamation marks')
  })

  it('writes one X thread that sums up a blog article, with the article address alone at the end', () => {
    const article = {
      title: 'How we cut deploys to 40 seconds',
      url: 'https://acme.dev/blog/deploys/',
      description: 'What we changed in the build.',
      body: 'We moved the image build to a cache.',
    }
    const prompt = socialPrompt({ channel: 'x', ...docs, recent: [], language: 'en', article })
    expect(prompt.system).toContain('sums up the blog article')
    expect(prompt.system).toContain('Put the article address alone in the last post')
    expect(prompt.system).not.toContain('Introducing')
    expect(prompt.message).toContain('## The article')
    expect(prompt.message).toContain('Address: https://acme.dev/blog/deploys/')
    expect(prompt.message).toContain('We moved the image build to a cache.')
  })

  it('writes one LinkedIn post that sums up a blog article, with its address once at the end', () => {
    const article = {
      title: 'How we cut deploys to 40 seconds',
      url: 'https://acme.dev/blog/deploys/',
      description: 'What we changed in the build.',
      body: 'We moved the image build to a cache.',
    }
    const prompt = socialPrompt({
      channel: 'linkedin',
      ...docs,
      recent: [],
      language: 'en',
      article,
    })
    expect(prompt.system).toContain('Write 1 new LinkedIn post')
    expect(prompt.system).toContain('sums up the blog article')
    expect(prompt.system).toContain('LoopGTM posts the article address as the first comment')
    expect(prompt.system).not.toContain('thread')
    expect(prompt.message).toContain('Address: https://acme.dev/blog/deploys/')
  })

  it('keeps everyday posts in the brand voice, without the announcement register', () => {
    const prompt = socialPrompt({ channel: 'linkedin', ...docs, recent: [], language: 'en' })
    expect(prompt.system).not.toContain('announcement register')
  })

  it('writes from the content strategy, in the brand voice and the project language', () => {
    const prompt = socialPrompt({ channel: 'linkedin', ...docs, recent: [], language: 'pt-BR' })
    expect(prompt.message).toContain('weekly posts about deploying agents')
    expect(prompt.message).toContain('Plain words, first person, no hype.')
    expect(prompt.system).toContain('Brazilian Portuguese (pt-BR, never European Portuguese)')
    expect(prompt.system).toContain(CHANNEL_RULES.linkedin)
  })

  it('shows the recent posts so the agent does not repeat them', () => {
    const prompt = socialPrompt({
      channel: 'x',
      ...docs,
      recent: ['Agents need a place to run.'],
      language: 'en',
    })
    expect(prompt.message).toContain('Agents need a place to run.')
    expect(prompt.system).toContain('in English')
  })

  it('lists the news of the week on the topics, with its link and how many sources confirm it', () => {
    const { system, message } = socialPrompt({
      channel: 'x',
      ...docs,
      recent: [],
      language: 'en',
      news: [
        {
          title: 'Agent runtime ships sandboxes',
          url: 'https://news.example/runtime',
          sourceCount: 2,
          confidence: 'confirmed',
        },
        { title: 'Rumor', url: 'https://r.example', sourceCount: 1, confidence: 'single source' },
      ],
    })
    expect(message).toContain(
      '- Agent runtime ships sandboxes: https://news.example/runtime (confirmed by 2 sources)',
    )
    expect(message).toContain('- Rumor: https://r.example (single source)')
    expect(system).toContain('state no more about it than its title says')
  })

  it('shows how the recent posts did, so the agent writes more of what worked', () => {
    const { system, message } = socialPrompt({
      channel: 'x',
      ...docs,
      recent: [],
      language: 'en',
      performance: [
        { body: 'Ship agents\nfast', impressions: 900, engagements: 18 },
        { body: 'Quiet post', impressions: null, engagements: null },
      ],
    })
    expect(message).toContain('- 900 impressions, 18 engagements: Ship agents fast')
    expect(message).toContain('- not measured: Quiet post')
    expect(system).toContain('Lean toward the subjects and forms of the posts that did best')
  })

  it('forbids made up proof and Hacker News', () => {
    const { system } = socialPrompt({ channel: 'x', ...docs, recent: [], language: 'en' })
    expect(system).toContain('Never invent a number, a customer, a testimonial or a result')
    expect(system).toContain('Never write for Hacker News')
  })
})

describe('turning the agent answer into queue cards', () => {
  it('keeps an X thread as its posts, with a line of three dashes between them in the body', () => {
    const posts: SocialPost[] = [
      {
        posts: ['First post', 'Second post'],
        story: STORY,
        rationale: 'From the plan on agent hosting',
      },
    ]
    expect(toDrafts('x', posts)).toEqual([
      {
        channel: 'x',
        body: 'First post\n\n---\n\nSecond post',
        payload: { thread: ['First post', 'Second post'], story: STORY },
        rationale: 'From the plan on agent hosting',
      },
    ])
  })

  it('refuses an X post over 280 characters and a LinkedIn post over 3000', () => {
    expect(() =>
      toDrafts('x', [{ posts: ['a'.repeat(281)], story: STORY, rationale: 'r' }]),
    ).toThrow(/280/)
    // X counts an emoji as two characters: 141 of them do not fit.
    expect(() =>
      toDrafts('x', [{ posts: ['🚀'.repeat(141)], story: STORY, rationale: 'r' }]),
    ).toThrow(/282 of 280/)
    expect(() =>
      toDrafts('linkedin', [{ posts: ['a'.repeat(3001)], story: STORY, rationale: 'r' }]),
    ).toThrow(/3000/)
  })

  it('refuses a LinkedIn answer split in several posts', () => {
    expect(() =>
      toDrafts('linkedin', [{ posts: ['one', 'two'], story: STORY, rationale: 'r' }]),
    ).toThrow(/one post/)
  })

  it('refuses an X post with more than one hashtag', () => {
    const item = { posts: ['We shipped it #AI #agents'], story: STORY, rationale: 'r' }
    expect(() => toDrafts('x', [item])).toThrow(/2 hashtags/)
  })

  it('keeps an X post with one hashtag', () => {
    const item = { posts: ['Live from the launch #KubeCon'], story: STORY, rationale: 'r' }
    expect(toDrafts('x', [item])).toHaveLength(1)
  })

  it('refuses a link in the first post of an X item', () => {
    const item = { posts: ['Read the notes https://acme.dev/notes'], story: STORY, rationale: 'r' }
    expect(() => toDrafts('x', [item])).toThrow(/link/)
  })

  it('keeps a link in a later post of an X thread, where it goes out as a reply', () => {
    const item = {
      posts: ['We rewrote the scheduler.', 'https://acme.dev/notes'],
      story: STORY,
      rationale: 'r',
    }
    expect(toDrafts('x', [item])[0]!.payload.thread[1]).toBe('https://acme.dev/notes')
  })
})

describe('the LinkedIn writing rules', () => {
  const ok = 'Shipped the scheduler today.\nWhat would you test first?\n\n#agents #infra'

  it('keep a post with two hashtags and no link', () => {
    expect(linkedinRuleIssues(ok)).toEqual([])
    expect(toDrafts('linkedin', [{ posts: [ok], story: STORY, rationale: 'r' }])).toHaveLength(1)
  })

  it('refuse a link in the body, which goes in the first comment instead', () => {
    expect(linkedinRuleIssues(`Read it: https://acme.dev/notes\n\n#agents #infra`)).toEqual([
      'The post has a link; LoopGTM puts the link in the first comment, so leave it out of the body',
    ])
  })

  it('refuse a link whose domain the tweet parser does not know', () => {
    expect(linkedinRuleIssues('See https://notes.internal/a\n\n#a #b')).toHaveLength(1)
  })

  it('refuse fewer than two hashtags and more than three', () => {
    expect(linkedinRuleIssues('Shipped it. #agents')).toEqual([
      'The post has 1 hashtag; a LinkedIn post ends with 2 or 3',
    ])
    expect(linkedinRuleIssues('Shipped it. #a #b #c #d')).toEqual([
      'The post has 4 hashtags; a LinkedIn post ends with 2 or 3',
    ])
  })

  it('refuse the marks a brutal editor cuts', () => {
    const post = `This is a game changer — let that sink in 🚀\n\n#agents #infra`
    expect(linkedinRuleIssues(post)).toEqual([
      'The post uses "—"; rewrite it without it',
      'The post uses "game changer"; rewrite it without it',
      'The post uses "let that sink in"; rewrite it without it',
      'The post uses "🚀"; rewrite it without it',
    ])
  })

  it('go in the LinkedIn prompt and not in the X one', () => {
    const linkedin = socialPrompt({ channel: 'linkedin', ...docs, recent: [], language: 'pt-BR' })
    expect(linkedin.system).toContain(LINKEDIN_WRITING_RULES)
    expect(linkedin.system).toContain('in Brazilian Portuguese')
    const x = socialPrompt({ channel: 'x', ...docs, recent: [], language: 'en' })
    expect(x.system).not.toContain(LINKEDIN_WRITING_RULES)
  })

  it('tell the LinkedIn agent the article address goes in the first comment', () => {
    const article = {
      title: 'Deploys',
      url: 'https://acme.dev/blog/deploys/',
      description: 'd',
      body: 'b',
    }
    const prompt = socialPrompt({
      channel: 'linkedin',
      ...docs,
      recent: [],
      language: 'en',
      article,
    })
    expect(prompt.system).toContain('LoopGTM posts the article address as the first comment')
    expect(prompt.system).not.toContain('Put the article address once, at the end of the post.')
  })
})

describe('the address of a release post', () => {
  const url = 'https://github.com/acme/widget/releases/tag/v1.2.0'

  it('goes on X as its own last post, a reply under the announcement', () => {
    const item = withAddress(
      { posts: ['Introducing Widget 1.2.'], story: STORY, rationale: 'r' },
      url,
    )
    expect(item.posts).toEqual(['Introducing Widget 1.2.', url])
  })

  it('is the same for a blog article: the X thread ends with it', () => {
    const blog = 'https://acme.dev/blog/deploys/'
    const item = withAddress(
      { posts: ['We cut deploys to 40 seconds.'], story: STORY, rationale: 'r' },
      blog,
    )
    expect(item.posts.at(-1)).toBe(blog)
  })

  it('is not added again when the post already has it', () => {
    const item = { posts: ['Introducing Widget 1.2.', url], story: STORY, rationale: 'r' }
    expect(withAddress(item, url)).toEqual(item)
  })
})

describe('the answer the model must give', () => {
  it('asks LinkedIn for one post field per item, so a long post is never split in parts', () => {
    const schema = answerSchema('linkedin')
    const ok = schema.safeParse({
      items: [{ post: 'One founder post. #a #b', story: STORY, rationale: 'r' }],
    })
    expect(ok.success).toBe(true)
    expect(ok.data && toItems('linkedin', ok.data)).toEqual([
      { posts: ['One founder post. #a #b'], story: STORY, rationale: 'r' },
    ])
    expect(
      socialPrompt({ channel: 'linkedin', ...docs, recent: [], language: 'en' }).system,
    ).toContain('"post" (the whole text of the post, paragraphs separated by blank lines)')
  })

  it('asks X for the posts of each item, a single post or a thread', () => {
    const ok = answerSchema('x').safeParse({
      items: [{ posts: ['a', 'b'], story: STORY, rationale: 'r' }],
    })
    expect(ok.success).toBe(true)
  })
})

describe('a LinkedIn carousel', () => {
  const slides = [1, 2, 3].map((n) => ({ heading: `Step ${n}`, body: `Do thing ${n}.` }))

  it('takes 3 to 8 slides next to the post, and keeps them on the card', () => {
    const ok = answerSchema('linkedin').safeParse({
      items: [{ post: 'A post. #a #b', slides, story: STORY, rationale: 'r' }],
    })
    expect(ok.success).toBe(true)
    expect(toDrafts('linkedin', toItems('linkedin', ok.data!))[0]!.slides).toEqual(slides)
    expect(
      answerSchema('linkedin').safeParse({
        items: [
          { post: 'A post. #a #b', slides: slides.slice(0, 2), story: STORY, rationale: 'r' },
        ],
      }).success,
    ).toBe(false)
  })

  it('refuses a slide whose text does not fit, naming it', () => {
    const long = [...slides, { heading: 'Long', body: 'word '.repeat(200).trim() }]
    const result = answerSchema('linkedin').safeParse({
      items: [{ post: 'A post. #a #b', slides: long, story: STORY, rationale: 'r' }],
    })
    expect(result.success).toBe(false)
    expect(JSON.stringify(result.error!.issues)).toContain('Slide 4: The body')
  })
})
