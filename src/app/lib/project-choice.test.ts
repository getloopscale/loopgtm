// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'

import { pickProject, rememberProject, rememberedProject } from './project-choice'

const project = (id: string, team = false) => ({ id, team })

describe('the project a page opens on', () => {
  afterEach(() => window.localStorage.clear())

  // The API lists the newest first; a project created yesterday must not take over the panel.
  const list = [project('newest'), project('middle'), project('team', true)]

  it('is the one the address names', () => {
    expect(pickProject(list, 'middle', 'newest')?.id).toBe('middle')
  })

  it('is the one the owner chose last when the address names none', () => {
    expect(pickProject(list, null, 'newest')?.id).toBe('newest')
  })

  it('is the team project when nothing was chosen, not the newest project', () => {
    expect(pickProject(list, null, null)?.id).toBe('team')
    expect(pickProject(list, 'gone', 'also-gone')?.id).toBe('team')
  })

  it('is the first project when none holds the team, and none when there is no project', () => {
    expect(pickProject([project('a'), project('b')], null, null)?.id).toBe('a')
    expect(pickProject([], null, null)).toBeUndefined()
  })

  it('remembers the choice in the browser across visits', () => {
    expect(rememberedProject()).toBeNull()
    rememberProject('middle')
    expect(rememberedProject()).toBe('middle')
  })
})
