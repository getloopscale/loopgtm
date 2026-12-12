/**
 * Adding the LoopGTM Slack app to a workspace from a project's Setup block. The owner goes to
 * Slack's consent screen and comes back with a code; the code becomes that workspace's bot token,
 * kept in the credential store, and the workspace is linked to the project the owner started from.
 */
import { generateOAuthState, verifyOAuthState } from 'loopzero/server/auth'
import type { CredentialStore } from 'loopzero-gateway'
import {
  exchangeSlackOAuthCode,
  SlackOAuthError,
  slackInstallUrl,
  type SlackInstallation,
} from 'loopzero-gateway-slack/workspace'

import { cookieValue, publicOrigin, redirect, stateCookie } from '../oauth-state'
import { type SlackInstall, tokenKey } from './workspaces'

export const SLACK_STATE_COOKIE = 'loopgtm_slack_state'
const CALLBACK = '/api/connect/slack/callback'

/**
 * What the app asks a workspace for: to post, to post under each teammate's name and face, to react,
 * to read the messages of the channels, private channels and direct messages it is in (Slack
 * delivers only those), and to read people's names, so the team knows who asked.
 */
export const SLACK_SCOPES = [
  'chat:write',
  'chat:write.customize',
  'reactions:write',
  'channels:history',
  'groups:history',
  'im:history',
  'users:read',
] as const

/**
 * Whether the app may post under each teammate's name and face (`chat:write.customize`). Without
 * that scope, a meeting's thread opens each message with the bot's name in bold instead.
 */
export const SLACK_POSTS_AS_BOTS = SLACK_SCOPES.some((scope) => scope === 'chat:write.customize')

type Config = { clientId: string; clientSecret: string; redirectUri: string }

export function slackConfig(env: NodeJS.ProcessEnv): { config: Config } | { missing: string[] } {
  const missing = ['SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET', 'SLACK_SIGNING_SECRET'].filter(
    (k) => !env[k],
  )
  if (missing.length) return { missing }
  return {
    config: {
      clientId: env.SLACK_CLIENT_ID ?? '',
      clientSecret: env.SLACK_CLIENT_SECRET ?? '',
      redirectUri: `${publicOrigin(env)}${CALLBACK}`,
    },
  }
}

/** The state cookie holds the one-time state and the project the install was started from. */
const cookieFor = (value: string, maxAge: number, config: Config) =>
  stateCookie(SLACK_STATE_COOKIE, value, {
    path: CALLBACK,
    maxAge,
    secure: config.redirectUri.startsWith('https://'),
  })

const setup = (outcome: string, projectId?: string) =>
  `/setup?slack=${outcome}${projectId ? `#slack-${projectId}` : ''}`

/** `GET /api/connect/slack?project=<id>`: off to Slack's consent screen for that project. */
export function startSlackConnect(
  projectId: string,
  env: NodeJS.ProcessEnv = process.env,
): Response {
  const found = slackConfig(env)
  if ('missing' in found) {
    return Response.json({ error: 'slack_not_configured', missing: found.missing }, { status: 503 })
  }
  const { config } = found
  const state = generateOAuthState()
  const url = slackInstallUrl({
    clientId: config.clientId,
    scopes: SLACK_SCOPES,
    redirectUri: config.redirectUri,
    state,
  })
  return redirect(
    url,
    new Headers({ 'set-cookie': cookieFor(`${state}.${projectId}`, 600, config) }),
  )
}

export type FinishDeps = {
  store: CredentialStore
  /** Links the workspace to the project, as `saveWorkspace` does. */
  save: (workspace: SlackInstall) => Promise<void>
  env?: NodeJS.ProcessEnv
  /** A seam for tests; by default Slack's `oauth.v2.access`. */
  exchange?: (opts: {
    clientId: string
    clientSecret: string
    code: string
    redirectUri: string
  }) => Promise<SlackInstallation>
  /** Whether the project still exists; a project deleted meanwhile links nothing. */
  projectExists: (projectId: string) => Promise<boolean>
}

/**
 * `GET /api/connect/slack/callback`: checks the state, trades the code for the workspace's bot
 * token, keeps the token and links the workspace to the project. Back on Setup with
 * `?slack=connected`, or with what went wrong.
 */
export async function finishSlackConnect(request: Request, deps: FinishDeps): Promise<Response> {
  const env = deps.env ?? process.env
  const found = slackConfig(env)
  if ('missing' in found) return redirect(setup('not_configured'))
  const { config } = found
  const headers = new Headers({ 'set-cookie': cookieFor('', 0, config) })
  const query = new URL(request.url).searchParams
  const [state = '', projectId = ''] = cookieValue(request, SLACK_STATE_COOKIE).split('.')
  if (!verifyOAuthState(query.get('state') ?? '', state) || !projectId) {
    return redirect(setup('state'), headers)
  }
  if (query.get('error')) return redirect(setup('denied', projectId), headers)
  const code = query.get('code')
  if (!code) return redirect(setup('failed', projectId), headers)
  if (!(await deps.projectExists(projectId))) return redirect(setup('failed'), headers)

  let installation: SlackInstallation
  try {
    installation = await (deps.exchange ?? exchangeSlackOAuthCode)({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      code,
      redirectUri: config.redirectUri,
    })
  } catch (error) {
    const reason = error instanceof SlackOAuthError ? error.code : String(error)
    console.error(JSON.stringify({ event: 'slack_connect_failed', projectId, reason }))
    return redirect(setup('failed', projectId), headers)
  }
  await deps.store.set(tokenKey(installation.teamId), installation.botToken)
  await deps.save({
    teamId: installation.teamId,
    projectId,
    name: installation.teamName,
    botUserId: installation.botUserId,
  })
  return redirect(setup('connected', projectId), headers)
}
