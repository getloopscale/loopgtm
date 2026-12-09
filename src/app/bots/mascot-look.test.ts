import { describe, expect, it } from 'vitest'

import { MASCOT_SHAPES, mascotLook } from './mascot-look'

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
    const shapes = PRESETS.map(
      ([handle, stage]) => mascotLook({ handle, stage, preset: true }).shape,
    )
    expect(new Set(shapes).size).toBe(PRESETS.length)
  })

  it('gives a bot the owner made the same look every time', () => {
    const first = mascotLook({ handle: 'ellis', stage: 'content', preset: false })
    const again = mascotLook({ handle: 'ellis', stage: 'content', preset: false })
    expect(again).toEqual(first)
  })

  it('colors a bot the owner made by the stage it serves', () => {
    const quill = mascotLook({ handle: 'quill', stage: 'content', preset: true })
    const ellis = mascotLook({ handle: 'ellis', stage: 'content', preset: false })
    expect(ellis.color).toBe(quill.color)
  })

  it('draws a bot the owner made with one of the known shapes', () => {
    for (const handle of ['ellis', 'nova', 'harbor', 'x']) {
      const look = mascotLook({ handle, stage: 'custom', preset: false })
      expect(Object.keys(MASCOT_SHAPES)).toContain(look.shape)
      expect(look.color).toMatch(/^#[0-9A-F]{6}$/)
    }
  })

  it('does not give a bot the owner made the accessory of a preset bot', () => {
    const look = mascotLook({ handle: 'scout', stage: 'trends', preset: false })
    expect(look.accessory).toBe(false)
  })
  it('draws the face the owner picked, whatever the handle and stage', () => {
    const look = mascotLook({
      handle: 'ellis',
      stage: 'content',
      preset: false,
      look: { shape: 'gauge', color: 'sky' },
    })
    expect(look).toEqual({
      shape: 'gauge',
      colorName: 'sky',
      color: '#5BC8E8',
      line: '#2A8AA6',
      accessory: true,
    })
  })
})
