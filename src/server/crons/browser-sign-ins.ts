import { asc, eq } from 'drizzle-orm'
import { defineCron } from 'loopzero/server/cron'

import { computerLink } from '../bots/browser-tools'
import { defaultBrowserService } from '../browser/service'
import { signedOutMessage, signedOutProfiles } from '../browser/sign-ins'
import { getDb } from '../db'
import { slackWorkspaces } from '../db/schema'
import { leadBotName } from '../slack/cards'
import { postToOwner } from '../slack/owner'

/** Raised when a profile is signed out and its project has no Slack to tell the owner in. */
export class SignInAlertError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SignInAlertError'
  }
}

/**
 * Every morning (09:00 UTC), checks the shared browser profiles of the bots and tells the owner in
 * Slack, through the project's lead bot, about each account that is signed out. X ends sessions on
 * its own now and then; keeping the profile on disk cannot prevent that, so the owner hears of it
 * before a bot fails on it.
 */
export default defineCron('browser-sign-ins', {
  schedule: '0 9 * * *',
  async handler() {
    const service = defaultBrowserService()
    if (!service) return
    const db = getDb()
    const missing: string[] = []
    for (const profile of await signedOutProfiles(db, (name, site) =>
      service.signedIn(name, site),
    )) {
      const [workspace] = await db
        .select({ teamId: slackWorkspaces.teamId })
        .from(slackWorkspaces)
        .where(eq(slackWorkspaces.projectId, profile.projectId))
        .orderBy(asc(slackWorkspaces.installedAt))
        .limit(1)
      if (!workspace) {
        missing.push(`${profile.profile} (project ${profile.projectId})`)
        continue
      }
      await postToOwner(workspace.teamId, {
        text: signedOutMessage(
          await leadBotName(db, profile.projectId),
          profile,
          computerLink(profile.projectId, profile.bots[0]!),
        ),
      })
    }
    if (missing.length > 0) {
      throw new SignInAlertError(
        `Signed out, with no Slack to tell the owner in: ${missing.join(', ')}`,
      )
    }
  },
})
