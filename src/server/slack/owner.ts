import { z } from 'zod'

import { getDb } from '../db'
import { slackOwnerIdFrom } from '../team-chat/inbox'
import { findWorkspace, readBotToken, slackTokenStore } from './workspaces'
import type { CardBlock } from './cards'

/** Raised when a message for the owner cannot go out in Slack: no owner set, or no workspace. */
export class OwnerSlackError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OwnerSlackError'
  }
}

type Message = { text: string; blocks?: readonly CardBlock[] }
/** A message Slack took: where it is, so it can be updated or answered in its thread. */
export type SlackMessageRef = { channelId: string; ts: string }

/** Slack's answers for a channel the app cannot post in: gone, archived, or never joined. */
const CLOSED_CHANNEL = new Set(['channel_not_found', 'not_in_channel', 'is_archived'])

const platformError = z.object({ data: z.object({ error: z.string() }) })

/** The code Slack refused a call with, or null for any other failure. */
export function slackRefusal(error: unknown): string | null {
  const parsed = platformError.safeParse(error)
  return parsed.success ? parsed.data.data.error : null
}

async function clientFor(teamId: string) {
  const workspace = await findWorkspace(getDb(), teamId)
  const token = await readBotToken(slackTokenStore(), teamId)
  if (!workspace || !token) {
    throw new OwnerSlackError(`Slack workspace ${teamId} is not connected any more`)
  }
  const { WebClient } = await import('@slack/web-api')
  return new WebClient(token)
}

const blocksOf = (message: Message) => (message.blocks ? { blocks: [...message.blocks] } : {})

/** Posts a message in a channel, or under another message. A Slack refusal rises. */
export async function postToChannel(
  teamId: string,
  channelId: string,
  message: Message,
  threadTs?: string,
): Promise<SlackMessageRef> {
  const client = await clientFor(teamId)
  const sent = await client.chat.postMessage({
    channel: channelId,
    text: message.text,
    ...blocksOf(message),
    ...(threadTs ? { thread_ts: threadTs } : {}),
  })
  if (typeof sent.ts !== 'string' || typeof sent.channel !== 'string') {
    throw new OwnerSlackError('chat.postMessage gave no channel or timestamp')
  }
  return { channelId: sent.channel, ts: sent.ts }
}

/**
 * Posts a message to the owner's direct messages with the app in a workspace. A Slack refusal or a
 * network failure rises, so the job that sent it tries again.
 */
export async function postToOwner(teamId: string, message: Message): Promise<SlackMessageRef> {
  const ownerId = slackOwnerIdFrom()
  if (!ownerId) throw new OwnerSlackError('SLACK_OWNER_USER_ID is not set')
  return postToChannel(teamId, ownerId, message)
}

/**
 * Posts a card in the publishing channel. When the app cannot post there any more, the card goes to
 * the owner's direct messages instead, so a post never waits where nobody sees it.
 */
export async function postToChannelOrOwner(
  teamId: string,
  channelId: string,
  message: Message,
  post: { channel: typeof postToChannel; owner: typeof postToOwner } = {
    channel: postToChannel,
    owner: postToOwner,
  },
): Promise<SlackMessageRef> {
  try {
    return await post.channel(teamId, channelId, message)
  } catch (error) {
    const code = slackRefusal(error)
    if (code === null || !CLOSED_CHANNEL.has(code)) throw error
    console.warn(JSON.stringify({ event: 'slack_publish_channel_closed', teamId, channelId, code }))
    return post.owner(teamId, message)
  }
}

/** Replaces what a message shows, buttons included. */
export async function updateMessage(
  teamId: string,
  ref: SlackMessageRef,
  message: Message,
): Promise<void> {
  const client = await clientFor(teamId)
  await client.chat.update({
    channel: ref.channelId,
    ts: ref.ts,
    text: message.text,
    blocks: [...(message.blocks ?? [])],
  })
}
