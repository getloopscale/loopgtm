import { approvalTapJob, readApprovalData, type ApprovalTapJob } from '../bots/approvals'
import type { ButtonPress } from './updates'

/**
 * Applies a tap on a bot's Approve or Deny button in Telegram: the owner's tap is queued for the
 * `bot-approval` job, once per request, and the buttons come off the message; anyone else's tap
 * decides nothing. A button that is not an approval's is left to the card handler.
 */
export async function pressApprovalButton(
  press: ButtonPress,
  deps: {
    ownerId: number | null
    enqueue: (job: ApprovalTapJob) => Promise<unknown>
    answer: (callbackId: string, text: string) => Promise<void>
    clearButtons: (chatId: number, messageId: number) => Promise<void>
  },
): Promise<'queued' | 'refused' | 'not_ours'> {
  const tap = readApprovalData(press.data)
  if (!tap) return 'not_ours'
  if (deps.ownerId === null || press.fromId !== deps.ownerId) {
    await deps.answer(press.callbackId, 'Only the owner can approve this')
    return 'refused'
  }
  await deps.enqueue(approvalTapJob({ ...tap, by: `telegram:${press.fromId}` }))
  await deps.answer(
    press.callbackId,
    tap.approved ? 'Approved. Starting it now.' : 'Denied. It will not start.',
  )
  await deps.clearButtons(press.chatId, press.messageId)
  return 'queued'
}
