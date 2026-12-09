import { describe, expect, it } from 'vitest'

import { BOT_COLOR_NAMES } from '../../shared/bot-look'
import { COLOR_EMOJI, inPersona, personaHeader } from './persona'

describe("a bot's header in a group", () => {
  it('carries its face color, its name and its handle', () => {
    const gauge = { handle: 'gauge', name: 'Gauge', stage: 'measurement', preset: true }
    expect(personaHeader(gauge)).toBe('💚 Gauge · @gauge')
  })

  it('follows the face the owner picked', () => {
    const scout = {
      handle: 'scout',
      name: 'Scout',
      stage: 'trends',
      preset: true,
      look: { shape: 'pixel', color: 'pink' } as const,
    }
    expect(personaHeader(scout)).toBe('🩷 Scout · @scout')
  })

  it('gives every face color its own emoji', () => {
    const emojis = BOT_COLOR_NAMES.map((c) => COLOR_EMOJI[c])
    expect(new Set(emojis).size).toBe(BOT_COLOR_NAMES.length)
  })

  it('goes above the answer, which reaches Telegram without Markdown markers', () => {
    const quill = { handle: 'quill', name: 'Quill', stage: 'content', preset: true }
    expect(inPersona(quill, 'Draft **ready**.')).toBe('🟣 Quill · @quill\n\nDraft ready.')
  })
})
