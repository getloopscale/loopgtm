import { describe, expect, it, vi } from 'vitest'

const roles: Record<string, Record<string, 'viewer' | 'editor'>> = {
  'project-a': { viewer1: 'viewer', editor1: 'editor' },
}
vi.mock('../db', () => ({ getDb: () => ({}) }))
vi.mock('../team/store', () => ({
  roleIn: vi.fn(
    async (_db: unknown, projectId: string, login: string) => roles[projectId]?.[login] ?? null,
  ),
  memberProjects: vi.fn(async (_db: unknown, login: string) =>
    Object.entries(roles)
      .filter(([, members]) => members[login])
      .map(([id]) => id),
  ),
  projectOfDraft: vi.fn(async (_db: unknown, draftId: string) =>
    draftId === 'card-a' ? 'project-a' : null,
  ),
}))

const { editCard, editProject, ownerOnly, signedIn, viewProject, visibleProjects } =
  await import('./policy')

const owner = { id: 'owner' }
const member = (login: string) => ({ id: `github:${login}`, login })
const allowed = async (decision: unknown) => (await decision) === true

describe('who may do what on a project', () => {
  it('lets the owner do everything', async () => {
    for (const policy of [viewProject, editProject]) {
      expect(await allowed(policy({ subject: owner, params: { id: 'project-a' } } as never))).toBe(
        true,
      )
    }
    expect(await allowed(ownerOnly({ subject: owner } as never))).toBe(true)
  })

  it('lets a viewer read the project and nothing more', async () => {
    const input = { subject: member('viewer1'), params: { id: 'project-a' } } as never
    expect(await allowed(viewProject(input))).toBe(true)
    expect(await allowed(editProject(input))).toBe(false)
    expect(
      await allowed(editCard({ subject: member('viewer1'), params: { id: 'card-a' } } as never)),
    ).toBe(false)
    expect(await allowed(ownerOnly({ subject: member('viewer1') } as never))).toBe(false)
  })

  it('lets an editor act on the project and its cards, never on the owner settings', async () => {
    const input = { subject: member('editor1'), params: { id: 'project-a' } } as never
    expect(await allowed(viewProject(input))).toBe(true)
    expect(await allowed(editProject(input))).toBe(true)
    expect(
      await allowed(editCard({ subject: member('editor1'), params: { id: 'card-a' } } as never)),
    ).toBe(true)
    expect(await allowed(ownerOnly({ subject: member('editor1') } as never))).toBe(false)
  })

  it('keeps a member out of a project they were not invited to', async () => {
    const input = { subject: member('editor1'), params: { id: 'project-b' } } as never
    expect(await allowed(viewProject(input))).toBe(false)
    expect(await allowed(editProject(input))).toBe(false)
  })

  it('refuses anyone not signed in', async () => {
    for (const policy of [viewProject, editProject, signedIn]) {
      expect(await allowed(policy({ subject: null, params: { id: 'project-a' } } as never))).toBe(
        false,
      )
    }
  })

  it('lists every project for the owner and only the invited ones for a member', async () => {
    expect(await visibleProjects(owner)).toBeNull()
    expect(await visibleProjects(member('viewer1'))).toEqual(['project-a'])
    expect(await visibleProjects(member('stranger'))).toEqual([])
  })
})
