import { describe, expect, it, vi } from 'vitest'

import { destinationOfPlace, reminderTool, REMINDER_JOB, ReminderError } from './reminders'

const now = new Date('2026-12-09T12:00:00Z')
const place = {
  projectId: 'p1',
  handle: 'gauge',
  channel: 'group' as const,
  chatKey: 'telegram:-1001:32',
}

describe('where a reminder speaks', () => {
  it('speaks in the Telegram topic the conversation was in', () => {
    expect(destinationOfPlace({ ...place, chatKey: 'telegram:-1001:32' }, null)).toEqual({
      platform: 'telegram',
      chatId: -1001,
      topicId: 32,
    })
  })

  it('speaks in a Telegram group without topics', () => {
    expect(destinationOfPlace({ ...place, chatKey: 'telegram:-1001' }, null)).toEqual({
      platform: 'telegram',
      chatId: -1001,
    })
  })

  it('speaks in the Slack thread the conversation was in', () => {
    expect(destinationOfPlace({ ...place, chatKey: 'slack:T1:C1:1796.01' }, null)).toEqual({
      platform: 'slack',
      teamId: 'T1',
      channelId: 'C1',
      threadTs: '1796.01',
    })
  })

  it("speaks in the owner's private Telegram chat", () => {
    expect(destinationOfPlace({ ...place, channel: 'telegram', chatKey: null }, 777)).toEqual({
      platform: 'telegram',
      chatId: 777,
    })
  })

  it('stays in the app conversation, which the app shows', () => {
    expect(destinationOfPlace({ ...place, channel: 'app', chatKey: null }, 777)).toBeNull()
  })
})

describe('the tool that sets a reminder', () => {
  it('queues the reminder as a job for the time asked, with where to speak', async () => {
    const enqueue = vi.fn(async () => ({ jobId: 'j1' }))
    const tool = reminderTool(place, { enqueue, now: () => now })
    const said = await tool.handler({
      at: '2026-12-11T12:00:00Z',
      about: 'Check whether the launch post got signups.',
    })
    expect(enqueue).toHaveBeenCalledWith({
      name: REMINDER_JOB,
      runAt: new Date('2026-12-11T12:00:00Z'),
      input: {
        ...place,
        about: 'Check whether the launch post got signups.',
        setAt: now.toISOString(),
      },
    })
    expect(String(said)).toMatch(/2026-12-11/)
  })

  it('refuses a time that has passed', async () => {
    const tool = reminderTool(place, { enqueue: vi.fn(), now: () => now })
    await expect(tool.handler({ at: '2026-12-08T12:00:00Z', about: 'x' })).rejects.toThrow(
      ReminderError,
    )
  })

  it('refuses a time more than 90 days away', async () => {
    const tool = reminderTool(place, { enqueue: vi.fn(), now: () => now })
    await expect(tool.handler({ at: '2027-06-01T12:00:00Z', about: 'x' })).rejects.toThrow(
      /90 days/,
    )
  })

  it('tells the bot what time it is now, so it can count from it', () => {
    const tool = reminderTool(place, { enqueue: vi.fn(), now: () => now })
    expect(tool.description).toContain(now.toISOString())
  })
})
