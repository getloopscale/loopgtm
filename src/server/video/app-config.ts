/**
 * The signed-in app a project's videos film, and the owner's one sign-in to it in the bots'
 * browser. The password never reaches LoopGTM: the owner types it into Chrome's live screen, and
 * the session stays in the browser profile.
 */
import { viewerPage } from '../browser/computer'
import { eq } from 'drizzle-orm'

import type { VideoApp } from '../../shared/video-app'
import type { BrowserService } from '../browser/service'
import type { Database } from '../db'
import { projects } from '../db/schema'
import { VIDEO_BROWSER_HOLDER } from './app-capture'

/** The project has no app to film, so there is no profile to sign in with. */
export class NoVideoAppError extends Error {
  override name = 'NoVideoAppError'
}

/** The project's app to film, null when off, or undefined when the project does not exist. */
export async function readVideoApp(db: Database, projectId: string): Promise<VideoApp | undefined> {
  const [row] = await db
    .select({ appUrl: projects.videoAppUrl, profile: projects.videoAppProfile })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!row) return undefined
  return row.appUrl && row.profile ? { appUrl: row.appUrl, profile: row.profile } : null
}

/** Sets the app to film, or turns app filming off with null. False when the project does not exist. */
export async function setVideoApp(
  db: Database,
  projectId: string,
  app: VideoApp,
): Promise<boolean> {
  const rows = await db
    .update(projects)
    .set({ videoAppUrl: app?.appUrl ?? null, videoAppProfile: app?.profile ?? null })
    .where(eq(projects.id, projectId))
    .returning({ id: projects.id })
  return rows.length > 0
}

/**
 * Turns the app's browser profile on in login mode for the owner (`sign-in`), or turns that
 * Chrome off (`done`), leaving a Chrome another bot holds alone.
 */
export async function appSignIn(
  db: Database,
  service: BrowserService,
  projectId: string,
  action: 'sign-in' | 'done',
): Promise<{ state: 'on'; viewerUrl: string } | { state: 'off' }> {
  if (action === 'done') {
    const current = await service.current()
    if (current.state === 'on' && current.botId === VIDEO_BROWSER_HOLDER) await service.stop()
    return { state: 'off' }
  }
  const app = await readVideoApp(db, projectId)
  if (!app) throw new NoVideoAppError('Save the app and its browser profile first')
  // Chrome opens on the app, so the owner signs in without typing its address into the screen.
  await service.start(VIDEO_BROWSER_HOLDER, 'login', app.profile, app.appUrl)
  // The viewer's own page, as the bots' screen opens it: the bare base is noVNC's file listing.
  return { state: 'on', viewerUrl: viewerPage(service.viewerUrl, false) }
}
