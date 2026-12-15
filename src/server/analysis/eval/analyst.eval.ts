/**
 * The analyst evaluation: asks the real @gauge, on the real model, each reference question a few
 * times about a made up project, and grades every answer by its numbers. Run it with
 * `npm run eval:analyst`; it is left out of `npm test` because it spends model calls.
 *
 * EVAL_RUNS sets the attempts per question (default 3), EVAL_ONLY a comma separated list of
 * question ids, EVAL_HANDLE the bot (default gauge).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { runBotTurn } from '../../bots/agent'
import { MAX_HANDOFFS } from '../../bots/handoff'
import { PRESET_BOTS } from '../../bots/presets'
import type { Bot } from '../../bots/store'
import { agentModel } from '../../models/model'
import { sharedEvalWorld } from './fixture'
import { grade, type Grade } from './grade'
import { QUESTIONS } from './questions'

vi.mock('../../analytics/project', async () => {
  const { sharedEvalWorld: world } = await import('./fixture')
  return { projectAnalytics: async (_id: string, weeks: number) => world().analytics(weeks) }
})
vi.mock('../../ranks/store', async (original) => {
  const { sharedEvalWorld: world } = await import('./fixture')
  return { ...(await original<object>()), rankHistory: async () => world().ranks }
})
vi.mock('../../geo/store', async (original) => {
  const { sharedEvalWorld: world } = await import('./fixture')
  return { ...(await original<object>()), geoHistory: async () => world().geo }
})
vi.mock('../../social/metrics', async (original) => {
  const { sharedEvalWorld: world } = await import('./fixture')
  return {
    ...(await original<object>()),
    postsWithMetrics: async () =>
      world().posts.map((p) => ({ ...p, day: p.publishedAt.slice(0, 10) })),
  }
})
vi.mock('../../audit/run', async (original) => {
  const { sharedEvalWorld: world } = await import('./fixture')
  const audit = world().audit
  return {
    ...(await original<object>()),
    latestAudit: async () => ({
      run: { finishedAt: audit.finishedAt },
      findings: audit.findings,
      speed: [],
    }),
  }
})
// Tools pass getDb() to the functions mocked above, which never read it; any other use fails.
vi.mock('../../db', () => ({
  getDb: () =>
    new Proxy(
      {},
      {
        get: () => {
          throw new Error(
            'The evaluation has no database: a tool that needs one is out of its scope.',
          )
        },
      },
    ),
}))

const PROJECT_ID = '00000000-0000-4000-8000-000000000001'
const RUNS = Number(process.env.EVAL_RUNS ?? 3)
const ONLY = process.env.EVAL_ONLY?.split(',').filter(Boolean)
const HANDLE = process.env.EVAL_HANDLE ?? 'gauge'
const CONCURRENCY = 3

function presetBot(handle: string): Bot {
  const preset = PRESET_BOTS.find((b) => b.handle === handle)
  if (!preset) throw new Error(`No preset bot @${handle}`)
  const now = new Date()
  return {
    id: '00000000-0000-4000-8000-000000000002',
    projectId: PROJECT_ID,
    handle: preset.handle,
    name: preset.name,
    stage: preset.stage,
    role: preset.role,
    voice: preset.voice,
    instructions: preset.instructions,
    tools: [...preset.tools],
    tasks: [...preset.tasks],
    preset: true,
    enabled: true,
    look: null,
    browserProfile: null,
    postsWithXConnection: false,
    lastReadAt: now,
    createdAt: now,
    updatedAt: now,
  }
}

async function pool<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>) {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await work(items[i]!)
      }
    }),
  )
  return out
}

type Attempt = {
  question: string
  attempt: number
  answer: string
  error: string | null
  grade: Grade
  ms: number
  /** Numbers the answer cited, charts it drew, and numbers it sent unverified. */
  cited?: number
  charts?: number
  unverified?: string[]
}

describe('the analyst evaluation', () => {
  it(
    'asks every reference question and grades the numbers of each answer',
    async () => {
      const world = sharedEvalWorld()
      const bot = presetBot(HANDLE)
      const questions = QUESTIONS.filter((q) => !ONLY || ONLY.includes(q.id))
      const jobs = questions.flatMap((q) =>
        Array.from({ length: RUNS }, (_, i) => ({ q, attempt: i + 1 })),
      )

      const attempts = await pool(jobs, CONCURRENCY, async ({ q, attempt }): Promise<Attempt> => {
        const started = Date.now()
        try {
          const reply = await runBotTurn({
            bot,
            project: { id: PROJECT_ID, name: 'Demo', language: 'en' },
            teammates: [],
            message: q.text,
            history: [],
            channel: 'telegram',
            depth: MAX_HANDOFFS,
            ledger: { agent: 'eval', projectId: PROJECT_ID },
            record: async () => {},
            choices: [{ model: agentModel() }],
            sources: world.sources,
          })
          return {
            question: q.id,
            attempt,
            answer: reply.text,
            error: null,
            grade: grade(reply.text, q, world),
            ms: Date.now() - started,
            cited: reply.analysis?.citations.length ?? 0,
            charts: reply.analysis?.charts.length ?? 0,
            unverified: reply.analysis?.unverified ?? [],
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          return {
            question: q.id,
            attempt,
            answer: '',
            error: message,
            grade: { pass: false, missing: q.expect(world), invented: [] },
            ms: Date.now() - started,
          }
        }
      })

      const perQuestion = questions.map((q) => {
        const mine = attempts.filter((a) => a.question === q.id)
        const passed = mine.filter((a) => a.grade.pass).length
        return { id: q.id, passed, runs: mine.length, allPassed: passed === mine.length }
      })
      const summary = {
        at: new Date().toISOString(),
        model: agentModel(),
        bot: HANDLE,
        runs: RUNS,
        questions: perQuestion.length,
        /** Questions whose every attempt passed: the measure the plan tracks. */
        questionsAllPassed: perQuestion.filter((q) => q.allPassed).length,
        attemptsPassed: attempts.filter((a) => a.grade.pass).length,
        attempts: attempts.length,
        errors: attempts.filter((a) => a.error).length,
      }

      const dir = join(process.cwd(), '.eval-results')
      mkdirSync(dir, { recursive: true })
      const file = join(dir, `analyst-${HANDLE}-${summary.at.replace(/[:.]/g, '-')}.json`)
      writeFileSync(file, JSON.stringify({ summary, perQuestion, attempts }, null, 2))

      console.log(
        [
          '',
          `analyst eval @${HANDLE} on ${summary.model}: ${summary.questionsAllPassed}/${summary.questions} questions passed in all ${RUNS} attempts; ${summary.attemptsPassed}/${summary.attempts} attempts passed; ${summary.errors} errors`,
          ...perQuestion.map(
            (q) => `  ${q.allPassed ? 'PASS' : 'FAIL'} ${q.id}: ${q.passed}/${q.runs}`,
          ),
          `  full answers: ${file}`,
          '',
        ].join('\n'),
      )
      expect(attempts).toHaveLength(jobs.length)
    },
    60 * 60_000,
  )
})
