// Adapted from getloopscale/aifactory (Apache-2.0), src/server/panel/policy.ts. See NOTICE.
import type { RoutePolicyInput } from 'loopzero/server/define'

/** Only the signed-in owner. Every route uses it except the login, the logout and the health probe. */
export const ownerOnly = ({ subject }: RoutePolicyInput) =>
  subject?.id === 'owner' ? true : { allowed: false as const, reason: 'sign in to the panel' }
