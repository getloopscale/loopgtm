import { describe, expect, it } from 'vitest'

import { CMO_TOOLS, START_TASKS } from '../agents/tools/cmo'
import { currentTimeTool } from '../agents/tools/current-time'
import { BOT_HANDLE, BOT_STAGES, BOT_TOOLS, PRESET_BOTS, TURN_BUILT_TOOLS } from './presets'

describe('the preset team', () => {
  it('has one bot for each of the seven stages, from trends to measurement', () => {
    expect(PRESET_BOTS.map((b) => b.stage).sort()).toEqual([...BOT_STAGES].sort())
  })

  it('gives every bot a distinct handle a person can type after @', () => {
    const handles = PRESET_BOTS.map((b) => b.handle)
    expect(new Set(handles).size).toBe(handles.length)
    for (const handle of handles) expect(handle).toMatch(BOT_HANDLE)
  })

  it('names only tools the chat agent really has', () => {
    const real = new Set([
      ...[...CMO_TOOLS, currentTimeTool].map((t) => t.name),
      ...TURN_BUILT_TOOLS,
    ])
    expect(BOT_TOOLS.filter((name) => !real.has(name))).toEqual([])
    for (const bot of PRESET_BOTS) {
      expect(bot.tools.filter((name) => !BOT_TOOLS.includes(name))).toEqual([])
    }
  })

  it('lets a bot start only tasks that start_task knows', () => {
    for (const bot of PRESET_BOTS) {
      expect(bot.tasks.filter((task) => !START_TASKS.includes(task))).toEqual([])
    }
  })

  it('gives start_task to exactly the bots that have tasks to start', () => {
    for (const bot of PRESET_BOTS) {
      expect(bot.tools.includes('start_task')).toBe(bot.tasks.length > 0)
    }
  })

  it('lets every bot read what the tasks it starts produce', () => {
    const reader: Record<string, string> = {
      news: 'read_news',
      'seo-audit': 'latest_audit',
      'track-ranks': 'rankings',
      geo: 'geo_visibility',
    }
    for (const bot of PRESET_BOTS) {
      for (const task of bot.tasks) {
        const tool = reader[task]
        if (tool) expect(bot.tools, `@${bot.handle} starts ${task}`).toContain(tool)
      }
    }
  })

  it('lets @pixel read the brand kit and propose changes to it, and nobody else', () => {
    const withBrand = PRESET_BOTS.filter((b) => b.tools.includes('propose_brand_change'))
    expect(withBrand.map((b) => b.handle)).toEqual(['pixel'])
    expect(withBrand[0]!.tools).toContain('read_brand')
    const drawing = PRESET_BOTS.filter((b) => b.tools.includes('propose_symbol'))
    expect(drawing.map((b) => b.handle)).toEqual(['pixel'])
  })

  it('writes a voice and instructions for every bot', () => {
    for (const bot of PRESET_BOTS) {
      expect(bot.name.trim()).not.toBe('')
      expect(bot.role.trim()).not.toBe('')
      expect(bot.voice.trim()).not.toBe('')
      expect(bot.instructions.trim()).not.toBe('')
    }
  })
})
