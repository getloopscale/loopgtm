import type { MessageEvent } from 'loopzero-gateway'
import { describe, expect, it } from 'vitest'

import { readDiscordEvent } from './message'

const discordEvent = (
  change: { text?: string; addressed?: boolean; guildId?: string | null } = {},
) => {
  const event: MessageEvent = {
    id: 'dc-C1-M1',
    platform: 'discord',
    sender: { id: 'U1', username: 'ana', displayName: 'Ana' },
    channel: { id: 'C1', type: change.guildId === null ? 'dm' : 'group' },
    text: change.text ?? '<@BOT> hello',
    receivedAt: 0,
    ...(change.addressed === undefined ? {} : { addressed: change.addressed }),
    discord: {
      guildId: change.guildId === undefined ? 'G1' : change.guildId,
      channelId: 'C1',
      messageId: 'M1',
      raw: {},
    },
  }
  return event
}

describe('reading a Discord message for the team', () => {
  it('keeps where it was said, who said it and whether it mentions the bot', () => {
    expect(readDiscordEvent(discordEvent({ addressed: true }), 'BOT')).toEqual({
      messageId: 'M1',
      guildId: 'G1',
      channelId: 'C1',
      channelType: 'group',
      userId: 'U1',
      authorName: 'Ana',
      botUserId: 'BOT',
      addressed: true,
      text: '<@BOT> hello',
    })
  })

  it("trusts the adapter's mark over the text", () => {
    const read = readDiscordEvent(discordEvent({ text: '<@BOT> hi', addressed: false }), 'BOT')
    expect(read?.addressed).toBe(false)
  })

  it('reads the mention from the text when the adapter left the message unmarked', () => {
    const read = readDiscordEvent(discordEvent({ guildId: null, text: 'hi <@!BOT>' }), 'BOT')
    expect(read).toMatchObject({ guildId: null, channelType: 'dm', addressed: true })
  })

  it('gives null for a message from another platform', () => {
    const telegram: MessageEvent = {
      id: 'tg-1',
      platform: 'telegram',
      sender: { id: 'U1' },
      channel: { id: '1', type: 'dm' },
      text: 'hi',
      receivedAt: 0,
      telegram: { chatId: 1, messageId: 1, raw: {} },
    }
    expect(readDiscordEvent(telegram, 'BOT')).toBeNull()
  })
})
