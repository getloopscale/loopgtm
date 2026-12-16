import { transformSync } from 'esbuild'
import { describe, expect, it } from 'vitest'

import { matchPosts, readUpdatesTable, tableInPage, type UpdatesTable } from './linkedin-metrics'

/** The table of the page's Analytics > Posts tab, as read on 2026-12-14 in Portuguese. */
const TABLE: UpdatesTable = {
  header: [
    'Título da publicação',
    'Tipo de publicação',
    'Público',
    'Impressões',
    'Visualizações',
    'Cliques',
    'CTR',
    'Reações',
    'Comentários',
    'Compartilhamentos',
    'Seguidores',
    'Taxa de engajamento',
  ],
  rows: [
    {
      cells: [
        'Introducing LoopGTM, an open source marketing team',
        'Vídeo',
        'Todos os seguidores',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
        '-',
      ],
      links: [
        'https://www.linkedin.com/feed/update/urn:li:activity:7536929708387663872',
        '/in/someone/',
      ],
    },
    {
      cells: [
        'Cortamos o deploy pela metade',
        'Texto',
        'Todos os seguidores',
        '1.046',
        '13',
        '12',
        '26,09%',
        '1',
        '2',
        '3',
        '4',
        '32,61%',
      ],
      links: [
        '/company/144213261/admin/post-analytics/urn:li:activity:7536880378062454784/',
        'https://www.linkedin.com/ad-beta/boost/campaigns/new/details?content=urn%3Ali%3AugcPost%3A7536880299008212994&organization=144213261',
      ],
    },
  ],
}

describe('reading the posts table of a LinkedIn page', () => {
  it('reads each post with its ids and counts, and a dash as no number', () => {
    expect(readUpdatesTable(TABLE)).toEqual([
      {
        title: 'Introducing LoopGTM, an open source marketing team',
        ids: ['7536929708387663872'],
        impressions: null,
        clicks: null,
        reactions: null,
        comments: null,
        reposts: null,
        followers: null,
      },
      {
        title: 'Cortamos o deploy pela metade',
        ids: ['7536880378062454784', '7536880299008212994'],
        impressions: 1046,
        clicks: 12,
        reactions: 1,
        comments: 2,
        reposts: 3,
        followers: 4,
      },
    ])
  })

  it('reads the English headers too', () => {
    const [post] = readUpdatesTable({
      header: [
        'Post title',
        'Post type',
        'Audience',
        'Impressions',
        'Views',
        'Clicks',
        'CTR',
        'Reactions',
        'Comments',
        'Reposts',
        'Follows',
        'Engagement rate',
      ],
      rows: [
        {
          cells: [
            'We cut deploys',
            'Text',
            'All followers',
            '1,046',
            '-',
            '7',
            '1%',
            '5',
            '0',
            '1',
            '2',
            '3%',
          ],
          links: [],
        },
      ],
    })
    expect(post).toMatchObject({
      impressions: 1046,
      clicks: 7,
      reactions: 5,
      comments: 0,
      reposts: 1,
      followers: 2,
    })
  })

  it('fails loudly when the table has no impressions column, so a new layout is noticed', () => {
    expect(() => readUpdatesTable({ header: ['Post', 'Something'], rows: [] })).toThrow(
      /Impressions/,
    )
  })
})

describe('finding the card of each post', () => {
  const posts = readUpdatesTable(TABLE)

  it('matches a card by the id in its address', () => {
    const cards = [
      {
        id: 'c1',
        url: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:7536880299008212994/',
        body: 'Something else',
      },
    ]
    expect(matchPosts(cards, posts)).toEqual([{ cardId: 'c1', post: posts[1] }])
  })

  it('matches a card by the opening of its text when the address holds another id', () => {
    const cards = [
      {
        id: 'c2',
        url: 'https://www.linkedin.com/feed/update/urn:li:share:1/',
        body: 'Cortamos o deploy pela metade.\n\nComo?',
      },
    ]
    expect(matchPosts(cards, posts)).toEqual([{ cardId: 'c2', post: posts[1] }])
  })

  it('leaves out a card two posts could be', () => {
    const twins = [...posts, { ...posts[1]!, ids: ['9'] }]
    const cards = [{ id: 'c3', url: '', body: 'Cortamos o deploy pela metade, de novo' }]
    expect(matchPosts(cards, twins)).toEqual([])
  })
})

describe('the function that reads the table inside the page', () => {
  it('needs no helper of the server, as production compiles it keeping function names', () => {
    // tsx, which runs the server, compiles with keepNames: a named function inside becomes a
    // call to __name, which the browser page does not have.
    // Playwright sends the function's source to the page, so only its body has to stand alone.
    const source = tableInPage.toString().replace(/^function \w+/, 'function')
    const { code } = transformSync(`(${source})`, { keepNames: true })
    expect(code).not.toContain('__name')
  })
})
