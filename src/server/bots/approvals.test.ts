import { describe, expect, it } from 'vitest'

import {
  approvalButtons,
  approvalRequestText,
  hasApprovalButtons,
  readApprovalData,
} from './approvals'

describe('the buttons of a request', () => {
  it('carry the request and the answer, short enough for Telegram, and read back', () => {
    const id = '7f3c2a10-5b1e-4c8d-9a2f-0e6d4b8c1a33'
    const data = approvalButtons(id)
      .flat()
      .map((b) => (b.action.kind === 'callback' ? b.action.data : ''))
    const [approve = '', deny = ''] = data
    expect(Buffer.byteLength(approve)).toBeLessThanOrEqual(64)
    expect(readApprovalData(approve)).toEqual({ approvalId: id, approved: true })
    expect(readApprovalData(deny)).toEqual({ approvalId: id, approved: false })
  })

  it('leave every other button alone', () => {
    expect(readApprovalData('approve:card-1')).toBeNull()
    expect(readApprovalData('task:maybe:a1')).toBeNull()
    expect(readApprovalData('task:yes:')).toBeNull()
  })
})

describe('the text of a request', () => {
  it('names the bot and the task it asks to start', () => {
    expect(
      approvalRequestText('Atlas', {
        toolName: 'start_task',
        input: { projectId: 'p', task: 'crawl' },
      }),
    ).toBe('*Atlas* asks to start the *crawl* task. It starts only once you approve.')
  })

  it('names the kinds of documents asked for', () => {
    expect(
      approvalRequestText('Quill', {
        toolName: 'start_task',
        input: { task: 'write-documents', kinds: ['brand', 'seo'] },
      }),
    ).toContain('*write-documents* task (brand, seo)')
  })
})

describe('where a bot asks before starting a task', () => {
  it('is Telegram and the groups, which have buttons, and not the app or a routine', () => {
    expect(
      ['app', 'telegram', 'group', 'routine', 'handoff'].filter((c) =>
        hasApprovalButtons(c as never),
      ),
    ).toEqual(['telegram', 'group'])
  })
})
