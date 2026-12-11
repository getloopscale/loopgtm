/**
 * The tools a bot with `browser` on its list drives its own Chrome with (ops/browser). Every bot
 * has it by default and turns it on for a stated goal with no approval, then opens pages, reads
 * them, clicks and types; it asks the owner first before anything that leaves a mark under their
 * name (CONSEQUENTIAL). Signing in is the owner's: the bot never types into a
 * password field and never reads one, and while the owner holds the screen every tool refuses.
 */
import { tool } from 'loopzero/server/define'
import { chromium, type Page } from 'playwright-core'
import { z } from 'zod'

import { BrowserBusyError, defaultBrowserService, type BrowserService } from '../browser/service'
import { publicOrigin } from '../oauth-state'
import type { BotChannel } from './conversation'
import { destinationOfPlace, ReminderError } from './reminders'
import { deliveryChannel, type RoutineDestination, type RoutineOutbox } from './routine-delivery'
import { routineOutbox } from './routine-outbox'

/** The tool names, for the approval list and the turn's tool set. */
export const BROWSER_TOOL_NAMES = [
  'browser_start',
  'browser_open',
  'browser_read',
  'browser_click',
  'browser_type',
  'browser_ask_owner',
  'browser_stop',
] as const

/** The longest page text one read gives the model; the rest is cut and said so. */
export const READ_MAX_CHARS = 12_000

const OWNER_HAS_CONTROL =
  'The owner has control of your browser now. Wait until they give it back, then try again.'
const NOT_STARTED = 'Your browser is not on. Call browser_start with your goal first.'
const MASK = '[hidden]'

/**
 * The owner's rule for anything that leaves a mark under their name. A click cannot be told apart
 * from what it does on an arbitrary site, so this is a rule the model follows, not a lock.
 */
export const CONSEQUENTIAL =
  'Before a click or an Enter that publishes, posts, replies, sends a message, follows, likes, buys, pays, deletes or changes an account setting, stop and ask the owner in this chat, then wait for their yes. Reading, searching and filling a form you do not submit need no yes.'

/** A tool answer the model reads as a refusal, not a crash. */
class BrowserToolRefusal extends Error {}

export type BrowserToolDeps = {
  service: BrowserService
  /** Connects to Chrome over the DevTools protocol; Playwright's by default. */
  connect?: (endpoint: string) => Promise<{ page: Page; close: () => Promise<void> }>
  /** Where browser_ask_owner reaches the owner, or null when no chat reaches them. */
  askDestination: RoutineDestination | null
  outbox: RoutineOutbox
  /** The link to this bot's computer in the panel. */
  computerLink: string
}

async function playwrightConnect(endpoint: string) {
  const front = await frontTargetId(endpoint)
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 15_000 })
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const pages = context.pages()
  const page =
    (front ? await pageOfTarget(pages, front) : undefined) ??
    pages.find((p) => isTab(p.url())) ??
    (await context.newPage())
  // Disconnects only: a Chrome reached over CDP stays on for the next call.
  return { page, close: () => browser.close() }
}

/**
 * Whether a page is a tab the owner sees. Chrome also lists pieces of its own interface as pages,
 * such as `chrome://omnibox-popup.top-chrome/`; a new tab (`chrome://newtab/`) is a tab.
 */
export function isTab(url: string): boolean {
  if (/^(devtools|chrome-extension|chrome-untrusted):/.test(url)) return false
  return !/^chrome:\/\/[^/]*\.top-chrome\b/.test(url)
}

const targetsSchema = z.array(
  z.object({
    id: z.string(),
    type: z.string(),
    url: z.string(),
    webSocketDebuggerUrl: z.string().optional(),
  }),
)

/** `document.visibilityState` of one tab, read over its own DevTools socket. */
async function visibilityOf(socketUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const ws = new WebSocket(socketUrl)
    const done = (value: string) => {
      clearTimeout(timer)
      ws.close()
      resolve(value)
    }
    const timer = setTimeout(() => done('unknown'), 3_000)
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression: 'document.visibilityState', returnByValue: true },
        }),
      )
    ws.onmessage = (event) => {
      const parsed = z
        .object({ id: z.number(), result: z.object({ result: z.object({ value: z.unknown() }) }) })
        .safeParse(JSON.parse(String(event.data)))
      if (parsed.success && parsed.data.id === 1) done(String(parsed.data.result.result.value))
    }
    ws.onerror = () => done('unknown')
  })
}

/**
 * The target id of the tab in front, the one the owner sees on the screen: the owner may have
 * opened another while holding the browser, and a restart brings every tab back. It is read before
 * Playwright connects, since Playwright emulates focus and every tab it holds says it is visible.
 * Among visible tabs (one per window) the first `/json/list` names, which is the newest.
 */
export async function frontTargetId(endpoint: string): Promise<string | undefined> {
  const res = await fetch(`${endpoint}/json/list`, { signal: AbortSignal.timeout(5_000) })
  const tabs = targetsSchema
    .parse(await res.json())
    .filter((t) => t.type === 'page' && isTab(t.url))
  if (tabs.length <= 1) return tabs[0]?.id
  for (const tab of tabs) {
    if (tab.webSocketDebuggerUrl && (await visibilityOf(tab.webSocketDebuggerUrl)) === 'visible') {
      return tab.id
    }
  }
  return tabs[0]?.id
}

/** The page of a target id among Playwright's pages. */
async function pageOfTarget(pages: readonly Page[], targetId: string): Promise<Page | undefined> {
  for (const page of pages) {
    const session = await page.context().newCDPSession(page)
    const { targetInfo } = await session.send('Target.getTargetInfo')
    await session.detach()
    if (targetInfo.targetId === targetId) return page
  }
  return undefined
}

/** The bot's own Chrome in agent mode, or a refusal that says why not. */
async function ensureMine(service: BrowserService, botId: string) {
  const session = await service.current()
  if (session.state === 'off') throw new BrowserToolRefusal(NOT_STARTED)
  if (session.botId !== botId) {
    throw new BrowserToolRefusal(
      'Another teammate is using the browser now. Tell the owner and try later.',
    )
  }
  if (session.mode === 'login') throw new BrowserToolRefusal(OWNER_HAS_CONTROL)
}

/**
 * The page as the model reads it: an aria snapshot with refs to click and type into, where the
 * value of every password field is hidden. Chrome's accessibility tree carries the typed value.
 */
export async function readablePage(page: Page): Promise<string> {
  const snapshot = await page.ariaSnapshot({ mode: 'ai' })
  const lines: string[] = []
  for (const line of snapshot.split('\n')) {
    const field = /^(\s*- textbox\b.*\[ref=([a-z0-9]+)\][^:]*):\s.*$/.exec(line)
    if (
      field &&
      (await page
        .getByRef(field[2]!)
        .getAttribute('type')
        .catch(() => null)) === 'password'
    ) {
      lines.push(`${field[1]}: ${MASK}`)
    } else {
      lines.push(line)
    }
  }
  const text = [`Title: ${await page.title()}`, `Address: ${page.url()}`, '', ...lines].join('\n')
  return text.length > READ_MAX_CHARS
    ? `${text.slice(0, READ_MAX_CHARS)}\n[cut: the page goes on; scroll with browser_click or open a narrower page]`
    : text
}

/**
 * The element behind a ref from browser_read. Playwright resolves refs against the latest snapshot
 * of the connection, and each tool call connects anew, so this takes one first; a ref the page no
 * longer has is refused rather than guessed.
 */
async function byRef(page: Page, ref: string) {
  const snapshot = await page.ariaSnapshot({ mode: 'ai' })
  if (!snapshot.includes(`[ref=${ref}]`)) {
    throw new BrowserToolRefusal(
      `The page has no ${ref} now; it changed since you read it. Call browser_read again.`,
    )
  }
  return page.getByRef(ref)
}

export function browserTools(
  bot: { id: string; name: string; handle: string; browserProfile?: string | null },
  deps: BrowserToolDeps,
) {
  const connect = deps.connect ?? playwrightConnect

  /** Runs one step on the bot's page and turns a refusal into the tool's answer. */
  async function onPage(step: (page: Page) => Promise<string>): Promise<string> {
    try {
      await ensureMine(deps.service, bot.id)
      await deps.service.touch()
      const { page, close } = await connect(await deps.service.cdpEndpoint())
      try {
        return await step(page)
      } finally {
        await close()
      }
    } catch (error) {
      if (error instanceof BrowserToolRefusal) return error.message
      throw error
    }
  }

  const ref = z
    .string()
    .regex(/^[a-z0-9]+$/)
    .describe('A ref from browser_read, such as e12.')

  return [
    tool('browser_start')
      .describe(
        'Turn on your own browser for a goal, such as "find the submission form of a directory". Your logins stay between runs, and the owner can watch you work. Say the goal in one line.',
      )
      .input(
        z.object({ goal: z.string().min(3).max(300).describe('What you will do in the browser.') }),
      )
      .execute(async () => {
        try {
          const session = await deps.service.current()
          if (session.state === 'on' && session.botId === bot.id && session.mode === 'login') {
            return OWNER_HAS_CONTROL
          }
          await deps.service.start(bot.id, 'agent', bot.browserProfile)
          return `Your browser is on. The owner can watch it at ${deps.computerLink}. Use browser_open next. ${CONSEQUENTIAL}`
        } catch (error) {
          if (error instanceof BrowserBusyError) {
            return 'Another teammate is using the browser now; one runs at a time. Tell the owner and try later.'
          }
          throw error
        }
      })
      .build(),
    tool('browser_open')
      .describe('Open an address in your browser, then call browser_read to see the page.')
      .input(z.object({ url: z.string().url().describe('An http or https address.') }))
      .execute(async ({ url }) => {
        if (!/^https?:\/\//i.test(url)) return 'Only http and https addresses open.'
        return onPage(async (page) => {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
          return `Opened ${page.url()} (${await page.title()}). Call browser_read to see it.`
        })
      })
      .build(),
    tool('browser_read')
      .describe(
        'Read the page open in your browser: its title, address and an outline with refs like [ref=e12] to click or type into.',
      )
      .input(z.object({}))
      .execute(() => onPage((page) => readablePage(page)))
      .build(),
    tool('browser_click')
      .describe(`Click the element with a ref from your last browser_read. ${CONSEQUENTIAL}`)
      .input(z.object({ ref }))
      .execute(({ ref: target }) =>
        onPage(async (page) => {
          await (await byRef(page, target)).click({ timeout: 10_000 })
          await page.waitForLoadState('domcontentloaded').catch(() => undefined)
          return `Clicked ${target}. Now on ${page.url()}. Call browser_read to see what changed.`
        }),
      )
      .build(),
    tool('browser_type')
      .describe(
        `Type into a field with a ref from your last browser_read, replacing what it holds. Never use it for a password: ask the owner to sign in with browser_ask_owner. ${CONSEQUENTIAL}`,
      )
      .input(
        z.object({
          ref,
          text: z.string().max(5_000),
          submit: z.boolean().optional().describe('Press Enter after typing.'),
        }),
      )
      .execute(({ ref: target, text, submit }) =>
        onPage(async (page) => {
          const field = await byRef(page, target)
          const type = await field.getAttribute('type', { timeout: 10_000 })
          const autocomplete = await field.getAttribute('autocomplete').catch(() => null)
          if (type === 'password' || /password/.test(autocomplete ?? '')) {
            return 'That is a password field. You never type passwords: call browser_ask_owner so the owner signs in.'
          }
          await field.fill(text, { timeout: 10_000 })
          if (submit) await field.press('Enter')
          return `Typed into ${target}${submit ? ' and pressed Enter' : ''}.`
        }),
      )
      .build(),
    tool('browser_ask_owner')
      .describe(
        'Ask the owner to take over your browser for something only they can do: sign in, a captcha, a code sent to them, or a choice that is theirs. Say what and why in one line. Then stop and tell the conversation you are waiting.',
      )
      .input(z.object({ reason: z.string().min(3).max(300) }))
      .execute(async ({ reason }) => {
        const text = `*${bot.name}* needs you in its browser: ${reason}\nTake over here: ${deps.computerLink}`
        if (!deps.askDestination) {
          return `No chat reaches the owner outside this conversation. Tell them here: "${reason}", and give them this link: ${deps.computerLink}`
        }
        await deps.outbox.send(
          {
            platform: deps.askDestination.platform,
            channel: deliveryChannel(deps.askDestination),
            text,
            format: 'markdown',
          },
          { key: `browser-ask:${bot.id}:${Date.now()}` },
        )
        return `Asked the owner, with the link to your computer. Tell the conversation you are waiting for them.`
      })
      .build(),
    tool('browser_stop')
      .describe(
        'Turn your browser off, only when the owner asks you to. When a goal is done, leave it on: the owner may be watching the page you ended on, and it turns off by itself after 15 idle minutes.',
      )
      .input(z.object({}))
      .execute(async () => {
        const session = await deps.service.current()
        if (session.state === 'off' || session.botId !== bot.id)
          return 'Your browser was already off.'
        if (session.mode === 'login') return OWNER_HAS_CONTROL
        await deps.service.stop()
        return 'Your browser is off.'
      })
      .build(),
  ]
}

/** The link to a bot's computer in the panel. */
export function computerLink(
  projectId: string,
  handle: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  // Opens the conversation and the bot's screen side by side.
  const query = new URLSearchParams({ project: projectId, bot: handle, view: 'side' })
  return `${publicOrigin(env)}/bots?${query}`
}

/**
 * What a turn's browser tools need, or null when the instance has no browser. browser_ask_owner
 * speaks where the conversation is; from the panel it reaches the owner on Telegram, when set.
 */
export function browserDeps(
  place: { projectId: string; handle: string; channel: BotChannel; chatKey: string | null },
  env: NodeJS.ProcessEnv = process.env,
): BrowserToolDeps | null {
  const service = defaultBrowserService()
  if (!service) return null
  const owner = Number(env.TELEGRAM_OWNER_ID)
  const ownerChatId = env.TELEGRAM_OWNER_ID && Number.isSafeInteger(owner) ? owner : null
  let askDestination: RoutineDestination | null
  if (place.channel === 'telegram' || place.channel === 'group') {
    try {
      askDestination = destinationOfPlace(
        { channel: place.channel, chatKey: place.chatKey },
        ownerChatId,
      )
    } catch (error) {
      if (!(error instanceof ReminderError)) throw error
      askDestination = null
    }
  } else {
    askDestination = ownerChatId === null ? null : { platform: 'telegram', chatId: ownerChatId }
  }
  return {
    service,
    askDestination,
    // The job queue is built when the bot asks the owner, not for every turn that has a browser.
    outbox: { send: (req, opts) => routineOutbox().send(req, opts) },
    computerLink: computerLink(place.projectId, place.handle, env),
  }
}
