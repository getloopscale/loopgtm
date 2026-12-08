import { defineJob, type JobDefinition } from 'loopzero/server/jobs'
import { createTestJobQueue, type TestJobQueue } from 'loopzero/testing'
import pg from 'pg'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import slackReply from '../jobs/slack-reply'
import telegramReply from '../jobs/telegram-reply'
import type { SlackMessage } from '../slack/webhook'
import type { TelegramMessage } from '../telegram/updates'
import { queueSlackMessage, queueTelegramMessage } from './inbox'

/**
 * The chat inbox against a real Postgres: a message is a job before the platform hears back, the
 * messages of one conversation wait for each other and reach the reply job together, and a
 * platform that delivers an event again after it was answered gets no second answer.
 */

const url = process.env.DATABASE_URL

const slack = (eventId: string, text: string, over: Partial<SlackMessage> = {}): SlackMessage => ({
  eventId,
  teamId: 'T1',
  botUserId: 'UBOT',
  channelId: 'D1',
  channelType: 'dm',
  userId: 'U1',
  ts: `1.${eventId}`,
  threadTs: null,
  text,
  ...over,
})

const telegram = (updateId: number, text: string, chatId = 42): TelegramMessage => ({
  updateId,
  chatId,
  chatType: 'private',
  messageId: updateId,
  fromId: 42,
  text,
})

/** The production job's queue settings with a handler that records what one run receives. */
function recording<T>(job: JobDefinition<T>, runs: T[][]): JobDefinition {
  return defineJob(job.name, {
    batch: job.batch,
    maxAttempts: job.maxAttempts,
    handler: ({ inputs }) => {
      runs.push(inputs as T[])
    },
  })
}

describe.skipIf(!url)('the chat inbox', () => {
  let pool: pg.Pool
  let jobs: TestJobQueue | undefined

  beforeAll(() => {
    pool = new pg.Pool({ connectionString: url })
  })

  afterEach(async () => {
    await jobs?.close()
    jobs = undefined
  })

  afterAll(async () => {
    await pool.end()
  })

  it('hands three Slack messages of one conversation to one reply run', async () => {
    const runs: SlackMessage[][] = []
    jobs = await createTestJobQueue({ pool, jobs: [recording(slackReply, runs)] })

    for (const [id, text] of [
      ['E1', 'one'],
      ['E2', 'two'],
      ['E3', 'three'],
    ]) {
      await queueSlackMessage(jobs.backend, slack(id, text))
    }
    await jobs.drain()

    expect(runs.map((run) => run.map((m) => m.text))).toEqual([['one', 'two', 'three']])
  })

  it('answers two Slack conversations apart', async () => {
    const runs: SlackMessage[][] = []
    jobs = await createTestJobQueue({ pool, jobs: [recording(slackReply, runs)] })

    await queueSlackMessage(jobs.backend, slack('E1', 'here'))
    await queueSlackMessage(jobs.backend, slack('E2', 'there', { channelId: 'D2' }))
    await jobs.drain()

    expect(runs).toHaveLength(2)
  })

  it('does not answer a Slack event delivered again after it was answered', async () => {
    const runs: SlackMessage[][] = []
    jobs = await createTestJobQueue({ pool, jobs: [recording(slackReply, runs)] })

    await queueSlackMessage(jobs.backend, slack('E1', 'hi'))
    await jobs.drain()
    await queueSlackMessage(jobs.backend, slack('E1', 'hi'))
    await jobs.drain()

    expect(runs).toHaveLength(1)
  })

  it('hands three Telegram messages of one chat to one reply run', async () => {
    const runs: TelegramMessage[][] = []
    jobs = await createTestJobQueue({ pool, jobs: [recording(telegramReply, runs)] })

    for (const [id, text] of [
      [1, 'one'],
      [2, 'two'],
      [3, 'three'],
    ] as const) {
      await queueTelegramMessage(jobs.backend, telegram(id, text))
    }
    await jobs.drain()

    expect(runs.map((run) => run.map((m) => m.text))).toEqual([['one', 'two', 'three']])
  })

  it('does not answer a Telegram update delivered again after it was answered', async () => {
    const runs: TelegramMessage[][] = []
    jobs = await createTestJobQueue({ pool, jobs: [recording(telegramReply, runs)] })

    await queueTelegramMessage(jobs.backend, telegram(9, 'hi'))
    await jobs.drain()
    await queueTelegramMessage(jobs.backend, telegram(9, 'hi'))
    await jobs.drain()

    expect(runs).toHaveLength(1)
  })
})
