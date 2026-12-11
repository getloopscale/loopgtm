/**
 * Makes a site's brand the project's active kit, from a checkout laid out as the LoopScale website
 * (`app/tokens.css`, fonts, logos, cover symbols and topics) or from the project's own GitHub
 * repository. Refuses the site when a logo fails the SVG allowlist or a ported symbol no longer
 * draws exactly as the site's cover file. Running it again with the same files inserts nothing:
 *
 *   npx tsx scripts/import-brand.ts --project <id|name> --from <dir>
 *   npx tsx scripts/import-brand.ts --project <id|name> --github
 */
import { parseArgs } from 'node:util'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'

import { githubSource, importBrand, localSource } from '../src/server/brand/import'
import { readDatabaseUrl } from '../src/server/db/config'
import * as schema from '../src/server/db/schema'
import { projectSiteRepo } from '../src/server/publishers/project-repo'

const USAGE = 'Usage: npx tsx scripts/import-brand.ts --project <id|name> (--from <dir> | --github)'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    from: { type: 'string' },
    github: { type: 'boolean', default: false },
  },
})
if (!values.project || Boolean(values.from) === values.github) {
  console.error(USAGE)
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
  let source
  if (values.from) {
    source = localSource(values.from)
  } else {
    const repo = await projectSiteRepo(db, project.id)
    if ('missing' in repo) throw new Error(repo.missing)
    source = githubSource(repo)
  }
  const result = await importBrand(db, project.id, source)
  console.log(
    result.status === 'identical'
      ? `Project "${project.name}": the kit from ${source.label} is identical to version ${result.version}; nothing was inserted.`
      : `Project "${project.name}": version ${result.version} imported from ${source.label} and active.`,
  )
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
} finally {
  await pool.end()
}
