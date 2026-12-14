/**
 * The client of the bots' browser service (ops/browser/supervisor.mjs): one Chrome at a time, each
 * bot with a profile of its own. `login` turns it on with no debugging port and a screen that takes
 * the owner's keyboard and mouse; `agent` turns it on for the bot, with the DevTools protocol open
 * to the app and a screen that only shows.
 */
import { lookup } from 'node:dns/promises'

import { z } from 'zod'

import type { CheckedSite } from '../../shared/browser-profile'

export type BrowserMode = 'login' | 'agent'

const sessionSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('off') }),
  z.object({
    state: z.literal('on'),
    botId: z.string(),
    mode: z.enum(['login', 'agent']),
    startedAt: z.string(),
    lastUsedAt: z.string(),
    cdpPort: z.number().int().optional(),
  }),
])

export type BrowserSession = z.infer<typeof sessionSchema>

/** The browser service is not set up on this instance (`LOOPGTM_BROWSER_URL` is empty). */
export class BrowserNotConfiguredError extends Error {
  constructor() {
    super('The bots browser is not set up: LOOPGTM_BROWSER_URL is empty')
    this.name = 'BrowserNotConfiguredError'
  }
}

/** Another bot has the browser now; one Chrome runs at a time. */
export class BrowserBusyError extends Error {
  constructor(readonly botId: string) {
    super(`The browser is in use by bot ${botId}`)
    this.name = 'BrowserBusyError'
  }
}

/** The browser service answered with an error or could not be reached. */
export class BrowserServiceError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'BrowserServiceError'
  }
}

export type BrowserConfig = {
  /** The supervisor, such as `http://browser:8091`. */
  serviceUrl: string
  /** Chrome's DevTools port as the app reaches it; by default the supervisor's host on its CDP port. */
  cdpUrl: string | null
  /** Where the owner's browser opens the noVNC viewer: `/computer/` behind Caddy. */
  viewerUrl: string
}

export function browserConfig(env: NodeJS.ProcessEnv = process.env): BrowserConfig | null {
  const serviceUrl = env.LOOPGTM_BROWSER_URL?.trim()
  if (!serviceUrl) return null
  return {
    serviceUrl: serviceUrl.replace(/\/$/, ''),
    cdpUrl: env.LOOPGTM_BROWSER_CDP_URL?.trim() || null,
    viewerUrl: env.LOOPGTM_BROWSER_VIEWER_URL?.trim() || '/computer/',
  }
}

type Fetch = typeof fetch

export type BrowserService = {
  current(): Promise<BrowserSession>
  /** Turns Chrome on for a bot, in its own profile or in the shared `profile` it names. */
  start(
    botId: string,
    mode: BrowserMode,
    profile?: string | null,
    /** A page Chrome opens as it starts, such as the app to sign in to. */
    url?: string,
  ): Promise<BrowserSession & { state: 'on' }>
  /** Whether a profile holds a live sign-in to a site, read from its cookies with Chrome off or on. */
  signedIn(profile: string, site: CheckedSite): Promise<boolean>
  stop(): Promise<void>
  touch(): Promise<void>
  /** The http address of Chrome's DevTools protocol, with the host as an IP: Chrome refuses a name. */
  cdpEndpoint(): Promise<string>
  viewerUrl: string
}

export function browserService(
  config: BrowserConfig,
  deps: { fetch?: Fetch; resolve?: (host: string) => Promise<string> } = {},
): BrowserService {
  const call = deps.fetch ?? fetch
  const resolve = deps.resolve ?? (async (host: string) => (await lookup(host)).address)

  async function request(method: string, path: string, body?: unknown): Promise<unknown> {
    let res: Response
    try {
      res = await call(`${config.serviceUrl}${path}`, {
        method,
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(45_000),
      })
    } catch (cause) {
      throw new BrowserServiceError(`The browser service at ${config.serviceUrl} did not answer`, {
        cause,
      })
    }
    const payload: unknown = await res.json().catch(() => null)
    if (res.status === 409) {
      const parsed = z.object({ botId: z.string() }).safeParse(payload)
      if (parsed.success) throw new BrowserBusyError(parsed.data.botId)
    }
    if (!res.ok) {
      const message = z.object({ error: z.string() }).safeParse(payload)
      throw new BrowserServiceError(
        `${method} ${path} on the browser service answered ${res.status}: ${message.success ? message.data.error : 'no detail'}`,
      )
    }
    return payload
  }

  return {
    viewerUrl: config.viewerUrl,
    async current() {
      return sessionSchema.parse(await request('GET', '/sessions/current'))
    },
    async start(botId, mode, profile, url) {
      const session = sessionSchema.parse(
        await request('POST', '/sessions', {
          botId,
          mode,
          ...(profile ? { profile } : {}),
          ...(url ? { url } : {}),
        }),
      )
      if (session.state !== 'on') {
        throw new BrowserServiceError(`The browser service did not turn on Chrome for ${botId}`)
      }
      return session
    },
    async signedIn(profile, site) {
      const answer = z
        .object({ signedIn: z.boolean() })
        .parse(
          await request(
            'GET',
            `/profiles/${encodeURIComponent(profile)}/sign-in?site=${encodeURIComponent(site)}`,
          ),
        )
      return answer.signedIn
    },
    async stop() {
      await request('DELETE', '/sessions/current')
    },
    async touch() {
      await request('POST', '/sessions/current/touch')
    },
    async cdpEndpoint() {
      const base = new URL(config.cdpUrl ?? config.serviceUrl)
      if (!config.cdpUrl) {
        const session = sessionSchema.parse(await request('GET', '/sessions/current'))
        if (session.state !== 'on' || !session.cdpPort) {
          throw new BrowserServiceError('No Chrome is on in agent mode')
        }
        base.port = String(session.cdpPort)
      }
      base.hostname = await resolve(base.hostname)
      return `${base.protocol}//${base.host}`
    },
  }
}

let shared: BrowserService | null | undefined

/** The instance's browser service, or null when it is not set up. */
export function defaultBrowserService(): BrowserService | null {
  if (shared === undefined) {
    const config = browserConfig()
    shared = config ? browserService(config) : null
  }
  return shared
}
