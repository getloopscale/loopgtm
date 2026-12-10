/**
 * The tools a bot with `browser` on its list drives its own Chrome with (ops/browser). The bot
 * starts it for a stated goal, which waits for the owner's tap where the chat has buttons, then
 * opens pages, reads them, clicks and types. Signing in is the owner's: the bot never types into a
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
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 15_000 })
  const context = browser.contexts()[0] ?? (await browser.newContext())
  const page = context.pages()[0] ?? (await context.newPage())
  // Disconnects only: a Chrome reached over CDP stays on for the next call.
  return { page, close: () => browser.close() }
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
  bot: { id: string; name: string; handle: string },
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
        'Turn on your own browser for a goal, such as "find the submission form of a directory". Your logins stay between runs. Say the goal in one line: the owner approves it where the chat has buttons and can watch you work.',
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
          await deps.service.start(bot.id, 'agent')
          return `Your browser is on. The owner can watch it at ${deps.computerLink}. Use browser_open next.`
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
      .describe('Click the element with a ref from your last browser_read.')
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
        'Type into a field with a ref from your last browser_read, replacing what it holds. Never use it for a password: ask the owner to sign in with browser_ask_owner.',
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
      .describe('Turn your browser off when the goal is done.')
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
  const query = new URLSearchParams({ project: projectId, bot: handle, tab: 'computer' })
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
    outbox: routineOutbox(),
    computerLink: computerLink(place.projectId, place.handle, env),
  }
}
