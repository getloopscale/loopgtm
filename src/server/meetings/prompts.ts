/**
 * What each bot reads in a meeting. The system prompt is the bot itself (name, role, voice and
 * instructions from its row), the agenda and the meeting's rules; the message is the pack, the
 * owner's context, and what was said in the rounds before, each cited number with its value.
 */
import { formatValue } from '../../shared/analysis'
import type { MeetingRound } from '../../shared/meetings'
import { lookupCitation, type CitationBench } from '../analysis/citations'
import { describeResult } from '../analysis/tools'
import type { AgendaTemplate } from './agendas'
import type { PackEntry } from './pack/facts'
import { MAX_ACTIONS, MAX_CRITIQUES, MAX_IDEAS, DEADLINE_DAYS, type Teammate } from './rounds'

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
- Every number you write is a token from the pack, exactly as the pack gives it, such as [[q1.last.visits]]. The server writes the value. Never type a number yourself, not even a rounded or computed one. Dates and day counts may be written.
- Each statement, idea, argument, rationale and summary cites at least one token.
- A baseline is a fact id of the pack and its value, both as given; only facts marked trackable can be one. The target is the value the same fact should reach.
- q1 compares rolling windows: the last 7 complete days against the 7 before. The weekly results run Monday to Sunday, so they can differ from q1; say which one you read.
- When a source is missing, say what it blinds; do not guess its numbers.
- Submit your answer with submit_result. When it is refused, read the reasons and submit again.`

const ROUND_TASK: Record<MeetingRound, string> = {
  1: 'Round 1, reading: say what the numbers of your domain show, in a few sentences. Start with the results named for you.',
  2: `Round 2, ideas: bring 1 to ${MAX_IDEAS} ideas, each aimed at one trackable number, with its baseline and a target in the right direction.`,
  3: `Round 3, critique: support or challenge 1 to ${MAX_CRITIQUES} of your teammates' ideas, by their id, with an argument from the pack. Never your own.`,
  4: `Round 4, synthesis: you lead this meeting. First sort the ideas into directions: ideas that do the same kind of work on the same number are one direction, such as two X posts, while fixing page titles is another. A direction survived the critique unless every critique of its ideas challenged it. Close with a summary and one action per direction that survived the critique, at most ${MAX_ACTIONS}. Never merge two directions into one action, and never split one direction into two actions; name its ideas in from_ideas. One action is right when only one direction survived; never add an action to reach a count. Each action has an owner from the team, a trackable baseline and a target, a deadline of ${DEADLINE_DAYS.min} to ${DEADLINE_DAYS.max} days after the owner approves it, impact, confidence and ease from 1 to 10, and a kickoff: one of the owner's tasks, or a hand-off brief the owner bot answers.`,
}

export function meetingSystemPrompt(input: {
  bot: Speaker
  projectName: string
  agenda: AgendaTemplate
  round: MeetingRound
  language: string
}): string {
  const { bot, agenda } = input
  return [
    `You are ${bot.name} (@${bot.handle}), part of the LoopGTM marketing team of the project "${input.projectName}". Your job: ${bot.role}.`,
    `## Your voice\n${bot.voice}`,
    `## What you do\n${bot.instructions}`,
    `## This meeting\n${agenda.title}\nThe questions it answers:\n${agenda.questions.map((q) => `- ${q}`).join('\n')}`,
    MEETING_RULES,
    `## This round\n${ROUND_TASK[input.round]}`,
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

export function roundMessage(input: {
  bot: Speaker
  round: MeetingRound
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
}): string {
  const parts = [
    `## The pack\n${input.entries.map((e) => describeResult(e.ref, e.result)).join('\n')}`,
    input.missing.length
      ? `## Missing from the pack\n${input.missing.map((m) => `- ${m.source}: ${m.reason}`).join('\n')}`
      : '',
    `## Trackable facts (a baseline must be one)\n${input.trackable.join(', ') || 'none'}`,
    input.round === 1 && input.domain.length
      ? `## Your results\nRead first: ${input.domain.join(', ')}.`
      : '',
    input.context ? `## What the owner added\n${input.context}` : '',
    input.said.length
      ? `## Said so far\n${input.said
          .map(
            (t) =>
              `### Round ${t.round}, @${t.handle}\n${annotate(t.template, input.bench, input.language)}`,
          )
          .join('\n\n')}`
      : '',
    input.ideas?.length ? `## Ideas on the table\n${input.ideas.map(ideaLine).join('\n')}` : '',
    input.team?.length
      ? `## Who can own an action, and the tasks each may start\n${input.team
          .map((t) => `- @${t.handle}: ${t.tasks.join(', ') || 'no tasks; use a handoff'}`)
          .join('\n')}`
      : '',
    input.refused
      ? `## Your submission was refused\n${input.refused}\nSubmit again with at least one action whose baseline is a trackable fact.`
      : '',
    `## Your turn\n${ROUND_TASK[input.round]}`,
  ]
  return parts.filter(Boolean).join('\n\n')
}
