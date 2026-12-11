/**
 * Connects a project to its GitHub repository from the command line, with the checks the Setup
 * screen runs: the LoopGTM GitHub App must be installed on the repository and the base branch must
 * exist. Used once in production to keep the LoopScale project on getloopscale/website, right
 * after the deploy that brought per-project repositories left every project unconnected:
 *
 *   npx tsx scripts/set-project-repo.ts --project <id|name> --repo owner/name [--base workspace]
 */
import { parseArgs } from 'node:util'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'

import { readDatabaseUrl } from '../src/server/db/config'
import * as schema from '../src/server/db/schema'
import {
  connectSiteRepo,
  DEFAULT_SITE_BASE,
  siteRepoSchema,
} from '../src/server/publishers/project-repo'

const USAGE =
  'Usage: npx tsx scripts/set-project-repo.ts --project <id|name> --repo owner/name [--base workspace]'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    repo: { type: 'string' },
    base: { type: 'string', default: DEFAULT_SITE_BASE },
  },
})
if (!values.project || !values.repo) {
  console.error(USAGE)
  process.exit(2)
}
const [owner, name, ...rest] = values.repo.split('/')
const parsed = siteRepoSchema.safeParse({ owner, name, base: values.base })
if (rest.length > 0 || !parsed.success) {
  console.error(`--repo must look like owner/name and --base must be a branch name. ${USAGE}`)
  process.exit(2)
}

const pool = new pg.Pool({ connectionString: readDatabaseUrl() })
try {
  const db = drizzle(pool, { schema })
  const column = UUID.test(values.project) ? schema.projects.id : schema.projects.name
  const found = await db
    .select({ id: schema.projects.id, name: schema.projects.name })
    .from(schema.projects)
    .where(eq(column, values.project))
  if (found.length !== 1) {
    throw new Error(
      found.length === 0
        ? `No project with the id or name "${values.project}"`
        : `${found.length} projects are named "${values.project}"; pass the id instead`,
    )
  }
  const project = found[0]!
  const repo = await connectSiteRepo(db, project.id, parsed.data)
  console.log(
    `Project "${project.name}" (${project.id}) now publishes to ${repo?.owner}/${repo?.name}, into ${repo?.base}.`,
  )
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await pool.end()
}
