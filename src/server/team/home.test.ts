import { describe, expect, it } from 'vitest'

import { chooseTeamProject } from './home'

describe('the project the marketing team lives in', () => {
  const oldestFirst = ['p1', 'p2', 'p3']

  it('is the oldest project when nothing names one, so a new project never takes the team', () => {
    expect(chooseTeamProject(oldestFirst, {})).toBe('p1')
  })

  it('is TEAM_PROJECT_ID when it names a project', () => {
    expect(chooseTeamProject(oldestFirst, { TEAM_PROJECT_ID: 'p3' })).toBe('p3')
  })

  it('still reads TELEGRAM_PROJECT_ID, the name the setting had before', () => {
    expect(chooseTeamProject(oldestFirst, { TELEGRAM_PROJECT_ID: 'p2' })).toBe('p2')
  })

  it('fails when the variable names a project that does not exist, or there is no project', () => {
    expect(() => chooseTeamProject(oldestFirst, { TEAM_PROJECT_ID: 'gone' })).toThrow(/gone/)
    expect(() => chooseTeamProject([], {})).toThrow(/no project/)
  })
})
