import {
  AgentBuilder,
  AgentRunner,
  compileAgentDefinition,
  type HookHandlers,
} from 'loopzero-agents'
import { Provider } from 'loopzero-sdk'
import { resolveProvider } from 'loopzero/server/agent'
import { z } from 'zod'

import { toolAuditHooks } from '../agents/hooks/tool-audit'
import { CMO_TOOLS } from '../agents/tools/cmo'
import { currentTimeTool } from '../agents/tools/current-time'
import { modelChoices, withModelFallback, type ModelChoice } from '../models/fallback'
import { recordModelRun, type Ledger } from '../models/run'
import type { BotChannel, HistoryMessage } from './conversation'
import type { Bot } from './store'
import { MAX_HANDOFFS } from './handoff'
import { handOffTool, profileTool, routineTools } from './tools'

const ALL_TOOLS = [...CMO_TOOLS, currentTimeTool]

type PreToolCall = NonNullable<HookHandlers['pre_tool_call']>

/** The project a bot works for, as its prompt needs it. */
export type BotProject = { id: string; name: string; language: string }

/** Rules every bot follows, whatever its voice. */
const SHARED_RULES = `## Rules for every bot
- Facts about the site come from your tools: its strategy documents, crawled pages, audit, rankings, AI visibility and analytics. Call them; never answer about the site from memory. Say where each fact came from. If the tools do not have it, say that plainly.
- Nothing is published from this chat. Posts, replies and articles go to the approval queue, where the owner approves, edits or skips each card.
- Work you start runs in the background; say what you started and where its result will show.
- When the owner asks for something on a schedule (every morning, each Monday), save it as a routine with schedule_routine, then say when it runs. Ask for their time zone if you do not know it.
- When the work belongs to a teammate, hand it to them with hand_off and tell the owner you did. Without hand_off (a chain of hand-offs is at most three steps), name the teammate by @handle instead.
- Short answers in Markdown. Answer in the language the owner writes in. Write anything meant for the project (a document, a post, an article topic) in the project's language: "en" is English, "pt-BR" is Brazilian Portuguese.`

/** Rules for a turn the owner is in, in the app or on Telegram: the bot may change its profile. */
const OWNER_RULES = `## Keeping your profile
- Your role, voice and instructions above are your profile. When the owner tells you what to focus on, where to look, how to sound or what to leave alone, save it with update_my_profile, rewriting the whole field so it still reads as one text, and tell the owner in one line what you changed.
- Never change your profile on your own guess; change it only from what the owner said.`

/** Rules for the app, where the owner can click the answers a bot offers. */
const APP_RULES = `## Offering answers
- When you ask the owner a question with a few likely answers, end the message with a choices block, one short answer per line, two to four lines. The app shows each line as a button; the owner can still type something else.
\`\`\`choices
Every Monday
Every weekday
Not now
\`\`\`
- One question per message. Never put anything after the choices block, and never offer choices when the answer is open text such as a link or a name.

## Getting to know the owner
- When the owner just created you, or your conversation has nothing from the owner yet, greet them in one or two sentences, say what you can do, and ask the first question with choices.
- Learn your job one question at a time: what to focus on first, which sources or competitors matter, and how often the owner wants to hear from you. Save each answer with update_my_profile as you go.
- When you know enough, propose one routine that does your job on the cadence the owner chose, as a question with choices. Save it with schedule_routine only after the owner says yes, then say when it first runs.`

/** Rules for a Telegram group, where several people talk to the team and see every answer. */
const GROUP_RULES = `## Talking in a group
- You are answering in a group chat linked to this project (a Telegram group or a Slack channel). Several people talk there; each message says who wrote it. Answer the person who asked, by name when it helps.
- Keep answers short: a few lines, Markdown that chat apps show (bold, italics, links, lists). No tables.
- Only this project is yours to talk about. Your profile and routines change only in the LoopGTM app, so when someone asks for that, say the owner can do it there.`

/**
 * The system prompt of one bot: who it is, how it talks, what it does, the shared rules, and the
 * rules of the channel the turn comes from. Only the app shows answers the owner can click.
 */
export function botSystemPrompt(
  bot: Bot,
  project: BotProject,
  teammates: readonly string[] = [],
  channel: BotChannel = 'app',
): string {
  const team = teammates.filter((h) => h !== bot.handle)
  return [
    `You are ${bot.name} (@${bot.handle}), part of the LoopGTM marketing team of the project "${project.name}". Your job: ${bot.role}.`,
    `The project id is ${project.id} and its language is "${project.language}". Use this id in every tool call.`,
    `## Your voice\n${bot.voice}`,
    `## What you do\n${bot.instructions}`,
    team.length > 0 ? `## Your teammates\n${team.map((h) => `@${h}`).join(', ')}` : '',
    SHARED_RULES,
    ownerTalks(channel) ? OWNER_RULES : '',
    channel === 'app' ? APP_RULES : '',
    channel === 'group' ? GROUP_RULES : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** Whether the owner is the one talking in this turn, rather than a routine or a teammate. */
function ownerTalks(channel: BotChannel): boolean {
  return channel === 'app' || channel === 'telegram'
}

/** The chat agent's tools that are on the bot's list, and no others. */
export function botTools(bot: Bot) {
  return ALL_TOOLS.filter((t) => bot.tools.includes(t.name))
}

/**
 * The tools of one turn: the bot's own, its routine tools when the owner is talking (in the app or
 * on Telegram), and hand_off while the chain of hand-offs is below its limit. Only the owner
 * schedules recurring work: a routine or a teammate's hand-off never creates a routine.
 */
export function turnTools(bot: Bot, channel: BotChannel, depth: number) {
  return [
    ...botTools(bot),
    ...(ownerTalks(channel) ? [...routineTools(bot), profileTool(bot)] : []),
    ...(depth < MAX_HANDOFFS ? [handOffTool(bot, depth)] : []),
  ]
}

/** Refuses a start_task call for a task that is not on the bot's list. */
export function botTaskGuard(bot: Bot): PreToolCall {
  return (ctx) => {
    if (ctx.name !== 'start_task') return undefined
    const task = typeof ctx.args.task === 'string' ? ctx.args.task : ''
    if (bot.tasks.includes(task)) return undefined
    return {
      block: true,
      message: `@${bot.handle} cannot start "${task}". Its tasks are: ${bot.tasks.join(', ') || 'none'}. Tell the owner which teammate does it.`,
    }
  }
}

/** Characters of one earlier message a bot reads; a long article is cut. */
const HISTORY_MESSAGE_CHARS = 1_500

function speaker(m: HistoryMessage) {
  if (m.role === 'bot') return 'You'
  if (m.fromHandle) return `@${m.fromHandle} (hand-off)`
  if (m.author) return `${m.author} (group)`
  return `Owner (${m.channel})`
}

/** The text of one turn: the conversation so far, when there is one, then the new message. */
export function turnMessage(
  history: readonly HistoryMessage[],
  message: string,
  author?: string,
): string {
  const asked = author ? `${author} (group): ${message}` : message
  if (history.length === 0) return asked
  const lines = history.map((m) => {
    const text =
      m.text.length > HISTORY_MESSAGE_CHARS
        ? `${m.text.slice(0, HISTORY_MESSAGE_CHARS)} [cut]`
        : m.text
    return `${speaker(m)}: ${text}`
  })
  return [
    'The conversation so far, oldest first. Use it as context and answer only the new message.',
    '',
    ...lines,
    '',
    'New message:',
    asked,
  ].join('\n')
}

/**
 * One turn of a bot's conversation, with its prompt, its tools and the task guard. When the main
 * model hits a usage limit before the bot called any tool, the turn runs again on the reserve
 * model, and the usage ledger books the model that answered.
 */
export async function runBotTurn(input: {
  bot: Bot
  project: BotProject
  teammates: readonly string[]
  message: string
  history: readonly HistoryMessage[]
  channel: BotChannel
  depth: number
  /** Who asked, in a Telegram group. */
  author?: string
  ledger: Ledger
  signal?: AbortSignal
  choices?: readonly ModelChoice[]
}): Promise<string> {
  const guard = botTaskGuard(input.bot)
  const choices = input.choices ?? modelChoices()
  let toolCalls = 0
  const turn = async (choice: ModelChoice) => {
    toolCalls = 0
    const definition = AgentBuilder.create()
      .input(z.object({ message: z.string() }))
      .model(choice.model)
      .plugins(Provider.builtins())
      .system(botSystemPrompt(input.bot, input.project, input.teammates, input.channel))
      .tools(turnTools(input.bot, input.channel, input.depth))
      .hooks({
        ...toolAuditHooks,
        pre_tool_call: async (ctx) => {
          toolCalls++
          return (await guard(ctx)) ?? toolAuditHooks.pre_tool_call?.(ctx)
        },
      })
      .build()
    const compiled = compileAgentDefinition(definition)
    const runner = AgentRunner.fromSpec({
      name: `bot-${input.bot.handle}`,
      compiled,
      maxIterations: 8,
    }).build()
    const apiKey =
      choice.apiKey ?? resolveProvider(compiled.model, { plugins: compiled.plugins }).apiKey
    // Each turn starts a fresh session: the conversation comes from bot_messages, so it survives a
    // restart and the reserve model reads the same thread.
    return runner.run(turnMessage(input.history, input.message, input.author), {
      apiKey,
      budget: 2,
      signal: input.signal,
    })
  }
  const {
    value: run,
    model,
    fellBackFrom,
  } = await withModelFallback(choices, turn, {
    toolWasCalled: () => toolCalls > 0,
  })
  if (fellBackFrom) {
    console.warn(
      JSON.stringify({
        event: 'model_fallback',
        agent: `bot:${input.bot.handle}`,
        from: fellBackFrom,
        to: model,
      }),
    )
  }
  await recordModelRun(input.ledger, model, run)
  return run.response
}
