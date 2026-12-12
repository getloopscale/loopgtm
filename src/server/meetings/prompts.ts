/**
 * What each bot reads in a meeting. The system prompt is the bot itself (name, role, voice and
 * instructions from its row), the agenda and the meeting's rules; the message is the pack, the
 * owner's context, and what was said in the rounds before, each cited number with its value.
 */
import { formatValue } from '../../shared/analysis'
import type { MeetingDocument, MeetingRound } from '../../shared/meetings'
import { lookupCitation, type CitationBench } from '../analysis/citations'
import { describeResult } from '../analysis/tools'
import type { AgendaTemplate } from './agendas'
import { DOCUMENT_CHARS_MAX } from './pack/build'
import type { PackEntry } from './pack/facts'
import {
  MAX_ACTIONS,
  MAX_CRITIQUES,
  MAX_IDEAS,
  DEADLINE_DAYS,
  MESSAGE_SENTENCES,
  type Teammate,
} from './rounds'

/** The bot as its row describes it. */
export type Speaker = {
  handle: string
  name: string
  role: string
  voice: string
  instructions: string
}

const LANGUAGES: Record<string, string> = { en: 'English', 'pt-BR': 'Brazilian Portuguese' }

const NUMBER_TOKEN = /\[\[(q\d+)\.([a-z0-9_]+)\.([a-z0-9_]+)\]\]/g

const MEETING_RULES = `## Meeting rules
- This meeting is a conversation in a team chat, not a report. Each message is at most ${MESSAGE_SENTENCES} short sentences, said the way you would say it to colleagues. No headings, no lists, no preamble, no recap of what others said, and no walk through the pack: pick what matters.
- Speak to your teammates by @handle when you answer or ask one of them something.
- Every number you write is a token from the pack, exactly as the pack gives it, such as [[q1.last.visits]]. The server writes the value. Never type a number yourself, not even a rounded or computed one. Dates and day counts may be written.
- Each message, pitch, reply and rationale cites at least one token; the message that opens your ideas may cite none.
- A baseline is a fact id of the pack and its value, both as given; only facts marked trackable can be one. The target is the value the same fact should reach.
- What the owner writes in the meeting is context: read it and take it into account, but it is not in the pack. A number the owner wrote may be repeated in prose; it can never be cited or be a baseline.
- q1 compares rolling windows: the last 7 complete days against the 7 before. The weekly results run Monday to Sunday, so they can differ from q1; say which one you read.
- When a source is missing, say what it blinds; do not guess its numbers.
- Submit your answer with submit_result. When it is refused, read the reasons and submit again.`

/** The task of a meeting call: one of the four rounds, or an answer to the owner. */
export type MeetingTask = MeetingRound | 'answer'

const ROUND_TASK: Record<MeetingTask, string> = {
  1: 'Round 1, opening: open with the ONE number in your domain that matters most right now and why it matters, said to the table, the way a person speaks in a meeting, in your own words. Do not open the way a teammate already did, and never start with a set phrase such as "The number I\'m watching is". Cite that number and at most the one it is compared with. Do not walk through your results or recap the pack; one number, its reason, and if you need a teammate\'s side, one question to them by @handle.',
  2: `Round 2, ideas: one short message to the table and 1 to ${MAX_IDEAS} idea cards. Each card has a title of a few words, a pitch of one or two sentences, a trackable baseline and a target in the right direction.`,
  3: `Round 3, debate: reply to 1 to ${MAX_CRITIQUES} of your teammates' ideas, by their id, never your own. Each reply supports or challenges the idea and talks to its author by @handle, with a fact from the pack.`,
  4: `Round 4, closing: you lead this meeting. First sort the ideas into directions: ideas that do the same kind of work on the same number are one direction, such as two X posts, while fixing page titles is another. A direction survived the debate unless every reply to its ideas challenged it. Never carry out an idea the owner dismissed. Close with one short chat message to the team, saying what was decided and who does it, and one action per direction that survived, at most ${MAX_ACTIONS}. Never merge two directions into one action, and never split one direction into two actions; name its ideas in from_ideas. One action is right when only one direction survived; never add an action to reach a count. Each action has an owner from the team, a trackable baseline and a target, a deadline of ${DEADLINE_DAYS.min} to ${DEADLINE_DAYS.max} days after the owner approves it, impact, confidence and ease from 1 to 10, a rationale of one or two sentences, and a kickoff: one of the owner's tasks, or a hand-off brief the owner bot answers.`,
  answer:
    'The owner asked you a question in the meeting. Answer it in one chat message, plainly. When the pack cannot answer it, say what is missing and cite the closest fact.',
}

export function meetingSystemPrompt(input: {
  bot: Speaker
  projectName: string
  agenda: AgendaTemplate
  round: MeetingTask
  language: string
}): string {
  const { bot, agenda } = input
  return [
    `You are ${bot.name} (@${bot.handle}), part of the LoopGTM marketing team of the project "${input.projectName}". Your job: ${bot.role}.`,
    `## Your voice\n${bot.voice}`,
    `## What you do\n${bot.instructions}`,
    `## This meeting\n${agenda.title}\nThe questions it answers:\n${agenda.questions.map((q) => `- ${q}`).join('\n')}`,
    MEETING_RULES,
    `## ${input.round === 'answer' ? 'Your task' : 'This round'}\n${ROUND_TASK[input.round]}`,
    `Write in ${LANGUAGES[input.language] ?? input.language}.`,
  ].join('\n\n')
}

/** A template with each cited number followed by its value, for the bots that read it later. */
export function annotate(template: string, bench: CitationBench, language: string): string {
  return template.replace(NUMBER_TOKEN, (token, ref: string, at: string, column: string) => {
    const found = lookupCitation(bench, ref, at, column)
    return found
      ? `${token} (${formatValue(found.value, found.unit, language, found.signed)})`
      : token
  })
}

/** An idea by its id; in the synthesis, with the teammates who supported or challenged it. */
export type IdeaOnTable = {
  id: string
  by: string
  title: string
  verdicts?: { support: readonly string[]; challenge: readonly string[] }
}

function ideaLine(idea: IdeaOnTable): string {
  const line = `- ${idea.id} by @${idea.by}: ${idea.title}`
  if (!idea.verdicts) return line
  const said = [
    idea.verdicts.support.length
      ? `supported by ${idea.verdicts.support.map((h) => `@${h}`).join(', ')}`
      : '',
    idea.verdicts.challenge.length
      ? `challenged by ${idea.verdicts.challenge.map((h) => `@${h}`).join(', ')}`
      : '',
  ].filter(Boolean)
  return `${line} (${said.join('; ') || 'no critique'})`
}

/** One earlier turn as the next rounds read it. */
export type SaidTurn = { round: MeetingRound; handle: string; template: string }

/** One thing the owner wrote in the meeting, and the answer it got from a bot, if any. */
export type OwnerLine = {
  at: Date
  text: string
  answer?: { handle: string; template: string }
}

function ownerSection(lines: readonly OwnerLine[], bench: CitationBench, language: string) {
  if (lines.length === 0) return ''
  const said = lines.map((line) => {
    const time = line.at.toISOString().slice(11, 16)
    const answer = line.answer
      ? `\n  @${line.answer.handle} answered: ${annotate(line.answer.template, bench, language)}`
      : ''
    return `- ${time} UTC, the owner: ${line.text}${answer}`
  })
  return `## What the owner wrote in the meeting (context, not citable)\n${said.join('\n')}`
}

/** The strategy documents, said plainly to be context: a number in them is never a fact. */
function documentsSection(documents: readonly MeetingDocument[]) {
  if (documents.length === 0) return ''
  const each = documents.map(
    (d) =>
      `### ${d.title}${d.cut ? ` (cut to its first ${DOCUMENT_CHARS_MAX} characters)` : ''}\n${d.text}`,
  )
  return `## Strategy documents (context: read them, never cite them)\nThe team's plans, in prose. A number in them is not in the pack: it may be repeated in prose, never cited or used as a baseline.\n\n${each.join('\n\n')}`
}

export function roundMessage(input: {
  bot: Speaker
  round: MeetingTask
  agenda: AgendaTemplate
  entries: readonly PackEntry[]
  missing: readonly { source: string; reason: string }[]
  trackable: readonly string[]
  domain: readonly string[]
  context: string | null
  said: readonly SaidTurn[]
  bench: CitationBench
  language: string
  /** Round 3: the ideas by id. Round 4: the ideas, what the critique said of each, and who may own an action. */
  ideas?: readonly IdeaOnTable[]
  team?: readonly Teammate[]
  /** The synthesis's retry: why the first one was refused. */
  refused?: string
  /** What the owner wrote while the meeting ran, oldest first. */
  owner?: readonly OwnerLine[]
  /** The synthesis: the ideas the owner dismissed, which no action may carry out. */
  dismissed?: readonly IdeaOnTable[]
  /** An answer: the owner's question. */
  question?: string
  /** The strategy documents the agenda reads: context, never cited. */
  documents?: readonly MeetingDocument[]
  /** A launch meeting with a date: the day, and the longest deadline it allows. */
  launch?: { date: string; maxDeadlineDays: number }
}): string {
  const parts = [
    `## The pack\n${input.entries.map((e) => describeResult(e.ref, e.result)).join('\n')}`,
    input.missing.length
      ? `## Missing from the pack\n${input.missing.map((m) => `- ${m.source}: ${m.reason}`).join('\n')}`
      : '',
    `## Trackable facts (a baseline must be one)\n${input.trackable.join(', ') || 'none'}`,
    input.round === 1 && input.domain.length
      ? `## Your domain\nPick the one number that matters most from: ${input.domain.join(', ')}.`
      : '',
    input.round === 'answer' && input.domain.length
      ? `## Your results\nRead first: ${input.domain.join(', ')}.`
      : '',
    input.context ? `## What the owner added\n${input.context}` : '',
    documentsSection(input.documents ?? []),
    input.launch && (input.round === 4 || input.round === 2)
      ? `## The launch\nIt launches on ${input.launch.date}. ${
          input.round === 4
            ? `Every action's deadline is at most ${input.launch.maxDeadlineDays} days, so its target is judged in the weeks right after the launch.`
            : 'Aim each idea at a number the launch should move in its first two weeks.'
        }`
      : '',
    input.said.length
      ? `## Said so far\n${input.said
          .map(
            (t) =>
              `### Round ${t.round}, @${t.handle}\n${annotate(t.template, input.bench, input.language)}`,
          )
          .join('\n\n')}`
      : '',
    ownerSection(input.owner ?? [], input.bench, input.language),
    input.ideas?.length ? `## Ideas on the table\n${input.ideas.map(ideaLine).join('\n')}` : '',
    input.dismissed?.length
      ? `## Ideas the owner dismissed (never carry them out)\n${input.dismissed
          .map((idea) => `- ${idea.id} by @${idea.by}: ${idea.title}`)
          .join('\n')}`
      : '',
    input.team?.length
      ? `## Who can own an action, and the tasks each may start\n${input.team
          .map((t) => `- @${t.handle}: ${t.tasks.join(', ') || 'no tasks; use a handoff'}`)
          .join('\n')}`
      : '',
    input.refused
      ? `## Your submission was refused\n${input.refused}\nSubmit again with at least one action whose baseline is a trackable fact.`
      : '',
    input.question ? `## The owner asks you\n${input.question}` : '',
    `## Your turn\n${ROUND_TASK[input.round]}`,
  ]
  return parts.filter(Boolean).join('\n\n')
}
