import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * loopmem holds what the bots remember about the owner and the project. On the production server it
 * must stay behind the app: reachable on the compose network only, and serving requests as the role
 * that row level security binds, never as the database owner or the superuser.
 */

const compose = readFileSync('ops/deploy/compose.yaml', 'utf8')
const initRoles = readFileSync('ops/loopmem/init-roles.sh', 'utf8')

function service(name: string): string {
  const start = compose.indexOf(`\n  ${name}:\n`)
  if (start < 0) throw new Error(`ops/deploy/compose.yaml has no service named ${name}`)
  const next = compose.slice(start + 1).search(/\n {2}[a-z-]+:\n|\n[a-z]+:\n/)
  return next < 0 ? compose.slice(start) : compose.slice(start, start + 1 + next)
}

describe('loopmem on the production server', () => {
  it('serves requests as loopmem_app and migrates as the owner', () => {
    const loopmem = service('loopmem')
    expect(loopmem).toMatch(/^ {6}LOOPMEM_PG_URI: postgres:\/\/loopmem_app:/m)
    expect(loopmem).toMatch(/^ {6}LOOPMEM_MIGRATE_PG_URI: postgres:\/\/loopmem:/m)
  })

  it('creates every role it connects as without superuser or row level security bypass', () => {
    for (const role of ['loopmem', 'loopmem_app', 'loopmem_worker']) {
      expect(initRoles).toMatch(new RegExp(`CREATE ROLE ${role} LOGIN .* NOSUPERUSER NOBYPASSRLS;`))
    }
  })

  it('publishes no port and stays off the network Caddy serves', () => {
    for (const name of ['loopmem', 'loopmem-db']) {
      const block = service(name)
      expect(block).not.toMatch(/^ {4}ports:/m)
      expect(block).not.toMatch(/networks: \[[^\]]*edge/)
    }
  })

  it('keeps its database off any network with a way out', () => {
    expect(service('loopmem-db')).toMatch(/^ {4}networks: \[internal\]$/m)
  })

  it('tells the app where loopmem answers', () => {
    expect(service('app')).toMatch(/^ {6}LOOPMEM_URL: http:\/\/loopmem:8080$/m)
  })
})
