/**
 * Fixtures for the meeting tests: an overview with known numbers, pack sources that read it, and a
 * fake model call that plays a script per round and bot, refusing what the round schema refuses as
 * the real capture does. No test of a meeting calls a real model.
 */
import { NoResultSubmittedError } from 'loopzero-agents'

import type { OverviewView } from '../../shared/panel'
import { MetricUnavailableError, type AnalysisSources } from '../analysis/catalog'
import type { runForResult } from '../models/run'
import { diagnose } from '../overview/diagnosis'
import type { PackDeps } from './pack/sources'

export const TODAY = '2026-12-12'

const DAYS = Array.from({ length: 28 }, (_, i) =>
  new Date(Date.UTC(2026, 10, 14 + i)).toISOString().slice(0, 10),
)

/**
 * 28 days: 70 visits in the 7 days before the last 7, then 49 in the last 7, or 7 times
 * `lastDaily` when given.
 */
export function testOverview(lastDaily = 7): OverviewView {
  const base = {
    days: DAYS,
    visits: {
      state: 'ok' as const,
      value: { daily: DAYS.map((_, i) => (i >= 21 ? lastDaily : i >= 14 ? 10 : 3)) },
    },
    signups: { state: 'ok' as const, value: { daily: DAYS.map(() => 1) } },
    search: { state: 'missing' as const, reason: 'not_connected' },
    published: { days: [], weeks: [] },
    geo: { state: 'missing' as const, reason: 'no_prompts' },
    audit: { state: 'missing' as const, reason: 'no_audit' },
  }
  return {
    projectId: 'p1',
    generatedAt: `${TODAY}T08:00:00Z`,
    activity: [],
    ...base,
    diagnosis: diagnose({ ...base, needs: [] }),
  }
}

const unavailable = (what: string) => async (): Promise<never> => {
  throw new MetricUnavailableError(`${what} is not connected in this test.`)
}

/** Pack sources where only the overview and the queue answer; no document is written. */
export function testPackDeps(over: Partial<PackDeps> = {}): PackDeps {
  const metrics: AnalysisSources = {
    today: () => TODAY,
    analytics: unavailable('Cloudflare Web Analytics'),
    ranks: async () => [],
    geo: async () => [],
    posts: async () => [],
    audit: async () => null,
  }
  return {
    today: () => TODAY,
    metrics,
    overview: async () => testOverview(),
    queue: async () => ({ today: TODAY, waiting: 2, failed: 0, scheduled: [] }),
    news: async () => [],
    competitors: async () => ({ site: 'acme.example', competitors: [], answers: [] }),
    publishedItems: async () => [],
    document: async () => null,
    ...over,
  }
}

/** One model call of a meeting as the fake sees it. */
export type FakeCall = { round: number; handle: string; message: string; system: string }

/**
 * What a bot submits in one call, in order; an Error is thrown as the run's own failure. Round 0 is
 * an answer to the owner. A script may wait, to act while its call is in flight.
 */
export type Script = (call: FakeCall) => readonly unknown[] | Promise<readonly unknown[]>

/** The tokens the provider reports for every call of `fakeRun`. */
export const FAKE_INPUT_TOKENS = 100
export const FAKE_OUTPUT_TOKENS = 20

/**
 * A stand-in for `runForResult`. Each submission goes through the round's schema: a refused one is
 * reported to `onRefused`, as the real capture does, and a call with no valid one throws
 * `NoResultSubmittedError`.
 */
export function fakeRun(script: Script) {
  const calls: FakeCall[] = []
  const run: typeof runForResult = async (input) => {
    const match = /^meeting-r(\d)-(.+)$/.exec(input.name)
    if (!match) throw new Error(`Not a meeting call: ${input.name}`)
    const call = {
      round: Number(match[1]),
      handle: match[2]!,
      message: input.message,
      system: input.system,
    }
    calls.push(call)
    const submissions = await script(call)
    for (const submission of submissions) {
      if (submission instanceof Error) throw submission
      const parsed = input.schema.safeParse(submission)
      if (parsed.success) {
        return {
          result: parsed.data,
          model: 'fake/model',
          cost: 0.01,
          costUnknown: false,
          inputTokens: FAKE_INPUT_TOKENS,
          outputTokens: FAKE_OUTPUT_TOKENS,
        }
      }
      input.onRefused?.(
        `Invalid input for submit_result: ${parsed.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ')}`,
      )
    }
    throw new NoResultSubmittedError('submit_result', submissions.length)
  }
  return { run, calls }
}

/** The idea id of the first idea of each bot, as the server names it. */
const firstIdea = (handle: string) => `${handle}-1`

/** A synthesis action, valid for the test pack's numbers. */
export function testAction(over: Record<string, unknown> = {}) {
  return {
    title: 'Run an SEO audit of the pricing page',
    owner: 'atlas',
    baseline: { fact: 'q1.last.visits', value: 49 },
    target: 60,
    deadline_days: 14,
    impact: 8,
    confidence: 7,
    ease: 6,
    kickoff: { kind: 'task', task: 'seo-audit' },
    rationale: 'Visits fell to [[q1.last.visits]] from [[q1.previous.visits]] in a week.',
    from_ideas: [],
    ...over,
  }
}

/** Five actions with distinct ICE: atlas 9, quill 8, gauge 7, then two lower. */
export function fiveActions() {
  return [
    testAction({
      title: 'Third by ICE',
      owner: 'gauge',
      impact: 7,
      confidence: 7,
      ease: 7,
      kickoff: { kind: 'task', task: 'post-metrics' },
    }),
    testAction({ title: 'First by ICE', owner: 'atlas', impact: 9, confidence: 9, ease: 9 }),
    testAction({
      title: 'Second by ICE',
      owner: 'quill',
      impact: 8,
      confidence: 8,
      ease: 8,
      kickoff: { kind: 'handoff', instruction: 'Write three X posts on the new pricing page.' },
    }),
    testAction({ title: 'Fourth by ICE', impact: 5, confidence: 5, ease: 5 }),
    testAction({ title: 'Fifth by ICE', impact: 3, confidence: 3, ease: 3 }),
  ]
}

/** A script where every bot answers every round validly, the synthesis with `actions`. */
export function validScript(actions: readonly unknown[] = [testAction()]): Script {
  return ({ round, handle }) => {
    switch (round) {
      case 0:
        return [{ message: `The pack has no page detail, only [[q1.last.visits]] visits.` }]
      case 1:
        return [
          { message: `Visits were [[q1.last.visits]] against [[q1.previous.visits]] before.` },
        ]
      case 2:
        return [
          {
            message: 'My proposal:',
            ideas: [
              {
                title: `The idea of ${handle}`,
                pitch: 'Visits at [[q1.last.visits]] can grow with one more post a week.',
                baseline: { fact: 'q1.last.visits', value: 49 },
                target: 60,
              },
            ],
          },
        ]
      case 3:
        return [
          {
            critiques: [
              {
                idea: firstIdea(handle === 'gauge' ? 'atlas' : 'gauge'),
                verdict: 'support',
                message: 'Visits at [[q1.last.visits]] back this idea.',
              },
            ],
          },
        ]
      default:
        return [
          {
            message: 'Visits fell to [[q1.last.visits]]; the team picked what to do first.',
            actions,
          },
        ]
    }
  }
}

/** The first trackable fact a round's message lists, with the value its pack gives it. */
function firstTrackable(message: string): { fact: string; value: number } {
  const listed = /## Trackable facts \(a baseline must be one\)\n([^\n]+)/.exec(message)?.[1]
  const fact = listed?.split(', ')[0]
  if (!fact || fact === 'none') throw new Error('The message lists no trackable fact')
  const escaped = fact.replace(/\./g, '\\.')
  const value = new RegExp(`"value":(-?[\\d.e+-]+),"cite":"\\[\\[${escaped}\\]\\]"`).exec(message)
  if (!value) throw new Error(`The message gives no value for ${fact}`)
  return { fact, value: Number(value[1]) }
}

/**
 * A script valid for any agenda's pack: every turn cites the first trackable fact the message
 * lists, the debate replies to the first idea of `critiqued` (or of `fallback` for that bot), and
 * the synthesis closes with one hand-off action owned by `owner`.
 */
export function packScript(opts: { critiqued: string; fallback: string; owner: string }): Script {
  return ({ round, handle, message }) => {
    const { fact, value } = firstTrackable(message)
    const token = `[[${fact}]]`
    const target = value > 0 ? Math.round(value * 1.5 * 100) / 100 + 1 : 1
    switch (round) {
      case 1:
        return [{ message: `@team, the number I watch is ${token}, because it moves first.` }]
      case 2:
        return [
          {
            message: 'One idea:',
            ideas: [
              {
                title: `The idea of ${handle}`,
                pitch: `With ${token} where it is, one more piece a week moves it.`,
                baseline: { fact, value },
                target,
              },
            ],
          },
        ]
      case 3:
        return [
          {
            critiques: [
              {
                idea: `${handle === opts.critiqued ? opts.fallback : opts.critiqued}-1`,
                verdict: 'support',
                message: `Yes, ${token} backs it.`,
              },
            ],
          },
        ]
      default:
        return [
          {
            message: `We start from ${token}; the team picked one thing to do first.`,
            actions: [
              testAction({
                title: 'Publish one more guide a week',
                owner: opts.owner,
                baseline: { fact, value },
                target,
                kickoff: { kind: 'handoff', instruction: 'Write one guide a week for a month.' },
                rationale: `It starts from ${token}.`,
              }),
            ],
          },
        ]
    }
  }
}
