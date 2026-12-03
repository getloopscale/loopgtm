// Adapted from getloopscale/aifactory (Apache-2.0), src/server/routes/panel/me.ts. See NOTICE.
import { route } from 'loopzero/server/define'

/** Whether this browser is signed in, so the interface knows whether to show the login. */
export const GET = route()
  .policy('public')
  .handler(({ ctx }) => ({ owner: (ctx as { subject?: { id?: string } }).subject?.id === 'owner' }))
  .build()
