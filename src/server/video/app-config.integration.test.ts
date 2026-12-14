import { viewerPage } from '../browser/computer'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { BrowserService } from '../browser/service'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { VIDEO_BROWSER_HOLDER } from './app-capture'
import { NoVideoAppError, appSignIn, readVideoApp, setVideoApp } from './app-config'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the app a project films', () => {
  let pool: pg.Pool
  let db: Database
  let project: string

  const service = (holder?: string) =>
    ({
      viewerUrl: 'https://gtm.test/computer/',
      current: vi.fn(async () =>
        holder ? { state: 'on', botId: holder, mode: 'login' } : { state: 'off' },
      ),
      start: vi.fn(async () => ({ state: 'on' })),
      stop: vi.fn(async () => {}),
    }) as unknown as BrowserService

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [row] = await db
      .insert(schema.projects)
      .values({ name: 'App config', siteUrl: `https://app-config-${Date.now()}.test/` })
      .returning()
    project = row!.id
  })

  afterAll(async () => {
    if (project) await db.delete(schema.projects).where(eq(schema.projects.id, project))
    await pool?.end()
  })

  it('keeps the app and its profile, and turns filming off with null', async () => {
    expect(await readVideoApp(db, project)).toBeNull()
    await setVideoApp(db, project, { appUrl: 'https://app.x.test/', profile: 'app-x' })
    expect(await readVideoApp(db, project)).toEqual({
      appUrl: 'https://app.x.test/',
      profile: 'app-x',
    })
    await setVideoApp(db, project, null)
    expect(await readVideoApp(db, project)).toBeNull()
  })

  it('opens the saved profile in login mode for the owner', async () => {
    await setVideoApp(db, project, { appUrl: 'https://app.x.test/', profile: 'app-x' })
    const browser = service()
    const signIn = await appSignIn(db, browser, project, 'sign-in')
    // The bare /computer/ answered noVNC's file listing in production, not the screen.
    expect(signIn).toEqual({
      state: 'on',
      viewerUrl: viewerPage('https://gtm.test/computer/', false),
    })
    // Chrome opens on the app, not on a new tab the owner has to type the address into.
    expect(browser.start).toHaveBeenCalledWith(
      VIDEO_BROWSER_HOLDER,
      'login',
      'app-x',
      'https://app.x.test/',
    )
  })

  it('refuses to open a sign-in when no app is saved', async () => {
    await setVideoApp(db, project, null)
    await expect(appSignIn(db, service(), project, 'sign-in')).rejects.toThrow(NoVideoAppError)
  })

  it("turns off only the Chrome the video holds, never another bot's", async () => {
    const theirs = service('11111111-1111-4111-8111-111111111111')
    await appSignIn(db, theirs, project, 'done')
    expect(theirs.stop).not.toHaveBeenCalled()
    const ours = service(VIDEO_BROWSER_HOLDER)
    await appSignIn(db, ours, project, 'done')
    expect(ours.stop).toHaveBeenCalled()
  })
})
