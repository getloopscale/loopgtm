import { channelRendering } from 'loopzero-gateway'

import { slackBlocks, type SlackBlock } from '../analysis/delivery'
import type { Bot } from '../bots/store'
import { readRequest } from '../team-chat/request'
import { answerInChat, type TeamTurnDeps } from '../team-chat/turn'
import type { SlackMessage } from './webhook'
import type { SlackWorkspace } from './workspaces'

/** A message posted in Slack: where, in which thread, and under whose name and face. */
export type SlackPost = {
  channelId: string
  /** The thread to answer in; null posts in the conversation itself (a direct message). */
  threadTs: string | null
  text: string
  persona?: { username: string; iconUrl: string }
  /** Blocks shown in place of the text, which then only serves notifications. */
  blocks?: SlackBlock[]
}

/** What a Slack turn needs from the database, the models and Slack. */
export type SlackTurnDeps = Pick<
  TeamTurnDeps,
  'team' | 'choose' | 'ask' | 'noteSent' | 'warn' | 'answerLink'
> & {
  /** The signed public address of a chart's image, which Slack fetches to show it. */
  chartUrl?: (replyId: string, ref: string) => string
  workspace: (teamId: string) => Promise<SlackWorkspace | null>
  /** The teammate that last answered in a conversation, or null when none did. */
  lastBotInChat: (projectId: string, chatKey: string) => Promise<string | null>
  /** The person's name in the workspace, for the team to know who asked. */
  authorName: (teamId: string, userId: string) => Promise<string>
  /** The public address of a teammate's face, which Slack shows beside its messages. */
  avatarUrl: (bot: Bot) => string
  /** Posts in the workspace and gives the posted message's timestamp, its id. */
  post: (teamId: string, post: SlackPost) => Promise<string>
  react: (teamId: string, channelId: string, ts: string, emoji: string) => Promise<void>
  /**
   * Hands a reply in the thread of an active meeting to that meeting; `not_meeting` lets the team
   * answer it as before. Unset, no message goes to a meeting.
   */
  meetingReply?: (message: SlackMessage) => Promise<'meeting' | 'not_meeting'>
}

export type SlackOutcome = 'ignored' | 'not_linked' | 'help' | 'answered' | 'meeting'

/** How the team is mentioned in Slack, for the help text. */
export const SLACK_MENTION = '@LoopGTM'

/**
 * The key a Slack conversation is kept under. In a channel, a thread is the conversation: the
 * app answers a mention in a thread started from that message. A direct message to the app is one
 * conversation, unless it was said in a thread.
 */
export function slackChatKey(message: SlackMessage): string {
  const base = `slack:${message.teamId}:${message.channelId}`
  if (message.threadTs) return `${base}:${message.threadTs}`
  return message.channelType === 'dm' ? base : `${base}:${message.ts}`
}

/**
 * Answers one Slack message with the teammate it is for, under that teammate's name and face, in
 * the thread. A mention of the app or a direct message is always for the team; a reply in a thread
 * without a mention only when a teammate already answered in that thread, so people talking among
 * themselves elsewhere run no model. Naming a teammate (`@quill`) picks who answers; otherwise the
 * one that last answered in the conversation goes on, and the router picks for a new one. A reply
 * in the thread of a meeting still running goes to that meeting instead, and no teammate answers it
 * here.
 */
export async function handleSlackMessage(
  message: SlackMessage,
  deps: SlackTurnDeps,
): Promise<SlackOutcome> {
  const workspace = await deps.workspace(message.teamId)
  if (!workspace) {
    deps.warn(`slack:${message.teamId}: a message arrived from a workspace no project is linked to`)
    return 'not_linked'
  }
  // Before the channel lock: an automatic meeting's thread is in the owner's direct messages.
  if (deps.meetingReply && (await deps.meetingReply(message)) === 'meeting') return 'meeting'
  const chatKey = slackChatKey(message)
  const mention = `<@${message.botUserId}>`
  const direct = message.channelType === 'dm'
  const locked = workspace.answerChannelId
  if (locked !== null && message.channelId !== locked) {
    // Only what would have run the team is written down, so chatter elsewhere leaves no trace.
    if (direct || message.text.includes(mention)) {
      deps.warn(`${chatKey}: this workspace answers only in ${locked}, so nothing was answered`)
    }
    return 'ignored'
  }
  const lastBot = await deps.lastBotInChat(workspace.projectId, chatKey)
  if (!direct && !message.text.includes(mention) && lastBot === null) return 'ignored'

  const threadTs = message.threadTs ?? (direct ? null : message.ts)
  const say = async (text: string, bot?: Bot) =>
    deps.post(message.teamId, {
      channelId: message.channelId,
      threadTs,
      text: channelRendering('slack').translate(text),
      ...(bot ? { persona: { username: bot.name, iconUrl: deps.avatarUrl(bot) } } : {}),
    })

  return answerInChat(
    {
      projectId: workspace.projectId,
      chatKey,
      author: await deps.authorName(message.teamId, message.userId),
      mention: SLACK_MENTION,
      request: readRequest(
        message.text.replaceAll(mention, ' '),
        lastBot === null ? null : chatKey,
      ),
    },
    {
      ...deps,
      // In Slack a conversation is the reply: whoever answered last in it goes on.
      botOfMessage: () => Promise.resolve(lastBot),
      say,
      ...(deps.chartUrl ? { show: showIn(message, threadTs, deps, deps.chartUrl) } : {}),
      react: (emoji) => deps.react(message.teamId, message.channelId, message.ts, emoji),
    },
  )
}

/** Posts an answer's charts and tables in the thread, in the teammate's name, as one message. */
function showIn(
  message: SlackMessage,
  threadTs: string | null,
  deps: SlackTurnDeps,
  chartUrl: (replyId: string, ref: string) => string,
): NonNullable<TeamTurnDeps['show']> {
  return async ({ bot, replyId, pieces, language }) => {
    if (pieces.length === 0) return
    await deps.post(message.teamId, {
      channelId: message.channelId,
      threadTs,
      text: pieces.map((p) => p.title).join(', '),
      persona: { username: bot.name, iconUrl: deps.avatarUrl(bot) },
      blocks: slackBlocks(pieces, language, (ref) => chartUrl(replyId, ref)),
    })
  }
}
