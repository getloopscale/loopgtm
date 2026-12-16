import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

const PRUNE = join(__dirname, 'prune-backups.sh')
let dir = ''
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** A backup file whose age is `days`, so "newest" has a meaning. */
function backup(name: string, days: number) {
  writeFileSync(join(dir, name), 'x')
  const at = Date.now() / 1000 - days * 86_400
  utimesSync(join(dir, name), at, at)
}

describe('pruning the backups taken before a deploy', () => {
  it('keeps the newest of each kind and leaves daily and other files alone', () => {
    dir = mkdtempSync(join(tmpdir(), 'backups-'))
    for (const [i, sha] of ['a1', 'b2', 'c3'].entries()) {
      backup(`loopgtm-before-${sha}-2026-12-1${i}.sql.gz`, 3 - i)
      backup(`browser-profiles-before-${sha}-2026-12-1${i}.tar.gz`, 3 - i)
    }
    backup('loopgtm-daily-2026-12-01-0630.sql.gz', 15)
    backup('env-before-slack-owner-2026-12-09-0513', 7)

    execFileSync('bash', [PRUNE, dir, '2'])

    expect(readdirSync(dir).sort()).toEqual([
      'browser-profiles-before-b2-2026-12-11.tar.gz',
      'browser-profiles-before-c3-2026-12-12.tar.gz',
      'env-before-slack-owner-2026-12-09-0513',
      'loopgtm-before-b2-2026-12-11.sql.gz',
      'loopgtm-before-c3-2026-12-12.sql.gz',
      'loopgtm-daily-2026-12-01-0630.sql.gz',
    ])
  })
})
