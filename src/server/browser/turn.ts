import { PublishLaterError } from '../queue/publish'

import { BrowserBusyError, type BrowserService } from './service'

/** The bot whose action holds the bots' Chrome in this app now, if any. */
let holder: string | null = null

/**
 * Runs `act` on the bots' Chrome, started for `botId` with `profile`, and stops Chrome when it ends.
 * Actions in this app take turns, even two of the same bot: the browser service lets a bot start
 * Chrome again while it runs, and the first action to end would stop Chrome under the other. A
 * turn held here, or Chrome held by another bot in the browser service, is a `BrowserBusyError`.
 */
export async function withBrowserTurn<T>(
  service: BrowserService,
  botId: string,
  profile: string,
  act: (endpoint: string) => Promise<T>,
): Promise<T> {
  if (holder) throw new BrowserBusyError(holder)
  holder = botId
  try {
    await service.start(botId, 'agent', profile)
    try {
      return await act(await service.cdpEndpoint())
    } finally {
      await service.stop()
    }
  } finally {
    holder = null
  }
}

/** How long a card waits for a busy Chrome before it tries again. */
const BUSY_WAIT_MS = 2 * 60_000

/**
 * The card waits for a busy Chrome: nothing was sent, so it goes back on the calendar a little
 * later and the attempt is not counted. One retry a minute later lost posts while another bot read
 * its metrics for longer than that (#356).
 */
export function waitForBrowser(error: BrowserBusyError, now: Date): PublishLaterError {
  return new PublishLaterError(
    `The bots' Chrome is busy (${error.message}); this card tries again in 2 minutes`,
    new Date(now.getTime() + BUSY_WAIT_MS),
  )
}
