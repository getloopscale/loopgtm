/**
 * The Modal token the video studio runs with, set by the owner on the Setup page. It is kept like
 * the social tokens, in a 0600 file under LOOPZERO_AUTH_HOME (a volume in production), and never
 * leaves the server: the panel only learns whether one is set.
 */
import { rmSync } from 'node:fs'
import { homedir } from 'node:os'

import {
  authFilePath,
  readAuthFile,
  writeCredential,
  type CredentialStoreConfig,
} from 'loopzero-agents/auth'
import { z } from 'zod'

export const STUDIO_STORE: CredentialStoreConfig = {
  home: homedir(),
  dirName: '.loopzero',
  fileName: 'modal.json',
  homeEnvVar: 'LOOPZERO_AUTH_HOME',
}

export const modalTokenSchema = z.object({
  tokenId: z
    .string()
    .trim()
    .regex(/^ak-\S+$/, 'A Modal token ID starts with ak-'),
  tokenSecret: z
    .string()
    .trim()
    .regex(/^as-\S+$/, 'A Modal token secret starts with as-'),
})
export type ModalToken = z.infer<typeof modalTokenSchema>

type Env = Record<string, string | undefined>

/** The token saved on the Setup page, if any. The file holds `id:secret` as its key. */
export function storedModalToken(env: Env = process.env): ModalToken | undefined {
  const stored = readAuthFile(STUDIO_STORE, env)
  if (!stored || !('api_key' in stored)) return undefined
  const [tokenId, tokenSecret] = stored.api_key.split(':')
  const parsed = modalTokenSchema.safeParse({ tokenId, tokenSecret })
  return parsed.success ? parsed.data : undefined
}

/** Where the studio's token comes from: the Setup page, the server's environment, or nowhere. */
export function studioConnection(env: Env = process.env): {
  source: 'setup' | 'environment' | null
} {
  if (storedModalToken(env)) return { source: 'setup' }
  if (env.LOOPGTM_STUDIO === 'modal') return { source: 'environment' }
  return { source: null }
}

/** Stores the token once `verify` shows Modal accepts it; a refused token is never written. */
export async function saveModalToken(
  token: ModalToken,
  env: Env,
  verify: (token: ModalToken) => Promise<void>,
): Promise<void> {
  await verify(token)
  writeCredential(
    { provider: 'modal', apiKey: `${token.tokenId}:${token.tokenSecret}` },
    STUDIO_STORE,
    env,
  )
}

export function forgetModalToken(env: Env = process.env): void {
  rmSync(authFilePath(STUDIO_STORE, env), { force: true })
}
