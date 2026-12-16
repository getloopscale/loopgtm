import { and, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { documents, geoAnswers, geoProfiles, geoPrompts, pages, projects } from '../db/schema'
import { runForResult } from '../models/run'
import { retryOnNoResult } from '../models/settle'
import { analyzeAnswer, competitorNames, domainOf, type BrandProfile } from './analyze'
import { recordUsage } from '../usage/ledger'
import { configuredEngines, type AnswerEngine } from './engines'
import type { ProjectLanguage } from '../team/store'
import { geoFixSystem } from './fix-prompt'
import { siteName } from '../../shared/site'

/** Answers kept per prompt in the history the interface shows. */
const HISTORY_PER_PROMPT = 60
/** Pages listed to the model that suggests a fix, so it can name one to change. */
const PAGES_FOR_FIX = 40

type Profile = Omit<BrandProfile, 'siteDomain'>

export type GeoDeps = {
  engines?: AnswerEngine[]
  suggestFix?: (gap: {
    prompt: string
    answer: string
    cited: string[]
    signal: AbortSignal
  }) => Promise<string>
  deriveProfile?: (projectId: string, signal: AbortSignal) => Promise<Profile>
}

export async function saveProfile(db: Database, projectId: string, profile: Profile) {
  const values = { ...profile, updatedAt: new Date() }
  await db
    .insert(geoProfiles)
    .values({ projectId, ...values })
    .onConflictDoUpdate({ target: geoProfiles.projectId, set: values })
}

export async function readProfile(db: Database, projectId: string) {
  const [row] = await db.select().from(geoProfiles).where(eq(geoProfiles.projectId, projectId))
  return row
}

/** Adds prompts to the project's list; one already there is left as it is. */
export async function addPrompts(db: Database, projectId: string, prompts: string[]) {
  const clean = [...new Set(prompts.map((p) => p.trim()).filter(Boolean))]
  if (clean.length === 0) return []
  return db
    .insert(geoPrompts)
    .values(clean.map((prompt) => ({ projectId, prompt })))
    .onConflictDoNothing()
    .returning()
}

export async function updatePrompt(
  db: Database,
  projectId: string,
  promptId: string,
  change: { enabled?: boolean; delete?: boolean },
) {
  const where = and(eq(geoPrompts.id, promptId), eq(geoPrompts.projectId, projectId))
  if (change.delete) return (await db.delete(geoPrompts).where(where).returning())[0]
  return (await db.update(geoPrompts).set({ enabled: change.enabled }).where(where).returning())[0]
}

/** Every prompt of the project with its answers, newest first. */
export async function geoHistory(db: Database, projectId: string) {
  const prompts = await db
    .select()
    .from(geoPrompts)
    .where(eq(geoPrompts.projectId, projectId))
    .orderBy(geoPrompts.createdAt)
  if (prompts.length === 0) return []
  const answers = await db
    .select()
    .from(geoAnswers)
    .where(
      inArray(
        geoAnswers.promptId,
        prompts.map((p) => p.id),
      ),
    )
    .orderBy(desc(geoAnswers.askedAt))
  return prompts.map((p) => ({
    ...p,
    answers: answers.filter((a) => a.promptId === p.id).slice(0, HISTORY_PER_PROMPT),
  }))
}

/** Brand terms from the project name, competitors from its competitors document. */
export async function modelProfile(
  db: Database,
  projectId: string,
  signal: AbortSignal,
): Promise<Profile> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
  const stem = siteName(project!.siteUrl)
  const brandTerms = [...new Set([project!.name, stem])]
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, 'competitors')))
  if (!doc || doc.state !== 'ready') return { brandTerms, competitors: [] }
  const names = competitorNames(doc.content)
  if (names.length === 0) return { brandTerms, competitors: [] }
  const { result } = await retryOnNoResult(
    () =>
      runForResult({
        name: 'geo-profile',
        ledger: { agent: 'geo', projectId },
        system:
          'You know the websites of software companies. Answer only with domains you are sure of.',
        message: `Give the domain of each company's own website, for example render.com for Render. When its line links the company's own site, use that domain; a link to ${domainOf(project!.siteUrl)} is a comparison page, not the company's site. Leave out a company whose domain you are not sure of.\n\n${names.map((n) => `${n}: ${doc.content.split('\n').find((l) => l.includes(`**${n}`)) ?? ''}`).join('\n')}`,
        schema: z.object({
          competitors: z.array(z.object({ name: z.string().min(1), domain: z.string().min(3) })),
        }),
        signal,
      }),
    { signal },
  )
  const competitors = result.competitors
    .filter((c) => names.includes(c.name))
    .map((c) => ({ ...c, domain: domainOf(`https://${c.domain}`) }))
  return { brandTerms, competitors }
}

/** What to change on the site so an assistant cites it for this prompt. */
function modelFix(db: Database, projectId: string, language: ProjectLanguage) {
  return async (gap: { prompt: string; answer: string; cited: string[]; signal: AbortSignal }) => {
    const list = await db
      .select({ url: pages.url, title: pages.title })
      .from(pages)
      .where(and(eq(pages.projectId, projectId), eq(pages.status, 200)))
      .limit(PAGES_FOR_FIX)
    const { result } = await retryOnNoResult(
      () =>
        runForResult({
          name: 'geo-fix',
          ledger: { agent: 'geo', projectId },
          system: geoFixSystem(language),
          message: `Question: ${gap.prompt}\n\nThe assistant answered:\n${gap.answer.slice(0, 3000)}\n\nIt cited: ${gap.cited.join(', ') || 'nothing'}\n\nThe site's pages:\n${list.map((p) => `${p.url} ${p.title ?? ''}`).join('\n')}`,
          schema: z.object({ fix: z.string().min(20).max(1200) }),
          signal: gap.signal,
        }),
      { signal: gap.signal },
    )
    return result.fix
  }
}

/**
 * Asks every engine every enabled prompt, records what each answer says about the site, and for a
 * prompt where an engine did not cite the site, stores one suggested fix.
 */
export async function runGeo(projectId: string, ctx: TaskContext, deps: GeoDeps = {}) {
  const { db, signal, extendLease } = ctx
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
  if (!project) throw new Error(`Project ${projectId} does not exist`)
  let profile = await readProfile(db, projectId)
  if (!profile) {
    const derived = await (deps.deriveProfile ?? ((id, s) => modelProfile(db, id, s)))(
      projectId,
      signal,
    )
    await saveProfile(db, projectId, derived)
    profile = await readProfile(db, projectId)
  }
  const brand: BrandProfile = {
    siteDomain: domainOf(project.siteUrl),
    brandTerms: profile!.brandTerms,
    competitors: profile!.competitors,
  }
  const engines = deps.engines ?? configuredEngines()
  const suggestFix =
    deps.suggestFix ?? modelFix(db, projectId, project.language === 'pt-BR' ? 'pt-BR' : 'en')
  const prompts = await db
    .select()
    .from(geoPrompts)
    .where(and(eq(geoPrompts.projectId, projectId), eq(geoPrompts.enabled, true)))
  let cited = 0
  let asked = 0
  for (const prompt of prompts) {
    const gaps: { id: string; answer: string; cited: string[] }[] = []
    for (const engine of engines) {
      await extendLease(180)
      asked++
      try {
        const answer = await engine.ask(prompt.prompt, signal)
        const analysis = analyzeAnswer(answer, brand)
        if (analysis.domainCited) cited++
        const [row] = await db
          .insert(geoAnswers)
          .values({ promptId: prompt.id, engine: engine.name, ...answer, ...analysis })
          .returning()
        if (!analysis.domainCited)
          gaps.push({ id: row!.id, answer: answer.answer, cited: answer.citations })
      } catch (error) {
        await db.insert(geoAnswers).values({
          promptId: prompt.id,
          engine: engine.name,
          error: error instanceof Error ? error.message : String(error),
        })
      } finally {
        // The engines report no price, so the ledger counts the call with an unknown cost.
        await recordUsage(db, {
          projectId,
          agent: 'geo',
          kind: engine.name === 'chatgpt' ? 'model' : 'api',
          provider: engine.name,
          model: engine.label,
          inputTokens: 0,
          outputTokens: 0,
          costUsd: null,
        })
      }
    }
    if (gaps.length > 0) {
      try {
        const fix = await suggestFix({
          prompt: prompt.prompt,
          answer: gaps[0]!.answer,
          cited: [...new Set(gaps.flatMap((g) => g.cited))],
          signal,
        })
        await db
          .update(geoAnswers)
          .set({ fix })
          .where(
            inArray(
              geoAnswers.id,
              gaps.map((g) => g.id),
            ),
          )
      } catch (error) {
        // The answers are recorded; a failed suggestion only leaves the fix empty.
        await db
          .update(geoAnswers)
          .set({ fix: `No fix suggested: ${error instanceof Error ? error.message : error}` })
          .where(
            inArray(
              geoAnswers.id,
              gaps.map((g) => g.id),
            ),
          )
      }
    }
  }
  return `Asked ${prompts.length} prompt(s) on ${engines.length} engine(s): the site was cited in ${cited} of ${asked} answers.`
}

/** Questions a buyer would ask an AI assistant before finding this product, from its strategy. */
export async function suggestPrompts(db: Database, projectId: string, signal?: AbortSignal) {
  const docs = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.projectId, projectId),
        inArray(documents.kind, ['product', 'marketing-strategy', 'competitors']),
      ),
    )
  const ready = docs.filter((d) => d.state === 'ready')
  if (ready.length === 0) {
    throw new Error('Write the strategy documents first; the suggestions come from them')
  }
  const { result } = await runForResult({
    name: 'geo-prompts',
    ledger: { agent: 'geo', projectId },
    system:
      'You write the questions buyers type into ChatGPT, Gemini or Perplexity. Each question is how a person would ask before they know the product: a need, a comparison or a "best tool for" question. Never name the product itself.',
    message: `Write 10 such questions for the product these documents describe, in the language of its site.\n\n${ready
      .map((d) => d.content)
      .join('\n\n')
      .slice(0, 30_000)}`,
    schema: z.object({ prompts: z.array(z.string().min(10).max(300)).min(5).max(15) }),
    signal,
  })
  return result.prompts
}
