import { jobBackend } from '../db/job-backend'
import { getDb } from '../db'
import { answerNow } from '../meetings/answer-now'
import { routeSlackReply, type SlackReplyOutcome } from '../meetings/slack-replies'
import { slackOwnerIdFrom } from '../team-chat/inbox'
import { postMeetingMessage } from './meeting-mirror'
import type { SlackMessage } from './webhook'

/**
 * Hands a Slack message to the meeting its thread mirrors, in the running app: a question starts
 * its answer at once in this process and queues the `meeting-answer` job behind it, as the panel's
 * route does, and a refusal is posted in the thread as the app.
 */
export function slackMeetingReply(message: SlackMessage): Promise<SlackReplyOutcome> {
  return routeSlackReply(
    getDb(),
    {
      teamId: message.teamId,
      channelId: message.channelId,
      threadTs: message.threadTs,
      ts: message.ts,
      userId: message.userId,
      text: message.text.replaceAll(`<@${message.botUserId}>`, ' ').trim(),
    },
    {
      ownerId: slackOwnerIdFrom(),
      onQuestion: async (messageId, projectId) => {
        await jobBackend().enqueue({
          name: 'meeting-answer',
          input: { messageId, projectId },
          idempotencyKey: `meeting-answer:${messageId}`,
        })
        answerNow(messageId, projectId)
      },
      say: async (text) => {
        if (!message.threadTs) return
        await postMeetingMessage({
          teamId: message.teamId,
          channelId: message.channelId,
          threadTs: message.threadTs,
          text,
        })
      },
      log: (line) => console.warn(line),
    },
  )
}
