import { describe, expect, it, vi } from 'vitest'

import type { ArticleDraft } from '../writer/write-article'
import { publishedVersions } from './article-versions'

const en: ArticleDraft = {
  title: 'How to build an agent',
  description: 'Build an agent in three steps.',
  body: '## Steps\n\nRun the command. [[1]](https://example.com/a)',
  coverAlt: 'A terminal window.',
}
const pt: ArticleDraft = {
  title: 'Como criar um agente',
  description: 'Crie um agente em três passos.',
  body: '## Passos\n\nRode o comando. [[1]](https://example.com/a)',
  coverAlt: 'Uma janela de terminal.',
}

describe('publishedVersions', () => {
  it('keeps the Portuguese version of the article when the card was not edited', async () => {
    const translate = vi.fn()

    const versions = await publishedVersions(
      { title: en.title, body: en.body },
      { en, 'pt-br': pt },
      translate,
    )

    expect(versions).toEqual({ en, 'pt-br': pt })
    expect(translate).not.toHaveBeenCalled()
  })

  it('translates the Portuguese version again from an edited English body', async () => {
    const edited = '## Steps\n\nRun the command in the project folder. [[1]](https://example.com/a)'
    const retranslated = {
      ...pt,
      body: '## Passos\n\nRode o comando na pasta. [[1]](https://example.com/a)',
    }
    const translate = vi.fn().mockResolvedValue(retranslated)

    const versions = await publishedVersions(
      { title: en.title, body: edited },
      { en, 'pt-br': pt },
      translate,
    )

    expect(translate).toHaveBeenCalledWith({ ...en, body: edited })
    expect(versions).toEqual({ en: { ...en, body: edited }, 'pt-br': retranslated })
  })

  it('translates again when only the title was edited', async () => {
    const translate = vi
      .fn()
      .mockResolvedValue({ ...pt, title: 'Como criar um agente em TypeScript' })

    const versions = await publishedVersions(
      { title: 'How to build an agent in TypeScript', body: en.body },
      { en, 'pt-br': pt },
      translate,
    )

    expect(translate).toHaveBeenCalledWith({ ...en, title: 'How to build an agent in TypeScript' })
    expect(versions['pt-br'].title).toBe('Como criar um agente em TypeScript')
  })

  it('keeps the title of the article when the card has none', async () => {
    const translate = vi.fn()

    const versions = await publishedVersions(
      { title: null, body: en.body },
      { en, 'pt-br': pt },
      translate,
    )

    expect(versions.en.title).toBe(en.title)
    expect(translate).not.toHaveBeenCalled()
  })
})
