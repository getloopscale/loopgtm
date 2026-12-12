/**
 * The four rounds of a meeting: what each bot submits, checked against the meeting's pack inside
 * the schema, and the prompts that ask for it. 1 reading, 2 ideas, 3 critique, 4 synthesis (the
 * convener only). A refusal goes back to the model with the exact reason, so it fixes its own
 * submission before the turn ends.
 */
import { z } from 'zod'

import { START_TASKS } from '../agents/tools/cmo'
import { DOCUMENT_KINDS, type DocumentKind } from '../strategy/kinds'
import type { MeetingValidator } from './citations'

const KINDS = DOCUMENT_KINDS.map((k) => k.kind) as [DocumentKind, ...DocumentKind[]]

/** Ideas one bot brings, and critiques one bot makes, at most. */
export const MAX_IDEAS = 3
export const MAX_CRITIQUES = 2
/** Actions a synthesis may close with. */
export const MAX_ACTIONS = 5
/** The days an action's target may take, counted from its approval. */
export const DEADLINE_DAYS = { min: 7, max: 90 } as const

/** A meeting is a chat: every message, pitch and rationale says it in this many sentences at most. */
export const MESSAGE_SENTENCES = 3
/**
 * The characters of one message at most. Three plain sentences fit in about 300; the rest is room
 * for the number tokens, which are long (`[[q1.change_pct.visits]]` is 25) and print short.
 */
export const MESSAGE_MAX = 480
/** A pitch on an idea card: shorter than a message, it sits under a title. */
const PITCH_MAX = 320

/**
 * The sentences of a text, as a reader counts them. A number token and a decimal number are part of
 * their sentence, and a last sentence with no full stop still counts.
 */
export function sentenceCount(text: string): number {
  const plain = text
    .replace(/\[\[[^\]]*\]\]/g, 'N')
    .replace(/(\d)[.,](?=\d)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'URL')
    .replace(/\b(e\.g|i\.e|etc|vs|p\.ex)\./gi, '$1')
  return plain.split(/[.!?\u2026]+(?=\s|$)|\n+/).filter((s) => /[\p{L}\p{N}]/u.test(s)).length
}

/** What is wrong with the length of a chat text: more sentences than a message holds. */
function chatIssues(text: string): string[] {
  const n = sentenceCount(text)
  return n > MESSAGE_SENTENCES
    ? [
        `has ${n} sentences; a chat message has at most ${MESSAGE_SENTENCES}: say it shorter, as you would in a team chat.`,
      ]
    : []
}

/** A chat message: short, capped in characters here and in sentences by `chatIssues`. */
const chatText = (max: number, description: string) =>
  z
    .string()
    .trim()
    .min(2)
    .max(max, `at most ${max} characters: a chat message is ${MESSAGE_SENTENCES} short sentences.`)
    .describe(`${description} At most ${MESSAGE_SENTENCES} sentences.`)

const baseline = z
  .object({
    fact: z.string().describe('The id of a trackable fact of the pack, such as q1.last.visits.'),
    value: z.number().describe("The fact's value, as the pack gives it."),
  })
  .describe('The number the target is measured against.')

const target = z
  .number()
  .describe('The value the same fact should reach by the deadline, in its own unit.')

type Ctx = z.RefinementCtx
type Path = (string | number)[]

function addAll(ctx: Ctx, path: Path, messages: readonly string[]) {
  for (const message of messages) ctx.addIssue({ code: 'custom', path, message })
}

/** A chat field: its length in sentences, and every number in it cited from the pack. */
function checkChat(v: MeetingValidator, ctx: Ctx, path: Path, text: string, minCites = 1) {
  addAll(ctx, path, [...chatIssues(text), ...v.proseIssues(text, minCites)])
}

function checkBaseline(
  v: MeetingValidator,
  ctx: Ctx,
  path: Path,
  value: { baseline: { fact: string; value: number }; target: number },
) {
  const issues = v.baselineIssues(value.baseline)
  addAll(ctx, [...path, 'baseline'], issues)
  if (issues.length === 0)
    addAll(ctx, [...path, 'target'], v.targetIssues(value.target, value.baseline.fact))
}

/**
 * The different facts an opening reading may cite: the one number that matters, and the one it is
 * compared with. More is a walk through the pack, which reads as a report.
 */
export const READING_FACTS_MAX = 2

/** Round 1: the one number of the bot's domain that matters most, and why, said to the table. */
export function readingSchema(v: MeetingValidator) {
  return z
    .object({
      message: chatText(
        MESSAGE_MAX,
        'The one number of your domain that matters most and why, said to the table, as its token.',
      ),
    })
    .superRefine((value, ctx) => {
      checkChat(v, ctx, ['message'], value.message)
      const cited = new Set(v.citations(value.message).map((c) => c.token))
      if (cited.size > READING_FACTS_MAX) {
        addAll(
          ctx,
          ['message'],
          [
            `cites ${cited.size} different numbers; open with the one number that matters most, and at most the one it is compared with.`,
          ],
        )
      }
    })
}
export type Reading = z.infer<ReturnType<typeof readingSchema>>

/** A bot's answer to a question the owner asked it by @handle. */
export function answerSchema(v: MeetingValidator) {
  return z
    .object({
      message: chatText(
        MESSAGE_MAX,
        "Your answer to the owner's question, every number as its token.",
      ),
    })
    .superRefine((value, ctx) => checkChat(v, ctx, ['message'], value.message))
}
export type Answer = z.infer<ReturnType<typeof answerSchema>>

/** Round 2: a message to the table and up to three idea cards, each aimed at one trackable number. */
export function ideasSchema(v: MeetingValidator) {
  return z
    .object({
      message: chatText(
        MESSAGE_MAX,
        'What you say as you put your ideas on the table, such as "My proposal, @gauge:".',
      ),
      ideas: z
        .array(
          z.object({
            title: z.string().trim().min(5).max(90).describe('The idea in a few words.'),
            pitch: chatText(PITCH_MAX, 'Why it moves the number, citing at least one fact.'),
            baseline,
            target,
          }),
        )
        .min(1)
        .max(MAX_IDEAS),
    })
    .superRefine((value, ctx) => {
      checkChat(v, ctx, ['message'], value.message, 0)
      value.ideas.forEach((idea, i) => {
        checkChat(v, ctx, ['ideas', i, 'pitch'], idea.pitch)
        checkBaseline(v, ctx, ['ideas', i], idea)
      })
    })
}
export type Ideas = z.infer<ReturnType<typeof ideasSchema>>

/** An idea of the meeting under the id the server gave it, and the bot that brought it. */
export type IdeaRef = { id: string; by: string }

/** Round 3: reply to one or two of the teammates' ideas, supporting or challenging each. */
export function critiqueSchema(
  v: MeetingValidator,
  opts: { critic: string; ideas: readonly IdeaRef[] },
) {
  const others = opts.ideas.filter((i) => i.by !== opts.critic).map((i) => i.id)
  return z
    .object({
      critiques: z
        .array(
          z.object({
            idea: z
              .string()
              .describe("The id of the teammate's idea you reply to, such as atlas-1."),
            verdict: z.enum(['support', 'challenge']),
            message: chatText(
              MESSAGE_MAX,
              'Your reply to the idea, to its author by @handle, citing at least one fact.',
            ),
          }),
        )
        .min(1)
        .max(MAX_CRITIQUES),
    })
    .superRefine((value, ctx) => {
      value.critiques.forEach((c, i) => {
        const found = opts.ideas.find((idea) => idea.id === c.idea)
        if (!found) {
          addAll(
            ctx,
            ['critiques', i, 'idea'],
            [
              `there is no idea ${c.idea}. Ideas of your teammates: ${others.join(', ') || 'none'}.`,
            ],
          )
        } else if (found.by === opts.critic) {
          addAll(
            ctx,
            ['critiques', i, 'idea'],
            [
              `${c.idea} is your own idea: critique a teammate's, one of ${others.join(', ') || 'none'}.`,
            ],
          )
        }
        checkChat(v, ctx, ['critiques', i, 'message'], c.message)
      })
    })
}
export type Critiques = z.infer<ReturnType<typeof critiqueSchema>>

/** A teammate that can own an action: an enabled bot and the tasks it may start. */
export type Teammate = { handle: string; tasks: readonly string[] }

const kickoff = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('task'),
      task: z.enum(START_TASKS).describe("One of the owner's start_task tasks."),
      kinds: z.array(z.enum(KINDS)).min(1).optional().describe('For write-documents only.'),
    }),
    z.object({
      kind: z.literal('handoff'),
      instruction: z
        .string()
        .min(20)
        .max(2000)
        .describe('The brief the owner bot gets once the owner approves the action.'),
    }),
  ])
  .describe('How the work starts once the owner approves the action.')

const score = z.number().int().min(1).max(10)

/**
 * Round 4, the convener only: the closing message and the ranked actions, each cited and
 * measurable. An action may not rest only on ideas the owner dismissed.
 */
export function synthesisSchema(
  v: MeetingValidator,
  opts: {
    team: readonly Teammate[]
    ideas: readonly IdeaRef[]
    dismissed?: readonly string[]
    /** A launch meeting: the longest deadline its launch date allows. */
    maxDeadlineDays?: number
  },
) {
  const owners = opts.team.map((t) => `@${t.handle}`).join(', ')
  const dismissed = new Set(opts.dismissed ?? [])
  return z
    .object({
      message: chatText(
        MESSAGE_MAX,
        'How you close the meeting, to the team: what it decided, citing at least one fact.',
      ),
      actions: z
        .array(
          z.object({
            title: z.string().min(5).max(120),
            owner: z.string().describe('The handle of the teammate who does it, without the @.'),
            baseline,
            target,
            deadline_days: z.number().int().min(DEADLINE_DAYS.min).max(DEADLINE_DAYS.max),
            impact: score,
            confidence: score,
            ease: score,
            kickoff,
            rationale: chatText(MESSAGE_MAX, 'Why, citing at least one fact.'),
            from_ideas: z
              .array(z.string())
              .max(MAX_IDEAS * 4)
              .describe(
                'The ids of the ideas this action carries out, all of one direction. An idea belongs to one action only.',
              ),
          }),
        )
        .min(1)
        .max(MAX_ACTIONS),
    })
    .superRefine((value, ctx) => {
      checkChat(v, ctx, ['message'], value.message)
      const carried = new Map<string, number>()
      value.actions.forEach((action, i) => {
        for (const id of new Set(action.from_ideas)) {
          const earlier = carried.get(id)
          if (earlier === undefined) carried.set(id, i + 1)
          else
            addAll(
              ctx,
              ['actions', i, 'from_ideas'],
              [
                `${id} is already carried out by action ${earlier}: one direction is one action, so fold them together or drop ${id} here.`,
              ],
            )
        }
      })
      value.actions.forEach((action, i) => {
        const path: Path = ['actions', i]
        const owner = opts.team.find((t) => t.handle === action.owner.replace(/^@/, ''))
        if (!owner) {
          addAll(
            ctx,
            [...path, 'owner'],
            [`@${action.owner.replace(/^@/, '')} is not an enabled teammate. Owners: ${owners}.`],
          )
        } else if (action.kickoff.kind === 'task' && !owner.tasks.includes(action.kickoff.task)) {
          addAll(
            ctx,
            [...path, 'kickoff', 'task'],
            [
              `@${owner.handle} cannot start "${action.kickoff.task}". Its tasks are: ${
                owner.tasks.join(', ') || 'none'
              }; use a handoff instead.`,
            ],
          )
        }
        const unknown = action.from_ideas.filter((id) => !opts.ideas.some((i) => i.id === id))
        if (unknown.length > 0) {
          addAll(
            ctx,
            [...path, 'from_ideas'],
            [
              `no idea is called ${unknown.join(', ')}. Ideas: ${opts.ideas.map((i) => i.id).join(', ') || 'none'}.`,
            ],
          )
        }
        if (
          unknown.length === 0 &&
          action.from_ideas.length > 0 &&
          action.from_ideas.every((id) => dismissed.has(id))
        ) {
          addAll(
            ctx,
            [...path, 'from_ideas'],
            [
              `${action.from_ideas.join(', ')} ${action.from_ideas.length === 1 ? 'was' : 'were'} dismissed by the owner: drop this action, or base it on an idea that stands.`,
            ],
          )
        }
        checkChat(v, ctx, [...path, 'rationale'], action.rationale)
        checkBaseline(v, ctx, path, action)
        if (opts.maxDeadlineDays !== undefined && action.deadline_days > opts.maxDeadlineDays) {
          addAll(
            ctx,
            [...path, 'deadline_days'],
            [
              `is ${action.deadline_days}; the launch date allows at most ${opts.maxDeadlineDays} days, so the target is judged right after the launch.`,
            ],
          )
        }
      })
    })
}
export type Synthesis = z.infer<ReturnType<typeof synthesisSchema>>
export type SynthesisAction = Synthesis['actions'][number]

/** ICE: the mean of impact, confidence and ease, to one decimal. */
export function iceOf(a: { impact: number; confidence: number; ease: number }): number {
  return Math.round(((a.impact + a.confidence + a.ease) / 3) * 10) / 10
}

/** Actions by ICE, then impact, then the order the synthesis gave, each with its rank from 1. */
export function rankActions<A extends { impact: number; confidence: number; ease: number }>(
  actions: readonly A[],
): (A & { ice: number; rank: number })[] {
  return actions
    .map((action, order) => ({ action, ice: iceOf(action), order }))
    .sort((x, y) => y.ice - x.ice || y.action.impact - x.action.impact || x.order - y.order)
    .map(({ action, ice }, i) => ({ ...action, ice, rank: i + 1 }))
}
