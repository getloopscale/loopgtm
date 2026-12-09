import type { MessageEvent } from 'loopzero-gateway'
import { z } from 'zod'

/** One Discord message for the team, as the `discord-reply` job takes it. */
export const discordMessageSchema = z.object({
  /** Discord's id of the message (a snowflake). */
  messageId: z.string().min(1),
  /** The server it was said in; null for a direct message to the bot. */
  guildId: z.string().min(1).nullable(),
  /** The channel, or the thread when it was said in one. */
  channelId: z.string().min(1),
  channelType: z.enum(['dm', 'group', 'thread']),
  /**
   * The channel a thread was opened in; null outside a thread. Defaults to null so a job queued
   * before the field existed still reads.
   */
  parentChannelId: z.string().min(1).nullable().default(null),
  userId: z.string().min(1),
  authorName: z.string(),
  /** The bot's user id, which people mention as `<@id>`. */
  botUserId: z.string().min(1),
  /** Whether the message mentions the bot. */
  addressed: z.boolean(),
  text: z.string(),
})

export type DiscordMessage = z.infer<typeof discordMessageSchema>

/** The part of discord.js's raw `Message` that names a thread's parent channel. */
const rawThreadSchema = z.object({
  channel: z.object({ parentId: z.string().min(1).nullable().optional() }),
})

/** The channel a thread was opened in, read from the raw discord.js message; null when unknown. */
function parentChannelOf(event: MessageEvent): string | null {
  if (event.platform !== 'discord' || event.channel.type !== 'thread') return null
  const raw = rawThreadSchema.safeParse(event.discord.raw)
  return raw.success ? (raw.data.channel.parentId ?? null) : null
}

/**
 * Reads a gateway event into the job's input, or null for one that is not a person's message
 * from Discord. The adapter already drops bots, webhooks included, so a persona never answers
 * itself.
 */
export function readDiscordEvent(event: MessageEvent, botUserId: string): DiscordMessage | null {
  if (event.platform !== 'discord') return null
  const parsed = discordMessageSchema.safeParse({
    messageId: event.discord.messageId,
    guildId: event.discord.guildId,
    channelId: event.channel.id,
    channelType: event.channel.type,
    parentChannelId: parentChannelOf(event),
    userId: event.sender.id,
    authorName: event.sender.displayName ?? event.sender.username ?? event.sender.id,
    botUserId,
    // The adapter marks a channel message from Discord's own list of mentions; a direct message
    // is left unmarked, and the mention syntax is what is left to read then.
    addressed:
      event.addressed ??
      (event.text.includes(`<@${botUserId}>`) || event.text.includes(`<@!${botUserId}>`)),
    text: event.text,
  })
  return parsed.success ? parsed.data : null
}
