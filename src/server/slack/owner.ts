import { getDb } from '../db'
import { slackOwnerIdFrom } from '../team-chat/inbox'
import { findWorkspace, readBotToken, slackTokenStore } from './workspaces'

/** Raised when a message for the owner cannot go out in Slack: no owner set, or no workspace. */
export class OwnerSlackError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OwnerSlackError'
  }
}

/**
 * Posts a message to the owner's direct messages with the app in a workspace. A Slack refusal or a
 * network failure rises, so the job that sent it tries again.
 */
export async function postToOwner(
  teamId: string,
  message: { text: string; blocks?: readonly object[] },
): Promise<void> {
  const ownerId = slackOwnerIdFrom()
  if (!ownerId) throw new OwnerSlackError('SLACK_OWNER_USER_ID is not set')
  const workspace = await findWorkspace(getDb(), teamId)
  const token = await readBotToken(slackTokenStore(), teamId)
  if (!workspace || !token) {
    throw new OwnerSlackError(`Slack workspace ${teamId} is not connected any more`)
  }
  const { WebClient } = await import('@slack/web-api')
  await new WebClient(token).chat.postMessage({
    channel: ownerId,
    text: message.text,
    ...(message.blocks ? { blocks: [...message.blocks] } : {}),
  })
}
