import { and, asc, eq } from 'drizzle-orm'

import type { ChartSpec, MetricResult } from '../../shared/analysis'
import type { AnswerView } from '../../shared/panel'
import type { Database } from '../db'
import { analysisCharts, analysisResults, botMessages, bots, projects } from '../db/schema'
import { panelAnswer, Workbench } from './citations'

/**
 * One answer of a project with what it cites, or null when the project has no such answer or the
 * answer cites nothing. The project is part of the lookup, so an id from another project reads
 * nothing.
 */
export async function readAnswer(
  db: Database,
  projectId: string,
  messageId: string,
): Promise<AnswerView | null> {
  const [row] = await db
    .select({
      text: botMessages.text,
      analysis: botMessages.analysis,
      createdAt: botMessages.createdAt,
      handle: bots.handle,
      name: bots.name,
      language: projects.language,
    })
    .from(botMessages)
    .innerJoin(bots, eq(bots.id, botMessages.botId))
    .innerJoin(projects, eq(projects.id, bots.projectId))
    .where(and(eq(botMessages.id, messageId), eq(bots.projectId, projectId)))
  if (!row?.analysis) return null
  const [results, charts] = await Promise.all([
    db
      .select()
      .from(analysisResults)
      .where(eq(analysisResults.botMessageId, messageId))
      .orderBy(asc(analysisResults.ref)),
    db
      .select()
      .from(analysisCharts)
      .where(eq(analysisCharts.botMessageId, messageId))
      .orderBy(asc(analysisCharts.ref)),
  ])
  // The turn as it was: the stored results and charts, under the refs the answer cites.
  const bench = new Workbench()
  for (const r of results) {
    bench.results.push({ ref: r.ref, query: r.query, result: r.result, readAt: r.readAt })
  }
  for (const c of charts) bench.charts.push({ ref: c.ref, spec: c.spec })
  const { parts, citations } = panelAnswer(row.analysis.template, bench, row.language)
  return {
    messageId,
    language: row.language,
    bot: { handle: row.handle, name: row.name },
    createdAt: row.createdAt.toISOString(),
    parts,
    citations: citations.map((c) => ({
      result: c.result,
      at: c.at,
      column: c.column,
      text: c.text,
    })),
    unverified: row.analysis.unverified,
    results: results.map((r) => ({
      ref: r.ref,
      query: r.query,
      result: r.result,
      readAt: r.readAt.toISOString(),
    })),
    charts: charts.map((c) => ({ ref: c.ref, spec: c.spec })),
  }
}

/** The chart of an answer with the result it draws, for its image; null when either is gone. */
export async function readChart(
  db: Database,
  messageId: string,
  ref: string,
): Promise<{ spec: ChartSpec; result: MetricResult; language: string } | null> {
  const [chart] = await db
    .select({ spec: analysisCharts.spec, projectId: analysisCharts.projectId })
    .from(analysisCharts)
    .where(and(eq(analysisCharts.botMessageId, messageId), eq(analysisCharts.ref, ref)))
  if (!chart) return null
  const [result] = await db
    .select({ result: analysisResults.result })
    .from(analysisResults)
    .where(
      and(eq(analysisResults.botMessageId, messageId), eq(analysisResults.ref, chart.spec.result)),
    )
  const [project] = await db
    .select({ language: projects.language })
    .from(projects)
    .where(eq(projects.id, chart.projectId))
  if (!result || !project) return null
  return { spec: chart.spec, result: result.result, language: project.language }
}
