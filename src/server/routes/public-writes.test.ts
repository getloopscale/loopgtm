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
  it('are only the five that loopzero.config.ts allows, each with its own check', () => {
    // A new entry here means a new open endpoint on the public address: give it a real policy,
    // or add it to the comment on `allowUnauthenticatedWrites` with the check that guards it.
    expect(publicWriteRoutes()).toEqual([
      'channels/github.ts',
      'channels/slack-interactions.ts',
      'channels/slack.ts',
      'channels/telegram.ts',
      'panel/logout.ts',
    ])
  })
})

/** Each exported route of every file, with the policy it is built with. */
function policies(): { file: string; method: string; policy: string }[] {
  return routeFiles(ROUTES).flatMap((file) => {
    const source = readFileSync(file, 'utf8')
    return [
      ...source.matchAll(
        /export const (GET|POST|PUT|PATCH|DELETE) = route\(\)\s*\.policy\(([^)]+)\)/g,
      ),
    ].map((m) => ({ file: relative(ROUTES, file), method: m[1]!, policy: m[2]!.replace(/'/g, '') }))
  })
}

/** Writes only the owner makes: they act in the owner's name or change who gets in. */
const OWNER_WRITES = [
  'POST projects.ts',
  'POST panel/chatgpt.ts',
  // Saves or forgets the Modal token the video studio spends on.
  'PUT studio.ts',
  'DELETE studio.ts',
  'PUT projects/[id]/automations.ts',
  'POST projects/[id]/week.ts',
  'POST projects/[id]/meetings.ts',
  // Files a held meeting action in the queue, where approving it starts a bot's work.
  'POST projects/[id]/meetings/[meetingId]/actions/[actionId]/file.ts',
  // The owner's word in a running meeting: a question spends a model call on their subscription.
  'POST projects/[id]/meetings/[meetingId]/messages.ts',
  'POST projects/[id]/meetings/[meetingId]/ideas/[ideaId]/dismiss.ts',
  'POST projects/[id]/meetings/[meetingId]/end.ts',
  'PUT projects/[id]/members.ts',
  'DELETE projects/[id]/members/[login].ts',
  'PUT projects/[id]/language.ts',
  'PUT projects/[id]/linkedin-language.ts',
  'PUT projects/[id]/linkedin-article-summaries.ts',
  'PUT projects/[id]/linkedin-page.ts',
  // Points the project at a database in the owner's Cloudflare account.
  'PUT projects/[id]/signups.ts',
  // Points the project's articles and code fixes at a GitHub repository.
  'PUT projects/[id]/site-repo.ts',
  'POST projects/[id]/bots.ts',
  'DELETE projects/[id]/bots/[handle].ts',
  'POST projects/[id]/bots/[handle]/messages.ts',
  'POST projects/[id]/bots/[handle]/welcome.ts',
  'POST projects/[id]/bots/[handle]/read.ts',
  'POST projects/[id]/bots/[handle]/routines.ts',
  'PATCH projects/[id]/bots/[handle]/routines/[routineId].ts',
  'DELETE projects/[id]/bots/[handle]/routines/[routineId].ts',
  'POST projects/[id]/bots/[handle]/routines/[routineId]/test.ts',
  // Turns on, hands over or turns off a Chrome that holds the bot's logins.
  'POST projects/[id]/bots/[handle]/computer.ts',
  // Points the video agent at a signed-in app, and opens that app's login in the bots' Chrome.
  'PUT projects/[id]/video-app.ts',
  'POST projects/[id]/video-app.ts',
  // Turns on narration, which spends on the instance's shared ElevenLabs key.
  'PUT projects/[id]/video-voice.ts',
  'POST projects/[id]/telegram/invites.ts',
  'DELETE projects/[id]/telegram/groups/[chatId].ts',
  'DELETE projects/[id]/slack/workspaces/[teamId].ts',
  'PATCH projects/[id]/slack/workspaces/[teamId].ts',
  'DELETE projects/[id]/discord/guilds/[guildId].ts',
  'PATCH projects/[id]/discord/guilds/[guildId].ts',
]

/** Screens only the owner reads: a bot's computer is a browser signed in to its accounts. */
const OWNER_READS = [
  'projects/[id]/bots/[handle]/computer.ts',
  // Names the owner's connected accounts and the browser profiles that hold their sign-ins.
  'projects/[id]/publishing-accounts.ts',
  // Lists every repository of every installation of the GitHub App, not only this project's.
  'projects/[id]/site-repo/reachable.ts',
  // Names the browser profile that holds a sign-in to the owner's app.
  'projects/[id]/video-app.ts',
  // Shows the voice spend of every project on the instance together, not only this one's.
  'projects/[id]/video-voice.ts',
]

describe('what a team member can reach', () => {
  it('a viewer reads every screen of a project', () => {
    const reads = policies().filter((r) => r.method === 'GET' && r.file.startsWith('projects/[id]'))
    expect(reads.length).toBeGreaterThan(8)
    for (const r of reads) {
      const expected = OWNER_READS.includes(r.file) ? 'ownerOnly' : 'viewProject'
      expect(`${r.file} ${r.policy}`).toBe(`${r.file} ${expected}`)
    }
  })

  it("only the owner opens a bot's screen", () => {
    const screen = policies().filter((r) => r.file.startsWith('computer/'))
    expect(screen.map((r) => `${r.method} ${r.file} ${r.policy}`)).toEqual([
      'GET computer/viewer-access.ts ownerOnly',
    ])
  })

  it('every write needs an editor of that project, or the owner', () => {
    const writes = policies().filter((r) => r.method !== 'GET' && r.policy !== 'public')
    expect(writes.length).toBeGreaterThan(15)
    for (const r of writes) {
      const key = `${r.method} ${r.file}`
      const expected = OWNER_WRITES.includes(key)
        ? 'ownerOnly'
        : r.file.startsWith('queue/')
          ? 'editCard'
          : 'editProject'
      expect(`${key} ${r.policy}`).toBe(`${key} ${expected}`)
    }
  })

  it("the owner settings stay the owner's alone", () => {
    const byFile = (file: string) =>
      policies()
        .filter((r) => r.file === file)
        .map((r) => r.policy)
    for (const file of [
      'usage.ts',
      'panel/chatgpt.ts',
      'connect/google.ts',
      'connect/google/callback.ts',
      'connect/linkedin.ts',
      'connect/linkedin/callback.ts',
      'connections.ts',
    ]) {
      expect(byFile(file), file).not.toEqual([])
      expect(
        byFile(file).every((p) => p === 'ownerOnly'),
        file,
      ).toBe(true)
    }
  })
})
