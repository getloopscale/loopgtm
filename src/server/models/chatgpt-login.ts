// Adapted from getloopscale/loopfactory (Apache-2.0), src/server/factory/chatgpt-login.ts. See NOTICE.
import { CODEX_PROVIDER, loginWithDevice, readStoredOAuth } from 'loopzero-agents/auth'

import { chatgptRejected } from './chatgpt-health'
import { CHATGPT_STORE } from './chatgpt-store'

/**
 * The owner's ChatGPT subscription as the agents' model, through the OpenAI device login: the owner
 * opens an address, types a short code, and the credential is kept (0600) and refreshed by the
 * framework.
 */

export type LoginState =
  | { status: 'idle' }
  | { status: 'waiting'; userCode: string; verificationUri: string }
  | { status: 'error'; message: string }

export type ChatgptConnection = { connected: boolean; login: LoginState }

export type LoginDeps = {
  login?: typeof loginWithDevice
  read?: typeof readStoredOAuth
  env?: NodeJS.ProcessEnv
}

let current: LoginState = { status: 'idle' }

/** Whether a ChatGPT credential is kept that OpenAI still takes, and where a login in progress is. */
export function chatgptConnection(deps: LoginDeps = {}): ChatgptConnection {
  const read = deps.read ?? readStoredOAuth
  const env = deps.env ?? process.env
  const connected = read(CHATGPT_STORE, env) !== undefined && !chatgptRejected(env)
  // A login that finished leaves its credential behind; what it showed is no longer worth showing.
  if (connected && current.status === 'waiting') current = { status: 'idle' }
  return { connected, login: current }
}

/**
 * Starts the device login and returns the code to show, without waiting for the owner: the framework polls
 * until they approve, and a later `chatgptConnection` finds the credential. A login already waiting is
 * returned as it is, so pressing the button twice does not make two.
 */
export async function startChatgptLogin(deps: LoginDeps = {}): Promise<LoginState> {
  if (current.status === 'waiting') return current
  const login = deps.login ?? loginWithDevice
  const method = CODEX_PROVIDER.methods.find((m) => m.type === 'oauth')
  if (!method) {
    current = { status: 'error', message: 'the framework has no ChatGPT login method' }
    return current
  }
  const shown = new Promise<LoginState>((resolve) => {
    void login(
      CODEX_PROVIDER,
      method,
      CHATGPT_STORE,
      {
        onPrompt: ({ userCode, verificationUri }) => {
          current = { status: 'waiting', userCode, verificationUri }
          resolve(current)
        },
      },
      { env: deps.env ?? process.env },
    )
      .then(() => {
        current = { status: 'idle' }
      })
      .catch((error: unknown) => {
        current = {
          status: 'error',
          message: error instanceof Error ? error.message : String(error),
        }
        resolve(current)
      })
  })
  return shown
}

/** For tests: forget a login in progress. */
export function resetChatgptLogin() {
  current = { status: 'idle' }
}
