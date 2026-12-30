import { profileSite } from '../../shared/browser-profile'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { WRITING_SKILLS, WRITING_SKILLS_RULE } from './skills/writing'

import { AgentBuilder, compileAgentDefinition, type HookHandlers } from 'loopzero-agents'
import { Provider } from 'loopzero-sdk'
import { resolveProvider } from 'loopzero/server/agent'
import { z } from 'zod'

import { toolAuditHooks } from '../agents/hooks/tool-audit'
import { brandBotTools } from '../brand/tools'
import type { AnalysisSources } from '../analysis/catalog'
import { Workbench } from '../analysis/citations'
import { projectSources } from '../analysis/sources'
import { ANALYSIS_TOOL_NAMES, analysisTools } from '../analysis/tools'
import {
  ANALYST_RULES,
  analystAnswer,
  isAnalyst,
  REPLACED_TOOLS,
  replyLanguage,
  type BotAnswer,
} from '../analysis/turn'
import { CMO_TOOLS, readNewsLeavingOut } from '../agents/tools/cmo'
import { currentTimeTool } from '../agents/tools/current-time'
import { modelChoices, withModelFallback, type ModelChoice } from '../models/fallback'
import { recordModelRun, type Ledger } from '../models/run'
import { NO_MEMORY, type RememberedNotes } from '../memory/bot-memory'
import { botMemory } from '../memory/default'
import { GATED_TOOLS } from './approvals'
import { startDoing } from './doing'
import { TURN_BUILT_TOOLS } from './presets'
import { browserDeps, browserTools, type BrowserToolDeps } from './browser-tools'
import { runOnRuntime, type DeferredCall, type ToolDecision } from './runtime-turn'
import type { BotChannel, HistoryMessage } from './conversation'
import type { Bot } from './store'
import { storyMethod } from '../story/method'
import { languageName } from '../team/language'
import { LANGUAGES } from '../team/store'
import { MAX_HANDOFFS } from './handoff'
import { jobBackend } from '../db/job-backend'
import { reminderTool, type ReminderPlace, type ReminderQueue } from './reminders'
import { NOT_DONE, NOTHING_NEW } from './routine-delivery'
import { botMeetingTool, botMeetingTrigger } from '../meetings/tools'
import {
  handOffTool,
  instructionTool,
  listVideosTool,
  profileTool,
  queueLinkedinPostTool,
  queueXPostTool,
  queueXReplyTool,
  queueXRepostTool,
  teamDayTool,
  routineTools,
} from './tools'

const ALL_TOOLS = [...CMO_TOOLS, currentTimeTool]

type PreToolCall = NonNullable<HookHandlers['pre_tool_call']>

/** The project a bot works for, as its prompt needs it. */
export type BotProject = {
  id: string
  name: string
  language: string
  /** The language of its LinkedIn posts; null or absent follows `language`. */
  linkedinLanguage?: string | null
  /** The owner's rules for how the team works; null or absent keeps DEFAULT_TEAM_RULES. */
  teamRules?: string | null
  /**
   * Every project of the install, this one included, when the team serves more than one. The team
   * lives in this project and works on the others by their ids.
   */
  served?: readonly ServedProject[]
}

/** A project the team works for, as its bots see it. */
export type ServedProject = { id: string; name: string; siteUrl: string }

/** Whether the team works for other projects besides its own. */
function servesSeveral(project: BotProject): boolean {
  return (project.served ?? []).some((p) => p.id !== project.id)
}

/** The projects the team serves and which id to pass for each; empty with a single project. */
function servedSection(project: BotProject): string {
  if (!servesSeveral(project)) return ''
  const lines = (project.served ?? []).map(
    (p) =>
      `- ${p.name} (id ${p.id}, ${p.siteUrl})${p.id === project.id ? ': the team project' : ''}`,
  )
  return [
    '## The projects this team serves',
    "One team works for all of these projects. The cards, routines, hand-offs and meetings you create belong to the team project, and posts go out from its accounts whatever product they are about. To read or work on a product (its pages, rankings, articles, brand or videos), pass that project's id to the tool. When the owner does not say which product, ask, or work on the team project.",
    ...lines,
  ].join('\n')
}

/**
 * How a team works until its owner writes otherwise. Each product and each owner wants its own,
 * so these are only the starting text: the owner rewrites them on the Bots page, and an empty text
 * leaves the team with none. The rules every bot must keep (facts from tools, nothing published
 * from a chat) stay in SHARED_RULES, where the owner cannot remove them.
 */
export const DEFAULT_TEAM_RULES = `- Deliver complete work, and be proactive. Do the whole job in this turn without waiting to be asked for each part: read every source that bears on the question, start the tasks that refresh data that is missing or old, and hand the parts that belong to a teammate to them. When in doubt, do more: a complete answer with everything the owner will need beats a short one that needs a follow-up. Ask the owner only for what no tool gives you (a decision, a fact only they know, an approval), and bring your recommendation when you ask. End by saying what you did, what is still running and the next step you will take.`

/** The team rules a project's bots follow: the owner's own, or the default when none were written. */
export function teamRulesOf(project: Pick<BotProject, 'teamRules'>): string {
  return (project.teamRules ?? DEFAULT_TEAM_RULES).trim()
}

/** Rules every bot follows, whatever its voice. */
const SHARED_RULES = `## Rules for every bot
- Facts about the site come from your tools: its strategy documents, crawled pages, audit, rankings, AI visibility and analytics. Call them; never answer about the site from memory. Say where each fact came from. If the tools do not have it, say that plainly.
- Nothing is published from this chat. Posts, replies and articles go to the approval queue, where the owner approves, edits or skips each card.
- Work you start runs in the background; say what you started and where its result will show.
- When the owner asks for something on a schedule (every morning, each Monday), save it as a routine with schedule_routine, then say when it runs. Ask for their time zone if you do not know it.
- Call a meeting with call_meeting when the owner asks for one. On your own, call one only when a number in your domain moved and the fix needs two or more teammates. Say you called it and give its link.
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
- Keep answers short: a few lines, Markdown that chat apps show (bold, italics, links, lists). No Markdown tables.
- Your profile and routines change only in the LoopGTM app, so when someone asks for that, say the owner can do it there.`

/** For a team that serves a single project, a group sticks to that project. */
const GROUP_ONE_PROJECT = '- Only this project is yours to talk about.'

const ROUTINE_RULES = `## Running a routine
- This message is one of your routines, on its schedule. Your answer may be sent to a Slack channel or a Telegram topic as it is, so write it for the whole team.
- When there is nothing new since your last run, answer exactly ${NOTHING_NEW} and nothing else: then nothing is sent.
- When you could not do what the routine asks (a plan, a source or an access is missing, or nothing you tried was queued), start the answer with ${NOT_DONE} and say why in one sentence. The run is then marked as failed, so the owner sees it.`

/** The tools that put words in front of the project's readers. */
const COPY_TOOLS = ['queue_x_post', 'queue_linkedin_post', 'write_article', 'make_video']

/** Whether a bot writes for the project's readers, so its prompt carries the story method. */
export function writesCopy(bot: Pick<Bot, 'stage' | 'tools'>): boolean {
  return bot.stage === 'content' || COPY_TOOLS.some((t) => bot.tools.includes(t))
}

/**
 * The system prompt of one bot: who it is, how it talks, what it does, the shared rules, and the
 * rules of the channel the turn comes from. Only the app shows answers the owner can click.
 */
export function botSystemPrompt(
  bot: Bot,
  project: BotProject,
  teammates: readonly string[] = [],
  channel: BotChannel = 'app',
  memory?: RememberedNotes,
): string {
  const team = teammates.filter((h) => h !== bot.handle)
  const linkedin = LANGUAGES.find((l) => l === project.linkedinLanguage && l !== project.language)
  return [
    `You are ${bot.name} (@${bot.handle}), part of the LoopGTM marketing team of the project "${project.name}". Your job: ${bot.role}.`,
    servesSeveral(project)
      ? `The team project id is ${project.id} and its language is "${project.language}". Use this id in every tool call unless the work is about another project listed below.`
      : `The project id is ${project.id} and its language is "${project.language}". Use this id in every tool call.`,
    linkedin
      ? `LinkedIn posts are written in ${languageName(linkedin)}, whatever language the conversation or the sources are in.`
      : '',
    servedSection(project),
    `## Your voice\n${bot.voice}`,
    `## What you do\n${bot.instructions}`,
    writesCopy(bot) ? storyMethod('post', 'article') : '',
    team.length > 0 ? `## Your teammates\n${team.map((h) => `@${h}`).join(', ')}` : '',
    memory ? rememberedSection(memory) : '',
    SHARED_RULES,
    WRITING_SKILLS_RULE,
    teamRulesOf(project)
      ? `## How this team works\nThe owner set these rules for every bot of the project.\n${teamRulesOf(project)}`
      : '',
    isAnalyst(bot) ? ANALYST_RULES : '',
    ownerTalks(channel) ? OWNER_RULES : '',
    channel === 'app' ? APP_RULES : '',
    channel === 'group' ? GROUP_RULES : '',
    channel === 'group' && !servesSeveral(project) ? GROUP_ONE_PROJECT : '',
    channel === 'routine' ? ROUTINE_RULES : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * What the bot remembers, read from its memory before the turn: the instructions the owner asked it
 * to keep, oldest first, and the notes that match this message. Empty when it remembers nothing.
 */
function rememberedSection(memory: RememberedNotes): string {
  const parts: string[] = []
  if (memory.instructions.length > 0) {
    parts.push(
      `## What the owner told you to keep doing\nFollow these until the owner says otherwise. When two disagree, the later one wins.\n${list(memory.instructions)}`,
    )
  }
  if (memory.notes.length > 0) {
    parts.push(
      `## What you remember about the owner and the project\nNotes from earlier conversations that match this message. Use them as context, not as facts about the site.\n${list(memory.notes)}`,
    )
  }
  return parts.join('\n\n')
}

function list(lines: readonly string[]): string {
  return lines.map((line) => `- ${line}`).join('\n')
}

/** Whether the owner is the one talking in this turn, rather than a routine or a teammate. */
function ownerTalks(channel: BotChannel): boolean {
  return channel === 'app' || channel === 'telegram'
}

/**
 * The chat agent's tools that are on the bot's list, and no others. An analyst reads analytics and
 * rankings through the metric catalog instead, so it never copies numbers out of raw data.
 */
export function botTools(bot: Bot) {
  const analyst = isAnalyst(bot)
  return ALL_TOOLS.filter(
    (t) =>
      bot.tools.includes(t.name) &&
      // A tool the turn builds for the bot replaces the chat's version of it.
      !(TURN_BUILT_TOOLS as readonly string[]).includes(t.name) &&
      !(analyst && REPLACED_TOOLS.includes(t.name)),
  )
}

/**
 * The tools of one turn: the bot's own, its routine tools when the owner is talking (in the app or
 * on Telegram), the tool that keeps an instruction when the bot has a memory, and hand_off while the chain of hand-offs is below its limit. Only the owner
 * schedules recurring work: a routine or a teammate's hand-off never creates a routine.
 */
export function turnTools(
  bot: Bot,
  channel: BotChannel,
  depth: number,
  analysis: ReturnType<typeof analysisTools> = [],
  opts: {
    remember?: boolean
    reported?: readonly string[]
    /** Where the conversation is and how a reminder is queued, so the bot can set one. */
    reminders?: { place: ReminderPlace; enqueue: ReminderQueue }
    /** The bots' browser, when the instance has one. */
    browser?: BrowserToolDeps | null
    /** The group thread of the turn, where a meeting the bot calls reports back. */
    chatKey?: string | null
    /** The owner wrote the message, so a meeting called now is the owner's. */
    ownerAsked?: boolean
  } = {},
) {
  const owner = ownerTalks(channel)
  // A routine reads the news without what it already reported, so a story goes out once.
  const own = botTools(bot).map((t) =>
    channel === 'routine' && t.name === 'read_news' ? readNewsLeavingOut(opts.reported ?? []) : t,
  )
  return [
    ...own,
    ...analysis,
    ...(owner ? [...routineTools(bot), profileTool(bot)] : []),
    ...(owner && opts.remember ? [instructionTool(bot)] : []),
    ...(opts.reminders && isTalk(channel)
      ? [reminderTool({ ...opts.reminders.place, channel }, { enqueue: opts.reminders.enqueue })]
      : []),
    ...(depth < MAX_HANDOFFS ? [handOffTool(bot, depth)] : []),
    ...(bot.tools.includes('team_day') ? [teamDayTool(bot)] : []),
    ...(bot.tools.includes('queue_x_post') ? [queueXPostTool(bot)] : []),
    // Replies and reposts go out from the bot's browser only, so a bot signed in to X there gets them.
    ...(bot.browserProfile && profileSite(bot.browserProfile) === 'x'
      ? [
          ...(bot.tools.includes('queue_x_post') || bot.tools.includes('queue_x_reply')
            ? [queueXReplyTool(bot)]
            : []),
          ...(bot.tools.includes('queue_x_repost') ? [queueXRepostTool(bot)] : []),
        ]
      : []),
    ...(bot.tools.includes('queue_linkedin_post')
      ? [queueLinkedinPostTool(bot), listVideosTool(bot)]
      : []),
    ...brandBotTools(bot),
    ...(opts.browser && usesBrowser(bot, channel) ? browserTools(bot, opts.browser) : []),
    // A hand-off never calls a meeting, so an action's kickoff cannot start another one.
    ...(bot.tools.includes('call_meeting') && channel !== 'handoff'
      ? [
          botMeetingTool(
            bot,
            { channel, chatKey: opts.chatKey ?? null },
            botMeetingTrigger(channel, opts.ownerAsked ?? false),
          ),
        ]
      : []),
  ]
}

/**
 * Whether a bot drives its browser in this turn: it has `browser` on its list, and the owner is in
 * the conversation or answers by button. A routine or a teammate's hand-off has nobody to approve
 * the goal or to sign in, so it never turns a browser on.
 */
export function usesBrowser(bot: Pick<Bot, 'tools'>, channel: BotChannel): boolean {
  return bot.tools.includes('browser') && (ownerTalks(channel) || channel === 'group')
}

/** Whether people talk to the bot in this channel, rather than a routine or a teammate. */
function isTalk(channel: BotChannel): channel is ReminderPlace['channel'] {
  return channel === 'app' || channel === 'telegram' || channel === 'group'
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

/** Characters of one earlier message a bot reads; a longer one is cut unless it is `whole`. */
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
      !m.whole && m.text.length > HISTORY_MESSAGE_CHARS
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

/** Where the bots' runtime sessions live: on the app's persistent volume, so a resume survives a restart. */
export const BOT_SESSIONS_DIR = join('.data', 'agent-sessions', 'bots')

/** What a bot says when it stopped at a call the owner has to approve and wrote nothing itself. */
export const WAITING_FOR_APPROVAL = 'I asked for your approval before starting it.'

type BotTurnInput = {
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
  /** Where the model's usage is booked; the usage ledger unless a caller such as the evaluation keeps its own. */
  record?: (model: string, run: Parameters<typeof recordModelRun>[2]) => Promise<void>
  /** Where an analyst reads the project's metrics; the database and the analytics APIs by default. */
  sources?: AnalysisSources
  /** What the bot remembers before this turn. */
  memory?: RememberedNotes
  /** The group thread of this turn, where a reminder set now speaks; null for the owner's own. */
  chatKey?: string | null
  /** The owner wrote the message; a meeting the bot calls then counts as the owner's. */
  ownerAsked?: boolean
  /**
   * Where the turn asks the owner before a gated tool runs, such as `start_task`. Without it, every
   * tool runs at once, as in the app and in routines.
   */
  approvals?: { onDefer: (call: DeferredCall & { sessionId: string }) => Promise<void> }
  /** Resumes a turn that stopped at gated calls, with the owner's answer to each. */
  resume?: { sessionId: string; decisions: readonly ToolDecision[] }
}

/**
 * One turn of a bot's conversation, with its prompt, its tools and the task guard, on LoopZero's
 * agent runtime. When the main model hits a usage limit before the bot called any tool, the turn
 * runs again on the reserve model, and the usage ledger books the model that answered. Given
 * `approvals`, a gated tool such as `start_task` does not run: the turn stops, `onDefer` asks the
 * owner, and a later turn with `resume` runs it or not, as the owner answered.
 */
export async function runBotTurn(input: BotTurnInput): Promise<BotAnswer> {
  const doing = startDoing(input.project.id, input.bot.handle)
  try {
    return await answerTurn(input, doing)
  } finally {
    doing.finished()
  }
}

async function answerTurn(
  input: BotTurnInput,
  doing: ReturnType<typeof startDoing>,
): Promise<BotAnswer> {
  const guard = botTaskGuard(input.bot)
  const choices = input.choices ?? modelChoices()
  const analyst = isAnalyst(input.bot)
  const bench = new Workbench()
  const analysis = analyst
    ? analysisTools(input.sources ?? projectSources(input.project.id), bench)
    : []
  const record = input.record ?? ((m, r) => recordModelRun(input.ledger, m, r))
  let toolCalls = 0
  const turn = async (choice: ModelChoice, message: string) => {
    toolCalls = 0
    // A fresh session per attempt: the conversation comes from bot_messages, so it survives a
    // restart and the reserve model reads the same thread. A resumed turn continues its session.
    const sessionId = input.resume?.sessionId ?? `bot-${input.bot.id}-${randomUUID()}`
    const tools = turnTools(input.bot, input.channel, input.depth, analysis, {
      remember: botMemory() !== NO_MEMORY,
      reported: input.memory?.reported ?? [],
      reminders: {
        place: {
          projectId: input.project.id,
          handle: input.bot.handle,
          channel: 'app',
          chatKey: input.chatKey ?? null,
        },
        enqueue: (job) => jobBackend().enqueue(job),
      },
      browser: usesBrowser(input.bot, input.channel)
        ? browserDeps({
            projectId: input.project.id,
            handle: input.bot.handle,
            channel: input.channel,
            chatKey: input.chatKey ?? null,
          })
        : null,
      chatKey: input.chatKey ?? null,
      ownerAsked: input.ownerAsked ?? false,
    })
    let builder = AgentBuilder.create()
      .input(z.object({ message: z.string() }))
      .model(choice.model)
      .plugins(Provider.builtins())
      .maxIterations(8)
      .system(
        botSystemPrompt(input.bot, input.project, input.teammates, input.channel, input.memory),
      )
      .tools(tools)
      .skills([...WRITING_SKILLS])
      .hooks({
        ...toolAuditHooks,
        pre_tool_call: async (ctx) => {
          toolCalls++
          const refused = await guard(ctx)
          if (refused) return refused
          doing.toolStarted(ctx.name)
          return toolAuditHooks.pre_tool_call?.(ctx)
        },
        post_tool_call: (ctx) => {
          doing.toolEnded(ctx.name)
          // What another tool answered is a source too: a number copied from it is not invented.
          if (analyst && !(ANALYSIS_TOOL_NAMES as readonly string[]).includes(ctx.name)) {
            bench.toolOutputs.push(ctx.result.stdout)
          }
          return toolAuditHooks.post_tool_call?.(ctx)
        },
      })
    if (input.approvals || input.resume) {
      for (const [name, options] of Object.entries(GATED_TOOLS)) {
        if (tools.some((t) => t.name === name)) builder = builder.approval(name, options)
      }
    }
    const compiled = compileAgentDefinition(builder.build())
    const apiKey =
      choice.apiKey ?? resolveProvider(compiled.model, { plugins: compiled.plugins }).apiKey
    const onDefer = input.approvals?.onDefer
    const ran = await runOnRuntime(compiled, apiKey, {
      sessionId,
      message: input.resume ? '' : turnMessage(input.history, message, input.author),
      baseDir: BOT_SESSIONS_DIR,
      ...(input.signal ? { signal: input.signal } : {}),
      ...(onDefer ? { onDefer: (call: DeferredCall) => onDefer({ ...call, sessionId }) } : {}),
      ...(input.resume ? { decisions: input.resume.decisions } : {}),
    })
    return ran
  }
  const runOnce = async (message: string) => {
    const {
      value: run,
      model,
      fellBackFrom,
    } = await withModelFallback(choices, (choice) => turn(choice, message), {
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
    await record(model, run.usage)
    return run.deferred && run.text === '' ? WAITING_FOR_APPROVAL : run.text
  }
  // A resumed turn answers the call it stopped at once; the analyst's checks ran before it stopped.
  if (!analyst || input.resume) {
    return { text: await runOnce(input.message), analysis: null }
  }
  return analystAnswer({
    question: input.message,
    language: replyLanguage(input.message, input.project.language),
    bench,
    run: runOnce,
  })
}
