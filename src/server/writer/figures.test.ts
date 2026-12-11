import { describe, expect, it } from 'vitest'

import {
  checkFigures,
  figurePath,
  figureSchema,
  imagePathsOf,
  placeFigures,
  withoutFigureMarks,
  type Figure,
} from './figures'

const readme =
  'Getting started Run this: npx create-loopzero my-agent The project: src/ ├── app/ │ └── page.tsx └── server/ └── agents/ └── chat.ts'
const bodies = new Map([['S1', readme]])

const tree: Figure = {
  kind: 'tree',
  ref: 'S1',
  text: 'src/\n├── app/\n│   └── page.tsx\n└── server/\n    └── agents/\n        └── chat.ts',
  caption: 'The folders the starter creates',
  alt: 'A folder tree with src/app/page.tsx and src/server/agents/chat.ts',
}

const markdown =
  '## Create it\n\nRun the creator [S1].\n\n[[figure:1]]\n\nThen open the folder [S1].'

describe('checkFigures', () => {
  it('accepts a figure whose text is in its cited source, whatever the line breaks', () => {
    expect(checkFigures(markdown, [tree], bodies)).toEqual([])
  })

  it('refuses a figure whose text the cited source does not contain', () => {
    const invented = { ...tree, text: 'src/\n└── agents/\n    └── support.ts' }
    expect(checkFigures(markdown, [invented], bodies)).toEqual([
      'Figure 1 is not copied from S1: its text must appear in that source word for word',
    ])
  })

  it('refuses a figure that cites a source the article does not have', () => {
    expect(checkFigures(markdown, [{ ...tree, ref: 'S9' }], bodies)).toEqual([
      'Figure 1 cites S9, which is not one of the sources',
    ])
  })

  it('refuses a figure the markdown never places', () => {
    expect(checkFigures('## Create it\n\nRun the creator [S1].', [tree], bodies)).toEqual([
      'Figure 1 is never placed: put [[figure:1]] on its own line where it belongs',
    ])
  })

  it('refuses a mark that names no figure', () => {
    expect(checkFigures(`${markdown}\n\n[[figure:2]]`, [tree], bodies)).toEqual([
      'The markdown places [[figure:2]], but there are only 1 figures',
    ])
  })
})

describe('checkFigures on flow, rows and bars', () => {
  const pricing =
    'Hobby is free: $0 a month. Pro costs $20 a month. A steady month with a burst costs $20.72. ' +
    'Enterprise starts at 1200 seats. Deploy in 3 steps: build, push, run.'
  const sources = new Map([['P1', pricing]])
  const place = (n: number) =>
    Array.from({ length: n }, (_, i) => `[[figure:${i + 1}]]`).join('\n\n')

  const bars: Figure = {
    kind: 'bars',
    ref: 'P1',
    title: 'Monthly bill, in US dollars',
    bars: [
      { label: 'Hobby', value: 0, display: '$0' },
      { label: 'Pro', value: 20, display: '$20' },
      { label: 'Pro with a burst', value: 20.72, display: '$20.72', highlight: true },
      { label: 'Enterprise seats', value: 1200, display: '1,200' },
    ],
    caption: 'What a month costs',
    alt: 'Bars for $0, $20, $20.72 and 1,200 seats',
  }

  it('accepts a bar chart whose values the source writes, with or without thousands separators', () => {
    expect(checkFigures(place(1), [bars], sources)).toEqual([])
  })

  it('refuses a bar whose value the source does not write', () => {
    const invented: Figure = {
      ...bars,
      bars: [...bars.bars.slice(0, 2), { label: 'Team', value: 45, display: '$45' }],
    }
    expect(checkFigures(place(1), [invented], sources)).toEqual([
      'Figure 1 shows "$45", which P1 does not contain: every value of a bar chart must appear in its source as written',
    ])
  })

  const flow: Figure = {
    kind: 'flow',
    ref: 'P1',
    steps: [
      { label: 'build', note: 'step 1 of 3' },
      { label: 'push' },
      { label: 'run', highlight: true },
    ],
    caption: 'The deploy',
    alt: 'Build, push, run',
  }

  it('accepts a flow whose numbers come from the source', () => {
    expect(
      checkFigures(
        place(1),
        [{ ...flow, steps: [{ label: 'build', note: '3 steps' }, { label: 'run' }] }],
        sources,
      ),
    ).toEqual([])
  })

  it('refuses a flow that writes a number the source does not have', () => {
    expect(checkFigures(place(1), [flow], sources)).toEqual([
      'Figure 1 writes the number 1, which P1 does not contain: every number in a flow or rows figure must come from its source',
    ])
  })

  it('refuses a rows figure that writes a number the source does not have', () => {
    const rows: Figure = {
      kind: 'rows',
      ref: 'P1',
      rows: [
        { label: 'Before', steps: [{ label: 'build' }, { label: 'push' }, { label: 'run' }] },
        { label: 'After', steps: [{ label: '5 minutes', size: 3 }] },
      ],
      caption: 'Before and after',
      alt: 'Three steps before, one after',
    }
    expect(checkFigures(place(1), [rows], sources)).toEqual([
      'Figure 1 writes the number 5, which P1 does not contain: every number in a flow or rows figure must come from its source',
    ])
  })

  it('refuses a new figure that cites a source the article does not have', () => {
    expect(checkFigures(place(1), [{ ...bars, ref: 'S4' }], sources)).toEqual([
      'Figure 1 cites S4, which is not one of the sources',
    ])
  })
})

describe('figureSchema', () => {
  const base = { ref: 'S1', caption: 'A caption', alt: 'An alt text' }

  it('accepts each kind with its own fields', () => {
    expect(figureSchema.safeParse({ ...base, kind: 'terminal', text: 'npm run dev' }).success).toBe(
      true,
    )
    expect(
      figureSchema.safeParse({ ...base, kind: 'flow', steps: [{ label: 'a' }, { label: 'b' }] })
        .success,
    ).toBe(true)
    expect(
      figureSchema.safeParse({
        ...base,
        kind: 'rows',
        rows: [
          { label: 'Before', steps: [{ label: 'a' }] },
          { label: 'After', steps: [{ label: 'b', size: 2, empty: true }] },
        ],
      }).success,
    ).toBe(true)
    expect(
      figureSchema.safeParse({
        ...base,
        kind: 'bars',
        title: 'Cost',
        bars: [
          { label: 'a', value: 1, display: '1' },
          { label: 'b', value: 2, display: '2' },
        ],
      }).success,
    ).toBe(true)
  })

  it('refuses a flow with one step, more than one highlight, or a long label', () => {
    const flow = { ...base, kind: 'flow' }
    expect(figureSchema.safeParse({ ...flow, steps: [{ label: 'a' }] }).success).toBe(false)
    expect(
      figureSchema.safeParse({
        ...flow,
        steps: [
          { label: 'a', highlight: true },
          { label: 'b', highlight: true },
        ],
      }).success,
    ).toBe(false)
    expect(
      figureSchema.safeParse({ ...flow, steps: [{ label: 'x'.repeat(25) }, { label: 'b' }] })
        .success,
    ).toBe(false)
  })

  it('refuses a bar chart without a title or with a negative value', () => {
    const bars = [
      { label: 'a', value: 1, display: '1' },
      { label: 'b', value: 2, display: '2' },
    ]
    expect(figureSchema.safeParse({ ...base, kind: 'bars', bars }).success).toBe(false)
    expect(
      figureSchema.safeParse({
        ...base,
        kind: 'bars',
        title: 'Cost',
        bars: [{ label: 'a', value: -1, display: '-1' }, bars[1]],
      }).success,
    ).toBe(false)
  })

  it('refuses a panel figure with no text', () => {
    expect(figureSchema.safeParse({ ...base, kind: 'code' }).success).toBe(false)
  })
})

describe('placeFigures', () => {
  it('turns each mark into the image the site serves and its cited caption', () => {
    expect(placeFigures(markdown, [tree], 'build-an-agent')).toBe(
      '## Create it\n\nRun the creator [S1].\n\n' +
        '![A folder tree with src/app/page.tsx and src/server/agents/chat.ts](/blog/build-an-agent-1.webp)\n\n' +
        '*The folders the starter creates* [S1]\n\nThen open the folder [S1].',
    )
  })
})

describe('withoutFigureMarks', () => {
  it('drops the mark lines, which state nothing to cite', () => {
    expect(withoutFigureMarks(markdown)).toBe(
      '## Create it\n\nRun the creator [S1].\n\n\n\nThen open the folder [S1].',
    )
  })
})

describe('imagePathsOf', () => {
  it('lists the local images a body shows', () => {
    expect(imagePathsOf('![a](/blog/x-1.webp) and ![b](/blog/x-2.webp)')).toEqual([
      '/blog/x-1.webp',
      '/blog/x-2.webp',
    ])
  })
})

describe('figurePath', () => {
  it('numbers figures after the slug, beside the cover', () => {
    expect(figurePath('build-an-agent', 2)).toBe('/blog/build-an-agent-2.webp')
  })
})
