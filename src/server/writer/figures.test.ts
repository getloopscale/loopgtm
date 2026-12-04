import { describe, expect, it } from 'vitest'

import {
  checkFigures,
  figurePath,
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
