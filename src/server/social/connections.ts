import { linkedinConnected } from './linkedin'
import { xConnected } from './x'

/** A social platform the scheduler can publish to (module 13), as the Setup page shows it. */
export type Connection = {
  platform: 'linkedin' | 'x'
  /** The app keys are in the environment, so the owner can connect. */
  configured: boolean
  /** A token is stored. */
  connected: boolean
  connectPath: string
}

/** Each platform with its state. Facebook, Instagram and TikTok join as their publishers land. */
export function connections(env: NodeJS.ProcessEnv = process.env): Connection[] {
  return [
    {
      platform: 'linkedin',
      configured: Boolean(env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET),
      connected: linkedinConnected(env),
      connectPath: '/api/connect/linkedin',
    },
    {
      platform: 'x',
      configured: Boolean(env.X_CLIENT_ID && env.X_CLIENT_SECRET),
      connected: xConnected(env),
      connectPath: '/api/connect/x',
    },
  ]
}
