/**
 * Adding the LoopGTM Discord bot to a server from a project's Setup block. The owner goes to
 * Discord's consent screen and comes back with a code; the code tells which server the bot joined,
 * and that server is linked to the project the owner started from. One bot token serves every
 * server, so the install keeps nothing secret.
 */
import { generateOAuthState, verifyOAuthState } from 'loopzero/server/auth'
import {
  type DiscordInstallation,
  DiscordOAuthError,
  discordInstallUrl,
  exchangeDiscordOAuthCode,
} from 'loopzero-gateway-discord'

import { cookieValue, publicOrigin, redirect, stateCookie } from '../oauth-state'
import type { DiscordInstall } from './guilds'

export const DISCORD_STATE_COOKIE = 'loopgtm_discord_state'
const CALLBACK = '/api/connect/discord/callback'

/** What the bot needs from the environment: the application, its secret and the bot's token. */
export const DISCORD_ENV = ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_BOT_TOKEN']

type Config = { clientId: string; clientSecret: string; redirectUri: string }

export function discordConfig(env: NodeJS.ProcessEnv): { config: Config } | { missing: string[] } {
  const missing = DISCORD_ENV.filter((k) => !env[k])
  if (missing.length) return { missing }
  return {
    config: {
      clientId: env.DISCORD_CLIENT_ID ?? '',
      clientSecret: env.DISCORD_CLIENT_SECRET ?? '',
      redirectUri: `${publicOrigin(env)}${CALLBACK}`,
    },
  }
}

/** The state cookie holds the one-time state and the project the install was started from. */
const cookieFor = (value: string, maxAge: number, config: Config) =>
  stateCookie(DISCORD_STATE_COOKIE, value, {
    path: CALLBACK,
    maxAge,
    secure: config.redirectUri.startsWith('https://'),
  })

const setup = (outcome: string, projectId?: string) =>
  `/setup?discord=${outcome}${projectId ? `#discord-${projectId}` : ''}`

/** `GET /api/connect/discord?project=<id>`: off to Discord's consent screen for that project. */
export function startDiscordConnect(
  projectId: string,
  env: NodeJS.ProcessEnv = process.env,
): Response {
  const found = discordConfig(env)
  if ('missing' in found) {
    return Response.json(
      { error: 'discord_not_configured', missing: found.missing },
      { status: 503 },
    )
  }
  const { config } = found
  const state = generateOAuthState()
  const url = discordInstallUrl({
    clientId: config.clientId,
    redirectUri: config.redirectUri,
    state,
  })
  return redirect(
    url,
    new Headers({ 'set-cookie': cookieFor(`${state}.${projectId}`, 600, config) }),
  )
}

export type FinishDeps = {
  /** Links the server to the project, as `saveGuild` does. */
  save: (guild: DiscordInstall) => Promise<void>
  /** Whether the project still exists; a project deleted meanwhile links nothing. */
  projectExists: (projectId: string) => Promise<boolean>
  env?: NodeJS.ProcessEnv
  /** A seam for tests; by default Discord's token endpoint. */
  exchange?: (opts: {
    clientId: string
    clientSecret: string
    code: string
    redirectUri: string
  }) => Promise<DiscordInstallation>
}

/**
 * `GET /api/connect/discord/callback`: checks the state, asks Discord which server the bot joined
 * and links it to the project. Back on Setup with `?discord=connected`, or with what went wrong.
 */
export async function finishDiscordConnect(request: Request, deps: FinishDeps): Promise<Response> {
  const env = deps.env ?? process.env
  const found = discordConfig(env)
  if ('missing' in found) return redirect(setup('not_configured'))
  const { config } = found
  const headers = new Headers({ 'set-cookie': cookieFor('', 0, config) })
  const query = new URL(request.url).searchParams
  const [state = '', projectId = ''] = cookieValue(request, DISCORD_STATE_COOKIE).split('.')
  if (!verifyOAuthState(query.get('state') ?? '', state) || !projectId) {
    return redirect(setup('state'), headers)
  }
  if (query.get('error')) return redirect(setup('denied', projectId), headers)
  const code = query.get('code')
  if (!code) return redirect(setup('failed', projectId), headers)
  if (!(await deps.projectExists(projectId))) return redirect(setup('failed'), headers)

  let installation: DiscordInstallation
  try {
    installation = await (deps.exchange ?? exchangeDiscordOAuthCode)({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      code,
      redirectUri: config.redirectUri,
    })
  } catch (error) {
    const reason = error instanceof DiscordOAuthError ? error.code : String(error)
    console.error(JSON.stringify({ event: 'discord_connect_failed', projectId, reason }))
    return redirect(setup('failed', projectId), headers)
  }
  await deps.save({ guildId: installation.guildId, projectId, name: installation.guildName })
  return redirect(setup('connected', projectId), headers)
}
