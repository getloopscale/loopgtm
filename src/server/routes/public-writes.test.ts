import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { describe, expect, it } from 'vitest'

const ROUTES = join(__dirname)

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return routeFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.includes('.test.') ? [path] : []
  })
}

/** Files that export a POST, PUT, PATCH or DELETE route open to anyone. */
function publicWriteRoutes(): string[] {
  return routeFiles(ROUTES)
    .filter((file) => {
      const source = readFileSync(file, 'utf8')
      return (
        /export const (POST|PUT|PATCH|DELETE)\b/.test(source) &&
        source.includes(".policy('public')")
      )
    })
    .map((file) => relative(ROUTES, file))
    .sort()
}

describe('routes anyone can write to', () => {
  it('are only the three that loopzero.config.ts allows, each with its own check', () => {
    // A new entry here means a new open endpoint on the public address: give it a real policy,
    // or add it to the comment on `allowUnauthenticatedWrites` with the check that guards it.
    expect(publicWriteRoutes()).toEqual([
      'channels/telegram.ts',
      'panel/login.ts',
      'panel/logout.ts',
    ])
  })
})
