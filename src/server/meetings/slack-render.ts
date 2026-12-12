/**
 * A meeting as Slack shows it: the header that opens the thread, each turn as a short message, and
 * the closing message with the actions. Numbers come from the pack and are written in bold; ideas
 * are a short block with their baseline and target, and a critique quotes the title of the idea it
 * answers. Pure: the caller reads the rows.
 */
import { channelRendering } from 'loopzero-gateway'

import { formatValue, type Unit } from '../../shared/analysis'
import { AGENDA_NAMES, type MeetingAgenda } from '../../shared/meetings'
import { resolveAnswer, type CitationBench } from '../analysis/citations'
import { ideasMessageOf, ideasOf, messageOf, repliesOf, type StoredTurn } from './turns'

/** The name and face a message is posted under; no face for a bot deleted since. */
export type SlackSpeaker = { name: string; iconUrl: string | null }

/** A message ready for Slack: its mrkdwn text, and the name and face to post it under, if any. */
export type SlackMeetingPost = { text: string; persona?: { username: string; iconUrl?: string } }

/**
 * Puts a message under its speaker. With `chat:write.customize` the app posts under the bot's own
 * name and face; without it, the message goes out as the app, its text opened by `*Name*:`.
 */
/**
 * Whether a message to this Slack conversation may carry a bot's name and face. In a channel it
 * may. A direct message to a person (a `U` or `W` user id, or their `D` conversation) may not:
 * Slack moves a renamed direct message into a conversation of its own, and the app cannot reply
 * in a thread there (`channel_not_found`), so every turn after the header would be lost.
 */
export function postsAsBotIn(channelId: string): boolean {
  return !/^[UWD]/.test(channelId)
}

export function asSpeaker(
  speaker: SlackSpeaker,
  text: string,
  customize: boolean,
): SlackMeetingPost {
  return customize
    ? {
        text,
        persona: {
          username: speaker.name,
          ...(speaker.iconUrl ? { iconUrl: speaker.iconUrl } : {}),
        },
      }
    : { text: `*${speaker.name}*: ${text}` }
}

/** A template with its number tokens, as Slack mrkdwn with each cited value in bold. */
export function slackCited(template: string, bench: CitationBench, language: string): string {
  const markdown = channelRendering('slack').translate(template)
  const { citations } = resolveAnswer(markdown, bench, language)
  let bold = markdown
  for (const citation of citations) bold = bold.replaceAll(citation.token, `*${citation.text}*`)
  return resolveAnswer(bold, bench, language).text
}

/** What a fact of the pack needs to be written on an idea block. */
export type SlackFact = { label: string; value: number; unit: Unit | 'percent'; signed: boolean }

/** Everything a turn needs to be written: the pack, the names, the ideas, the owner's questions. */
export type TurnContext = {
  language: string
  bench: CitationBench
  facts: ReadonlyMap<string, SlackFact>
  /** Every turn of the meeting stored so far, for the idea a critique answers. */
  turns: readonly StoredTurn[]
  /** The owner's message an answer replies to, by its id. */
  questions: ReadonlyMap<string, string>
}

/** The header that opens the meeting's thread: the agenda, who sits at the table, and the panel. */
export function headerText(input: {
  agenda: MeetingAgenda
  participants: readonly { name: string; role: 'convener' | 'guest' }[]
  link: string
}): string {
  const seats = input.participants
    .map((p) => (p.role === 'convener' ? `${p.name} (leads)` : p.name))
    .join(', ')
  return [
    `*Meeting: ${AGENDA_NAMES[input.agenda]}*`,
    `At the table: ${seats}`,
    `Reply in this thread to talk to the team; name a bot with @handle to ask it a question.`,
    `Full view on the panel: ${input.link}`,
  ].join('\n')
}

/** An idea as a short block: its title, then its metric from the baseline to the target. */
function ideaBlock(
  idea: { title: string; baseline?: { fact: string }; target?: number },
  ctx: TurnContext,
): string {
  const fact = idea.baseline ? ctx.facts.get(idea.baseline.fact) : undefined
  if (!fact || idea.target === undefined) return `> *${idea.title}*`
  const from = formatValue(fact.value, fact.unit, ctx.language, fact.signed)
  const to = formatValue(idea.target, fact.unit, ctx.language)
  return `> *${idea.title}*\n> ${fact.label}: *${from}* → *${to}*`
}

function quote(text: string): string {
  return text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')
}

/**
 * One stored turn as a Slack message, or null for a turn the thread does not show: a round turn
 * that gave no answer, and the synthesis, which the closing message carries.
 */
export function turnText(turn: StoredTurn, ctx: TurnContext): string | null {
  const cite = (template: string) => slackCited(template, ctx.bench, ctx.language)
  if (turn.messageId !== null) {
    const question = ctx.questions.get(turn.messageId)
    const asked = question ? `${quote(question)}\n` : ''
    if (turn.state !== 'done') {
      return `${asked}I could not answer this one: ${turn.error ?? 'no reason was kept'}`
    }
    return `${asked}${cite(messageOf(turn))}`
  }
  if (turn.state !== 'done') return null
  if (turn.round === 1) return cite(messageOf(turn))
  if (turn.round === 2) {
    const opening = ideasMessageOf(turn)
    const blocks = ideasOf([turn]).map((idea) => ideaBlock(idea, ctx))
    return [opening ? cite(opening) : '', ...blocks].filter(Boolean).join('\n\n')
  }
  if (turn.round === 3) {
    const titles = new Map(ideasOf(ctx.turns).map((i) => [i.id, i.title]))
    return repliesOf([turn])
      .map((reply) => {
        const verdict = reply.verdict === 'support' ? 'I back it' : 'I challenge it'
        const title = titles.get(reply.idea) ?? reply.idea
        return `> ${title}\n${verdict}: ${cite(reply.message)}`
      })
      .join('\n\n')
  }
  return null
}

/** One action of the closing message. */
export type ClosingAction = {
  rank: number
  title: string
  ownerHandle: string
  metricLabel: string
  baselineText: string
  targetText: string
  /** False for an action held on the meeting page, which has no card in the queue. */
  queued: boolean
}

/**
 * The closing message: the synthesis, each action with its owner and its metric from the baseline
 * to the target, and where to approve them. Approval stays on the queue's cards.
 */
export function closingText(input: {
  agenda: MeetingAgenda
  summary: string
  actions: readonly ClosingAction[]
  queueLink: string
  meetingLink: string
}): string {
  const lines = input.actions.map((a) => {
    const held = a.queued ? '' : ' (held on the meeting page)'
    return `${a.rank}. *${a.title}*, @${a.ownerHandle}: ${a.metricLabel} *${a.baselineText}* → *${a.targetText}*${held}`
  })
  return [
    `*The ${AGENDA_NAMES[input.agenda]} meeting closed.*`,
    input.summary,
    lines.length ? `*Actions*\n${lines.join('\n')}` : '',
    lines.length ? `Approve or skip each one in the queue: ${input.queueLink}` : '',
    `The whole meeting: ${input.meetingLink}`,
  ]
    .filter(Boolean)
    .join('\n\n')
}
