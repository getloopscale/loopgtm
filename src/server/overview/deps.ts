import { projectDaily } from '../analytics/project'
import { getDb } from '../db'
import { geoHistory } from '../geo/store'
import { googleStatus } from '../google/status'
import { chatgptConnection } from '../models/chatgpt-login'
import { connections } from '../social/connections'
import type { OverviewDeps } from './build'

/** Where the overview reads in production: Postgres, Cloudflare, Search Console and the sessions. */
export function overviewDeps(): OverviewDeps {
  return {
    db: getDb(),
    now: () => new Date(),
    daily: projectDaily,
    google: () => googleStatus(),
    chatgptConnected: () => chatgptConnection().connected,
    social: () => connections(),
    geo: (projectId) => geoHistory(getDb(), projectId),
  }
}
