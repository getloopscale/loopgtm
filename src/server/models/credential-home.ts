import { homedir } from 'node:os'
import { join } from 'node:path'

/** Where LoopGTM keeps its ChatGPT credential when `LOOPZERO_AUTH_HOME` does not say otherwise. */
export const CREDENTIAL_DIR = '.loopgtm'

/**
 * Points LoopZero's credential store at LoopGTM's own directory. The framework's `openai-chatgpt`
 * provider and its device login read `LOOPZERO_AUTH_HOME`, and without it both use `~/.loopzero`,
 * the directory loopfactory logs in to. A refresh token rotates on every refresh, so two apps on one
 * login would sign each other out. A value already set (a deploy's volume) is kept.
 */
export function useOwnCredentialHome(
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string {
  if (!env.LOOPZERO_AUTH_HOME?.trim()) env.LOOPZERO_AUTH_HOME = join(home, CREDENTIAL_DIR)
  return env.LOOPZERO_AUTH_HOME
}
