import { avatarPath } from '../bots/avatar'
import { getDb } from '../db'
import { projectSlackDestination } from '../meetings/delivery'
import type { SlackMirrorDeps, SlackMirrorPost } from '../meetings/slack-mirror'
import { publicOrigin } from '../oauth-state'
import { slackOwnerIdFrom } from '../team-chat/inbox'
import { SLACK_POSTS_AS_BOTS } from './install'
import { findWorkspace, readBotToken, slackTokenStore } from './workspaces'

/** Raised when a meeting's message cannot go out in Slack: no workspace, or Slack gave no id. */
export class MeetingSlackPostError extends Error {
  constructor(teamId: string, message: string) {
    super(`Slack workspace ${teamId}: ${message}`)
    this.name = 'MeetingSlackPostError'
  }
}

/**
 * Posts one message of a meeting's thread with the workspace's token, read for each post so a
 * workspace disconnected in Setup stops receiving at once. A Slack refusal rises.
 */
export async function postMeetingMessage(
  post: SlackMirrorPost,
): Promise<{ channelId: string; ts: string }> {
  const workspace = await findWorkspace(getDb(), post.teamId)
  const token = await readBotToken(slackTokenStore(), post.teamId)
  if (!workspace || !token) throw new MeetingSlackPostError(post.teamId, 'not connected any more')
  const { WebClient } = await import('@slack/web-api')
  const sent = await new WebClient(token).chat.postMessage({
    channel: post.channelId,
    ...(post.threadTs ? { thread_ts: post.threadTs } : {}),
    text: post.text,
    ...(post.persona?.username ? { username: post.persona.username } : {}),
    ...(post.persona?.iconUrl ? { icon_url: post.persona.iconUrl } : {}),
  })
  if (typeof sent.ts !== 'string' || typeof sent.channel !== 'string') {
    throw new MeetingSlackPostError(post.teamId, 'chat.postMessage gave no channel or timestamp')
  }
  return { channelId: sent.channel, ts: sent.ts }
}

/** The face of a bot as Slack fetches it, from the panel's public address. */
export function botAvatarUrl(bot: Parameters<typeof avatarPath>[0]): string {
  return `${publicOrigin(process.env)}${avatarPath(bot)}`
}

/** What the meeting's Slack thread needs in the running app. */
export function meetingMirrorDeps(): SlackMirrorDeps {
  return {
    post: postMeetingMessage,
    customize: SLACK_POSTS_AS_BOTS,
    slack: (projectId) => projectSlackDestination(getDb(), projectId, slackOwnerIdFrom()),
    avatarUrl: botAvatarUrl,
    origin: publicOrigin(process.env),
    log: (line) => console.warn(line),
  }
}
