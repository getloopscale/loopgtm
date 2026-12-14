import { describe, expect, it } from 'vitest'

import { START_TASKS } from '../agents/tools/cmo'
import { BOT_HANDLE, BOT_TOOLS, PRESET_BOTS } from './presets'
import { BOT_TEMPLATES, findTemplate } from './templates'

describe('the teammates the New bot window suggests', () => {
  it('each get a handle a person can type, and none clashes with a preset bot', () => {
    const presets = new Set(PRESET_BOTS.map((b) => b.handle))
    const ids = BOT_TEMPLATES.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) {
      expect(id).toMatch(BOT_HANDLE)
      expect(presets.has(id)).toBe(false)
    }
  })

  it('use only tools a bot may have and tasks start_task knows', () => {
    for (const template of BOT_TEMPLATES) {
      expect(template.tools.filter((name) => !BOT_TOOLS.includes(name))).toEqual([])
      expect(template.tasks.filter((task) => !START_TASKS.includes(task))).toEqual([])
    }
  })

  it('get start_task exactly when they have tasks to start', () => {
    for (const template of BOT_TEMPLATES) {
      expect(template.tools.includes('start_task')).toBe(template.tasks.length > 0)
    }
  })
})

describe('the X specialist', () => {
  it('reads X and queues the posts it writes, so a plan can turn into cards', () => {
    const talon = findTemplate('talon')
    expect(talon?.tools).toEqual(expect.arrayContaining(['search_x', 'queue_x_post']))
  })

  it('writes the blog article first, so X can point to it', () => {
    expect(findTemplate('talon')?.tools).toContain('write_article')
  })
})

describe('the LinkedIn specialist', () => {
  it('writes the LinkedIn posts, so article summaries come to it, and reads their metrics', () => {
    expect(findTemplate('ledger')?.tasks).toEqual(['linkedin-posts', 'post-metrics'])
  })

  it('queues the posts it writes itself, after the owner picks the hook', () => {
    expect(findTemplate('ledger')?.tools).toEqual(
      expect.arrayContaining(['queue_linkedin_post', 'pending_cards', 'read_document']),
    )
  })
})
