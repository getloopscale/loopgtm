import { describe, expect, it } from 'vitest'

import { RELEASE_WINDOW_DAYS, releasesToWrite, type ReleaseSeen } from './releases'

const now = new Date('2026-12-09T12:00:00Z')
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString()
const release = (id: number, published: string | null, extra: Partial<ReleaseSeen> = {}) => ({
  id,
  tag_name: `v0.${id}.0`,
  html_url: `https://github.com/acme/tool/releases/tag/v0.${id}.0`,
  name: `0.${id}.0`,
  body: 'Notes',
  draft: false,
  prerelease: false,
  published_at: published,
  ...extra,
})

describe('which releases become posts', () => {
  it('writes about a release published inside the window and not seen before', () => {
    const { write, tooOld } = releasesToWrite([release(1, daysAgo(2))], new Set(), now)
    expect(write.map((r) => r.id)).toEqual([1])
    expect(tooOld).toEqual([])
  })

  it('leaves out a release that only updated dependencies, and still writes about the news before it', () => {
    const bumped =
      '\n### Patch Changes\n\n- Updated dependencies [cb621f9]\n  - loopzero-agents@0.13.0\n'
    const news =
      '### Minor Changes\n\n- fc9fb14: Jobs run in parallel.\n- Updated dependencies [99a982e]\n  - x@1.0.0'
    const { write, superseded, dependenciesOnly } = releasesToWrite(
      [release(2, daysAgo(1), { body: bumped }), release(1, daysAgo(2), { body: news })],
      new Set(),
      now,
    )
    expect(write.map((r) => r.id)).toEqual([1])
    expect(dependenciesOnly.map((r) => r.id)).toEqual([2])
    expect(superseded).toEqual([])
  })

  it('keeps a release without notes, which says nothing about dependencies', () => {
    const { write, dependenciesOnly } = releasesToWrite(
      [release(1, daysAgo(1), { body: '' })],
      new Set(),
      now,
    )
    expect(write.map((r) => r.id)).toEqual([1])
    expect(dependenciesOnly).toEqual([])
  })

  it('never writes twice about a release it already saw', () => {
    const { write, tooOld } = releasesToWrite([release(1, daysAgo(2))], new Set([1]), now)
    expect(write).toEqual([])
    expect(tooOld).toEqual([])
  })

  it(`marks a release older than ${RELEASE_WINDOW_DAYS} days as too old instead of writing about it`, () => {
    const { write, tooOld } = releasesToWrite(
      [release(1, daysAgo(RELEASE_WINDOW_DAYS + 1))],
      new Set(),
      now,
    )
    expect(write).toEqual([])
    expect(tooOld.map((r) => r.id)).toEqual([1])
  })

  it('skips drafts and pre-releases without marking them, so a later full release still counts', () => {
    const { write, tooOld } = releasesToWrite(
      [release(1, daysAgo(1), { prerelease: true }), release(2, null, { draft: true })],
      new Set(),
      now,
    )
    expect(write).toEqual([])
    expect(tooOld).toEqual([])
  })

  it('writes about the newest release only, and marks the older ones of the window as superseded', () => {
    const { write, superseded } = releasesToWrite(
      [1, 2, 3, 4].map((id) => release(id, daysAgo(5 - id))),
      new Set(),
      now,
    )
    expect(write.map((r) => r.id)).toEqual([4])
    expect(superseded.map((r) => r.id)).toEqual([3, 2, 1])
  })

  it('writes about the newest release of each package of a monorepo, not one for the whole repo', () => {
    const tagged = (id: number, tag: string, days: number) =>
      release(id, daysAgo(days), { tag_name: tag, name: tag })
    const { write, superseded } = releasesToWrite(
      [
        tagged(1, 'loopzero@0.6.0', 3),
        tagged(2, 'loopzero@0.7.0', 1),
        tagged(3, 'loopclaw@0.3.0', 2),
        tagged(4, 'create-loopzero@0.2.2', 2),
      ],
      new Set(),
      now,
    )
    expect(write.map((r) => r.id).sort()).toEqual([2, 3, 4])
    expect(superseded.map((r) => r.id)).toEqual([1])
  })

  it('keeps scoped package tags apart from each other', () => {
    const tagged = (id: number, tag: string) => release(id, daysAgo(1), { tag_name: tag })
    const { write } = releasesToWrite(
      [tagged(1, '@loopzero/ui@1.0.0'), tagged(2, '@loopzero/sdk@2.0.0')],
      new Set(),
      now,
    )
    expect(write.map((r) => r.id).sort()).toEqual([1, 2])
  })
})
