import { tool } from 'loopzero/server/define'

import { ChartSpecError, chartSpec, planChart } from '../../shared/analysis'
import {
  METRIC_GUIDE,
  METRIC_NAMES,
  MetricUnavailableError,
  metricQuery,
  runMetric,
  type AnalysisSources,
} from './catalog'
import { cellToken, type Workbench } from './citations'

/** The names of the analysis tools, which a bot with any data tool gets. */
export const ANALYSIS_TOOL_NAMES = ['query_metric', 'make_chart'] as const

/** How to write numbers, said in the tool output the model reads right before it writes. */
const CITE_RULE =
  'Write every number of your answer as its cite token, exactly as given, such as [[q1.last.visits]]: the server replaces it with the value. Never type a number yourself, not even a rounded or computed one; if you need a figure that is not here, say you do not have it.'

/** The tool output for one result: its rows and figures, each value with the token that cites it. */
export function describeResult(ref: string, result: Awaited<ReturnType<typeof runMetric>>) {
  const measures = result.columns.filter((c) => c.role === 'measure')
  return JSON.stringify({
    result: ref,
    title: result.title,
    definition: result.definition,
    source: result.source,
    period: { from: result.from, to: result.to },
    columns: result.columns.map((c) => ({ key: c.key, label: c.label, role: c.role })),
    rows: result.rows.map((row, i) => {
      const out: Record<string, unknown> = { row: i + 1 }
      for (const c of result.columns) {
        const value = row[c.key]
        out[c.key] =
          c.role === 'measure' && typeof value === 'number'
            ? { value, cite: cellToken(ref, i + 1, c.key) }
            : value
      }
      return out
    }),
    figures: result.stats.map((s) => ({
      what: s.label,
      value: s.value,
      cite: cellToken(ref, s.key, s.column),
    })),
    notes: result.notes,
    how_to_write_numbers: CITE_RULE,
    measures: measures.map((m) => m.key),
  })
}

/** The analysis tools of one turn, writing what they read to the turn's workbench. */
export function analysisTools(sources: AnalysisSources, bench: Workbench) {
  const query = tool('query_metric')
    .describe(
      [
        "Read one of the project's metrics for a period. The answer lists rows and figures (total, latest, previous, change, change in %), each with a cite token to write in your answer instead of the number. Metrics:",
        ...METRIC_NAMES.map((m) => `- ${m}: ${METRIC_GUIDE[m]}`),
        'When the question needs data no metric has (revenue, visits by source, a channel not listed), say plainly that you do not have it.',
      ].join('\n'),
    )
    .input(metricQuery)
    .execute(async (input) => {
      try {
        const result = await runMetric(sources, input)
        const entry = bench.addResult(input, result)
        return describeResult(entry.ref, result)
      } catch (error) {
        if (error instanceof MetricUnavailableError) {
          bench.missing.push({ query: input, reason: error.message })
          return `Not available: ${error.message} Tell the owner what is missing; do not estimate.`
        }
        throw error
      }
    })
    .build()

  const chart = tool('make_chart')
    .describe(
      'Draw a chart or a table from a query_metric result, by its columns; the server reads the values. Put its token, such as [[c1]], on its own line where it belongs in your answer. Draw one when a trend, a comparison or several values read better as a picture; skip it for a single number.',
    )
    .input(chartSpec)
    .execute(async (spec) => {
      const entry = bench.result(spec.result)
      if (!entry) {
        return `There is no result "${spec.result}" in this answer. Call query_metric first and use the name it gives.`
      }
      try {
        planChart(spec, entry.result)
      } catch (error) {
        if (error instanceof ChartSpecError) return `Not drawn: ${error.message}`
        throw error
      }
      const drawn = bench.addChart(spec)
      return `Drawn as [[${drawn.ref}]]. Put [[${drawn.ref}]] on its own line in your answer.`
    })
    .build()

  return [query, chart]
}
