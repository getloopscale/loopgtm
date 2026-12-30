import { BOT_FACE_SHAPES, type BotFaceLook } from 'loopzero-ui/bot-face'
import { describe, expect, it } from 'vitest'

import { botFace, botLookSchema } from './bot-look'

const PRESETS = [
  ['scout', 'trends'],
  ['atlas', 'research'],
  ['compass', 'strategy'],
  ['quill', 'content'],
  ['pixel', 'visual'],
  ['relay', 'publishing'],
  ['gauge', 'measurement'],
] as const

describe('the look of a bot', () => {
  it('gives each bot of the preset team a shape of its own', () => {
    const shapes = PRESETS.map(([handle, stage]) => botFace({ handle, stage, preset: true }).shape)
    expect(new Set(shapes).size).toBe(PRESETS.length)
  })

  it('gives a bot the owner made the same look every time', () => {
    const first = botFace({ handle: 'ellis', stage: 'content', preset: false })
    const again = botFace({ handle: 'ellis', stage: 'content', preset: false })
    expect(again).toEqual(first)
  })

  it('colors a bot the owner made by the stage it serves', () => {
    const quill = botFace({ handle: 'quill', stage: 'content', preset: true })
    const ellis = botFace({ handle: 'ellis', stage: 'content', preset: false })
    expect(ellis.color).toBe(quill.color)
  })

  it('draws a bot the owner made with one of the known shapes', () => {
    for (const handle of ['ellis', 'nova', 'harbor', 'x']) {
      const look = botFace({ handle, stage: 'custom', preset: false })
      expect(BOT_FACE_SHAPES).toContain(look.shape)
    }
  })

  it('does not give a bot the owner made the accessory of a preset bot', () => {
    const look = botFace({ handle: 'scout', stage: 'trends', preset: false })
    expect(look.accessory).toBe(false)
  })

  it('draws the face the owner picked, whatever the handle and stage', () => {
    const look = { shape: 'cat', color: 'sky', hair: 'wave' } as const
    expect(botFace({ handle: 'ellis', stage: 'content', preset: false, look })).toEqual(look)
  })

  it.each([
    ['scout', 'round'],
    ['atlas', 'square'],
    ['compass', 'diamond'],
    ['quill', 'drop'],
    ['pixel', 'pixel'],
    ['relay', 'hexagon'],
    ['gauge', 'dome'],
  ] as const)('keeps the face stored as %s before the shapes had new names', (old, shape) => {
    const look = { shape: old, color: 'sky' } as const
    expect(botFace({ handle: 'ellis', stage: 'content', preset: false, look })).toEqual({
      shape,
      color: 'sky',
    })
    expect(botLookSchema.parse(look)).toEqual({ shape, color: 'sky' })
  })

  it('keeps every choice the picker offers when a face is saved', () => {
    const look = {
      shape: 'cat',
      color: 'sky',
      accessory: false,
      eyes: 'bar',
      hair: 'wave',
      hairColor: 'pink',
      headwear: 'cap',
      item: 'pen',
      finish: 'flat',
      style: 'minimal',
    } as const satisfies Required<BotFaceLook>
    expect(botLookSchema.parse(look)).toEqual(look)
  })

  it('keeps the face of a bot that never had one picked', () => {
    const face = (handle: string, stage: string) => botFace({ handle, stage, preset: false })
    expect(face('ellis', 'content')).toEqual({
      shape: 'pixel',
      color: 'violet',
      accessory: false,
    })
    expect(face('harbor', 'custom')).toEqual({
      shape: 'diamond',
      color: 'yellow',
      accessory: false,
    })
  })
})
