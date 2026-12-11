import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * The production image is built from the server's checkout, where ops/deploy/.env holds every
 * secret of the deploy. The Dockerfile copies the whole build context, so .dockerignore is what
 * keeps the env files and the GitHub App key out of the image layers.
 */

const ignored = readFileSync('.dockerignore', 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))

describe('the production image', () => {
  it('leaves out env files at any depth, such as ops/deploy/.env', () => {
    expect(ignored).toContain('**/.env')
    expect(ignored).toContain('**/.env.*')
  })

  it('leaves out the GitHub App key mounted on the server', () => {
    expect(ignored).toContain('ops/deploy/secrets')
    expect(ignored).toContain('**/*.pem')
  })
})
