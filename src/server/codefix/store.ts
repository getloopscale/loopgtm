import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { auditFindings, auditRuns, codeFixes, geoAnswers, geoPrompts } from '../db/schema'
import { runForResult } from '../models/run'
import { listFiles, openPullRequest, readFile } from '../publishers/github'
import { projectSiteRepo } from '../publishers/project-repo'
import { runCodeFix, type FixTask } from './codefix'

export type FixSource = 'audit' | 'geo'

/** A page as a title names it: its path, or "the home page" for the root. */
export function pageName(url: string) {
  const path = new URL(url).pathname
  return path === '/' ? 'the home page' : path
}

/** The problem a finding or a GEO answer describes, in the words the coding agent reads. */
export async function fixTask(db: Database, source: FixSource, sourceId: string) {
  if (source === 'audit') {
    const [row] = await db
      .select({ finding: auditFindings, projectId: auditRuns.projectId })
      .from(auditFindings)
      .innerJoin(auditRuns, eq(auditRuns.id, auditFindings.runId))
      .where(eq(auditFindings.id, sourceId))
    if (!row) return undefined
    const { finding } = row
    const task: FixTask = {
      title: `${finding.kind.replace(/[-_]/g, ' ')} on ${pageName(finding.pageUrl)}`,
      detail: `${finding.detail} (page ${finding.pageUrl})`,
      fix: finding.fix,
    }
    return { projectId: row.projectId, task }
  }
  const [row] = await db
    .select({ answer: geoAnswers, prompt: geoPrompts })
    .from(geoAnswers)
    .innerJoin(geoPrompts, eq(geoPrompts.id, geoAnswers.promptId))
    .where(eq(geoAnswers.id, sourceId))
  if (!row?.answer.fix) return undefined
  const { answer, prompt } = row
  const task: FixTask = {
    title: `get cited for ${prompt.prompt}`.slice(0, 90),
    detail: `Asked "${prompt.prompt}", ${answer.engine} did not cite the site. It cited: ${
      answer.otherDomains.join(', ') || 'no other site'
    }.`,
    fix: answer.fix ?? '',
  }
  return { projectId: prompt.projectId, task }
}

export class CodeFixError extends Error {}

export async function queueCodeFix(
  db: Database,
  input: {
    source: FixSource
    sourceId: string
    /** When asked from a project's page: the item must be that project's, or nothing is queued. */
    projectId?: string
  },
  enqueueJob: (fixId: string) => Promise<void> | void,
) {
  const found = await fixTask(db, input.source, input.sourceId)
  if (!found || (input.projectId && found.projectId !== input.projectId)) {
    throw new CodeFixError(`No ${input.source} item ${input.sourceId} with a fix to make`)
  }
  const [row] = await db
    .insert(codeFixes)
    .values({ projectId: found.projectId, source: input.source, sourceId: input.sourceId })
    .returning()
  await enqueueJob(row!.id)
  return row!
}

const editSchema = z.object({ path: z.string().min(1), find: z.string(), replace: z.string() })

/** Runs one queued fix against the repository of the fix's project and records the pull request. */
export async function runCodeFixJob(fixId: string, { db, signal, extendLease }: TaskContext) {
  const [fix] = await db.select().from(codeFixes).where(eq(codeFixes.id, fixId))
  if (!fix) throw new Error(`Code fix ${fixId} does not exist`)
  const finish = (set: Partial<typeof codeFixes.$inferInsert>) =>
    db
      .update(codeFixes)
      .set({ ...set, finishedAt: new Date() })
      .where(eq(codeFixes.id, fixId))
  try {
    const repo = await projectSiteRepo(db, fix.projectId)
    if ('missing' in repo) throw new Error(repo.missing)
    const found = await fixTask(db, fix.source as FixSource, fix.sourceId)
    if (!found) throw new Error('The finding or answer is gone')
    const ledger = { agent: 'coder', projectId: fix.projectId }
    const outcome = await runCodeFix({
      task: found.task,
      listFiles: () => listFiles(repo),
      readFile: (path) => readFile(repo, path),
      pickFiles: async ({ system, message, allowed }) => {
        await extendLease(600)
        const schema = z.object({ paths: z.array(z.string()).max(12) }).superRefine((v, ctx) => {
          for (const p of v.paths) {
            if (!allowed.has(p))
              ctx.addIssue({ code: 'custom', message: `${p} is not in the list` })
          }
        })
        return (await runForResult({ name: 'coder', system, message, schema, signal, ledger }))
          .result.paths
      },
      writeEdits: async ({ system, message, check }) => {
        await extendLease(900)
        const schema = z
          .object({ summary: z.string().min(10), edits: z.array(editSchema).max(20) })
          .superRefine((v, ctx) => {
            for (const issue of check(v.edits)) ctx.addIssue({ code: 'custom', message: issue })
          })
        const run = await runForResult({
          name: 'coder',
          ledger,
          system,
          message,
          schema,
          signal,
          maxIterations: 8,
        })
        return run.result
      },
      openPullRequest: (change) => openPullRequest(repo, change),
      signal,
    })
    if (outcome.state === 'opened') {
      const table = fix.source === 'audit' ? auditFindings : geoAnswers
      await db
        .update(table)
        .set({ pullRequestUrl: outcome.pullRequestUrl })
        .where(eq(table.id, fix.sourceId))
    }
    await finish({
      state: outcome.state,
      summary: outcome.summary,
      pullRequestUrl: outcome.state === 'opened' ? outcome.pullRequestUrl : null,
    })
    return outcome
  } catch (error) {
    await finish({ state: 'failed', error: error instanceof Error ? error.message : String(error) })
    throw error
  }
}

export async function listCodeFixes(db: Database, projectId: string) {
  return db
    .select()
    .from(codeFixes)
    .where(eq(codeFixes.projectId, projectId))
    .orderBy(desc(codeFixes.createdAt))
}
