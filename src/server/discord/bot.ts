/**
 * The one Discord bot of this server process. The daemon opens its socket to receive messages; the
 * `discord-reply` job posts through the same client, so a process never holds two sessions with
 * Discord, which would deliver every message twice.
 */
import { Routes } from 'discord.js'
import { DiscordAdapter } from 'loopzero-gateway-discord'

/** Raised when the bot is needed and `DISCORD_BOT_TOKEN` is not set. */
export class DiscordNotConfiguredError extends Error {
  constructor() {
    super('DISCORD_BOT_TOKEN is not set; the Discord bot cannot run')
    this.name = 'DiscordNotConfiguredError'
  }
}

let bot: DiscordAdapter | null = null

/**
 * The process's Discord adapter, made on first use. Channel messages reach the handler whether or
 * not they mention the bot, because a reply in a thread a teammate answered in needs no mention;
 * the team turn decides what to answer.
 */
export function discordBot(env: NodeJS.ProcessEnv = process.env): DiscordAdapter {
  const token = env.DISCORD_BOT_TOKEN
  if (!token) throw new DiscordNotConfiguredError()
  if (bot === null) {
    bot = new DiscordAdapter({ token, requireMention: false })
    // Posting goes through REST, which works before the socket is up (or in a process that never
    // opens one), so a job is not tied to the daemon having connected.
    bot.getBot().rest.setToken(token)
  }
  return bot
}

/** Makes the bot leave a server, as when its owner disconnects it in Setup. */
export async function leaveGuild(guildId: string): Promise<void> {
  await discordBot().getBot().rest.delete(Routes.userGuild(guildId))
}
