import { describe, expect, it } from 'vitest'

import { APPROVAL_JOB } from '../bots/approvals'
import { pressApprovalButton } from './approval-press'

const press = (data: string, fromId = 7) => ({
  updateId: 1,
  callbackId: 'cb-1',
  fromId,
  chatId: -1001,
  messageId: 55,
  data,
})

function deps() {
  const toasts: string[] = []
  const cleared: [number, number][] = []
  const jobs: { name: string; input: unknown; idempotencyKey?: string }[] = []
  return {
    toasts,
    cleared,
    jobs,
    deps: {
      ownerId: 7,
      enqueue: async (job: { name: string; input: unknown; idempotencyKey?: string }) =>
        void jobs.push(job),
      answer: async (_: string, text: string) => void toasts.push(text),
      clearButtons: async (chatId: number, messageId: number) =>
        void cleared.push([chatId, messageId]),
    },
  }
}

describe("the owner's tap on an approval button in Telegram", () => {
  it('queues the answer once per request, and takes the buttons off', async () => {
    const d = deps()
    const outcome = await pressApprovalButton(press('task:yes:a1'), d.deps)
    expect(outcome).toBe('queued')
    expect(d.jobs).toEqual([
      {
        name: APPROVAL_JOB,
        input: { approvalId: 'a1', approved: true, by: 'telegram:7' },
        idempotencyKey: 'approval-tap:a1',
      },
    ])
    expect(d.toasts).toEqual(['Approved. Starting it now.'])
    expect(d.cleared).toEqual([[-1001, 55]])
  })

  it('takes a denial the same way', async () => {
    const d = deps()
    await pressApprovalButton(press('task:no:a1'), d.deps)
    expect(d.jobs[0]!.input).toEqual({ approvalId: 'a1', approved: false, by: 'telegram:7' })
    expect(d.toasts).toEqual(['Denied. It will not start.'])
  })

  it('decides nothing for someone else in the group', async () => {
    const d = deps()
    const outcome = await pressApprovalButton(press('task:yes:a1', 99), d.deps)
    expect(outcome).toBe('refused')
    expect(d.jobs).toEqual([])
    expect(d.cleared).toEqual([])
    expect(d.toasts).toEqual(['Only the owner can approve this'])
  })

  it('leaves any other button to its own handler', async () => {
    const d = deps()
    expect(await pressApprovalButton(press('approve:card-1'), d.deps)).toBe('not_ours')
    expect(d.toasts).toEqual([])
  })
})
