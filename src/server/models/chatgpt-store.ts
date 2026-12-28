// Adapted from getloopscale/loopfactory (Apache-2.0), src/server/factory/chatgpt-login.ts. See NOTICE.
import { homedir } from 'node:os'

import type { CredentialStoreConfig } from 'loopzero-agents/auth'

/**
 * Where the owner's ChatGPT credential is kept. The framework's `openai-chatgpt` provider reads it
 * from this store, so the login must write there and nowhere else. `useOwnCredentialHome` points
 * `LOOPZERO_AUTH_HOME` at LoopGTM's own directory, so this is never loopfactory's login: a refresh
 * token rotates, and two users of one login would invalidate each other.
 */
export const CHATGPT_STORE: CredentialStoreConfig = {
  home: homedir(),
  dirName: '.loopzero',
  fileName: 'auth.json',
  homeEnvVar: 'LOOPZERO_AUTH_HOME',
}
