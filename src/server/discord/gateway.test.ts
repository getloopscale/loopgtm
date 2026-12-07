import type { MessageEvent } from 'loopzero-gateway'
import { describe, expect, it, vi } from 'vitest'

import { onDiscordEvent } from './gateway'

const event = (
  change: { text?: string; addressed?: boolean; dm?: boolean; thread?: boolean } = {},
) => {
  const made: MessageEvent = {
    id: 'dc-C1-M1',
    platform: 'discord',
    sender: { id: 'U1', username: 'ana', displayName: 'Ana' },
    channel: { id: 'C1', type: change.dm ? 'dm' : change.thread ? 'thread' : 'group' },
    text: change.text ?? '<@BOT> hello',
    receivedAt: 0,
    ...(change.addressed === undefined ? {} : { addressed: change.addressed }),
    discord: { guildId: change.dm ? null : 'G1', channelId: 'C1', messageId: 'M1', raw: {} },
  }
  return made
}

function deps(change: { botUserId?: string | undefined; fail?: Error } = {}) {
  const enqueue = vi.fn(async () => {
    if (change.fail) throw change.fail
    return { jobId: 'j1' }
  })
  const error = vi.fn()
  const botUserId = 'botUserId' in change ? change.botUserId : 'BOT'
  return { enqueue, error, botUserId: () => botUserId }
}

describe('listening to Discord', () => {
  it('queues a mention of the bot in a channel', async () => {
    const d = deps()

    await onDiscordEvent(d)(event({ addressed: true }))

    expect(d.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 'M1', addressed: true }),
    )
  })

  it('drops a channel message that does not mention the bot, with no job', async () => {
    const d = deps()

    await onDiscordEvent(d)(event({ text: 'lunch?', addressed: false }))

    expect(d.enqueue).not.toHaveBeenCalled()
  })

  it('queues a thread message without a mention, which the turn decides on', async () => {
    const d = deps()

    await onDiscordEvent(d)(event({ thread: true, text: 'shorter', addressed: false }))

    expect(d.enqueue).toHaveBeenCalledOnce()
  })

  it('queues a direct message', async () => {
    const d = deps()

    await onDiscordEvent(d)(event({ dm: true, text: 'hi' }))

    expect(d.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ guildId: null, channelType: 'dm' }),
    )
  })

  it('queues nothing before the bot knows its own id', async () => {
    const d = deps({ botUserId: undefined })

    await onDiscordEvent(d)(event({ addressed: true }))

    expect(d.enqueue).not.toHaveBeenCalled()
  })

  it('names the message that could not be queued, and fails', async () => {
    const d = deps({ fail: new Error('database is down') })

    await expect(onDiscordEvent(d)(event({ addressed: true }))).rejects.toThrow('database is down')
    expect(d.error).toHaveBeenCalledWith('discord:G1: message M1 was not queued: database is down')
  })
})
