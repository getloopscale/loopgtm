import { WebClient } from '@slack/web-api'
import { defineJob } from 'loopzero/server/jobs'
import type { OutboundMessage, SendResult } from 'loopzero-gateway'
import { SlackWorkspaceAdapter } from 'loopzero-gateway-slack/workspace'

import { answerUrl, chartImageUrl } from '../analysis/delivery'
import { askBotForReply, lastBotInChat, notePlatformMessage } from '../bots/conversation'
import { listBots } from '../bots/store'
import { getDb } from '../db'
import { publicOrigin } from '../oauth-state'
import { avatarPath } from '../bots/avatar'
import { slackMeetingReply } from '../slack/meeting-reply'
import { handleSlackMessage, type SlackPost } from '../slack/team-turn'
import { slackMessageSchema } from '../slack/webhook'
import { findWorkspace, readBotToken, slackTokenStore } from '../slack/workspaces'
import {
  CHAT_BATCH,
  CHAT_TURN_SECONDS,
  asOneSlackMessage,
  sentByOwner,
  slackOwnerIdFrom,
} from '../team-chat/inbox'
import { chooseTeammate } from '../team-chat/router'

/** Raised when Slack refuses a call the turn cannot go on without. */
export class SlackCallError extends Error {
  constructor(teamId: string, call: string, code: string, message: string) {
    super(`Slack refused ${call} in ${teamId}: ${code}: ${message}`)
    this.name = 'SlackCallError'
  }
}

function sent(teamId: string, call: string, result: SendResult): string {
  if (!result.ok || result.messageId === undefined) {
    const error = result.error ?? { code: 'no_message_id', message: 'Slack gave no message id' }
    throw new SlackCallError(teamId, call, error.code, error.message)
  }
  return result.messageId
}

/**
 * Answers one Slack conversation's pending messages with the project's team, as one turn. One
 * attempt only: a retry after the answer was posted would post it twice, and a run whose worker
 * stopped is failed rather than run again. The workspace's token is read for each turn, so a
 * workspace disconnected in Setup stops answering at once.
 */
export default defineJob('slack-reply', {
  input: slackMessageSchema,
  maxAttempts: 1,
  // The messages of one conversation sent while it was being answered come in one run.
  batch: CHAT_BATCH,
  maxRunSeconds: CHAT_TURN_SECONDS,
  async handler({ inputs, signal }) {
    const input = asOneSlackMessage(inputs)
    const db = getDb()
    const token = await readBotToken(slackTokenStore(), input.teamId)
    if (!token) {
      console.warn(`slack:${input.teamId}: no bot token for this workspace; the message is left`)
      return
    }
    const adapter = new SlackWorkspaceAdapter({ botToken: token, botUserId: input.botUserId })
    const web = new WebClient(token)
    const origin = publicOrigin(process.env)

    await handleSlackMessage(input, {
      workspace: (teamId) => findWorkspace(db, teamId),
      team: async (projectId) => (await listBots(db, projectId)).filter((b) => b.enabled),
      lastBotInChat: (projectId, key) => lastBotInChat(db, projectId, key),
      choose: (projectId, text, team) =>
        chooseTeammate({ platform: 'slack', projectId, text, team, signal }),
      ask: ({ projectId, handle, text, chat }) =>
        askBotForReply(db, projectId, handle, text, {
          channel: 'group',
          chat: {
            ...chat,
            fromOwner: sentByOwner(
              slackOwnerIdFrom(),
              inputs.map((m) => m.userId),
            ),
          },
          signal,
        }),
      noteSent: (replyId, messageId) => notePlatformMessage(db, replyId, messageId),
      authorName: async (teamId, userId) => {
        try {
          const { user } = await web.users.info({ user: userId })
          return user?.profile?.display_name || user?.real_name || user?.name || userId
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          console.warn(`slack:${teamId}: could not read the name of ${userId}: ${reason}`)
          return userId
        }
      },
      avatarUrl: (bot) => `${origin}${avatarPath(bot)}`,
      answerLink: (projectId, replyId) => answerUrl(origin, projectId, replyId),
      chartUrl: (replyId, ref) => chartImageUrl(origin, replyId, ref),
      post: async (teamId, post: SlackPost) => {
        if (post.blocks) {
          // The adapter posts text only; blocks go through the Web API with the same target.
          try {
            const resp = await web.chat.postMessage({
              channel: post.channelId,
              ...(post.threadTs ? { thread_ts: post.threadTs } : {}),
              text: post.text,
              blocks: post.blocks,
              ...(post.persona
                ? { username: post.persona.username, icon_url: post.persona.iconUrl }
                : {}),
            })
            if (typeof resp.ts !== 'string') {
              throw new SlackCallError(
                teamId,
                'chat.postMessage',
                'no_ts',
                'Slack gave no message id',
              )
            }
            return resp.ts
          } catch (error) {
            if (error instanceof SlackCallError) throw error
            const reason = error instanceof Error ? error.message : String(error)
            throw new SlackCallError(teamId, 'chat.postMessage', 'blocks_refused', reason)
          }
        }
        const out: OutboundMessage = {
          channel: post.threadTs
            ? { id: post.channelId, type: 'thread', topicId: post.threadTs }
            : { id: post.channelId, type: 'dm' },
          text: post.text,
        }
        const result = post.persona
          ? await adapter.sendAs(post.persona, out)
          : await adapter.sendMessage(out)
        return sent(teamId, 'chat.postMessage', result)
      },
      react: async (teamId, channelId, ts, emoji) => {
        sent(teamId, 'reactions.add', await adapter.react(channelId, ts, emoji))
      },
      warn: (message) => console.warn(message),
      meetingReply: slackMeetingReply,
    })
  },
})
