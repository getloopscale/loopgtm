import { executeWebRequest } from 'loopzero/server/http'
import { describe, expect, it, vi } from 'vitest'

const PROJECT = '77777777-7777-4777-8777-777777777777'

vi.mock('../../../../db', () => ({ getDb: () => ({}) }))
vi.mock('../../../../team/store', () => ({
  roleIn: vi.fn(async (_db: unknown, projectId: string, login: string) =>
    projectId === PROJECT && login === 'viewer1' ? 'viewer' : null,
  ),
  memberProjects: vi.fn(async () => [PROJECT]),
  projectOfDraft: vi.fn(async () => null),
}))

const uploads = await import('./uploads')
const { memberSubject } = await import('../../../../panel/policy')

describe('POST /api/projects/:id/brand/uploads', () => {
  it('answers 403 to a viewer of the project', async () => {
    const body = {
      kind: 'logo',
      mode: 'onLight',
      data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64'),
    }
    const res = await executeWebRequest(
      new Request(`http://localhost/api/projects/${PROJECT}/brand/uploads`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      uploads,
      {
        csrfMode: 'off',
        params: { id: PROJECT },
        middleware: [
          (_request, context) => {
            context.subject = memberSubject('viewer1')
          },
        ],
      },
    )
    expect(res.status).toBe(403)
  })
})
