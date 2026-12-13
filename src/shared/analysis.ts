/**
 * What a bot's analysis is made of, for the server that reads and draws it and for the panel that
 * shows it: a metric result with its rows, the figures worked out from them, how numbers are
 * written, and how a chart is drawn from a result. The chart is built here once, so the image sent
 * to a chat app and the chart in the panel come from the same option.
 */
import { z } from 'zod'

/** How a value is shown: a count, a Google position, a share of 1, or a text or date. */
export type Unit = 'count' | 'position' | 'ratio' | 'text' | 'date'

export type Column = {
  key: string
  label: string
  role: 'dimension' | 'measure'
  unit: Unit
  /** Whether adding the values over rows means something: visits yes, a position no. */
  additive?: boolean
  /** A position: a smaller value is the better one. */
  lowerIsBetter?: boolean
}

export type Cell = string | number | null
export type Row = Record<string, Cell>

/** A figure worked out from the rows: a total, the latest value, a change. */
export type Stat = {
  key: string
  column: string
  label: string
  value: number
  unit: Unit | 'percent'
  /** A change, shown with its sign. */
  signed: boolean
}

export type MetricResult = {
  metric: string
  title: string
  definition: string
  source: string
  /** The first and last day the rows cover, `YYYY-MM-DD`. */
  from: string
  to: string
  columns: Column[]
  rows: Row[]
  stats: Stat[]
  /** What the reader must know: a source that is not connected, sampled values, a partial week. */
  notes: string[] /** True when the rows are sample data (LOOPGTM_DEMO_DATA), never a real reading. */
  sample?: boolean
}

/** The locale numbers are written in: the project's language. */
export function localeOf(language: string): string {
  return language.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en-US'
}

/**
 * A value as the reader sees it: counts whole with thousands separators, positions with one
 * decimal, shares and changes in percent with one decimal, a change with its sign.
 */
export function formatValue(
  value: number,
  unit: Unit | Stat['unit'],
  language: string,
  signed = false,
): string {
  const locale = localeOf(language)
  const signDisplay = signed ? 'exceptZero' : 'auto'
  if (unit === 'ratio' || unit === 'percent') {
    return new Intl.NumberFormat(locale, {
      style: 'percent',
      maximumFractionDigits: 1,
      signDisplay,
    }).format(value)
  }
  if (unit === 'position') {
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
      signDisplay,
    }).format(value)
  }
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: Number.isInteger(value) ? 0 : 1,
    signDisplay,
  }).format(value)
}

/** A cell as text: numbers formatted, nothing as a dash. */
export function formatCell(value: Cell, column: Column, language: string): string {
  if (value === null) return '–'
  if (typeof value === 'number')
    return formatValue(value, column.unit, language, column.key === 'change')
  return value
}

export const CHART_KINDS = ['line', 'bar', 'stacked_bar', 'table'] as const

/** What a bot asks to draw: which result, how, and which of its columns. It never passes numbers. */
export const chartSpec = z.object({
  result: z
    .string()
    .regex(/^q\d+$/)
    .describe('The result to draw, such as "q1", as query_metric named it.'),
  kind: z
    .enum(CHART_KINDS)
    .describe(
      'line for a trend over time, bar to compare, stacked_bar for parts of a whole over time, table for exact values.',
    ),
  title: z.string().min(1).max(80).describe('A short title in the language of the answer.'),
  x: z
    .string()
    .optional()
    .describe(
      'The column along the bottom (a dimension such as week or day). Default: the first dimension.',
    ),
  y: z
    .array(z.string())
    .min(1)
    .max(4)
    .optional()
    .describe(
      'The measures to draw, all of one unit. For a table, the columns to show. Default: all measures.',
    ),
  split: z
    .string()
    .optional()
    .describe(
      'A second dimension that makes one series per value, such as source or channel. In a table, each value becomes a column, one row per x.',
    ),
  total: z
    .boolean()
    .optional()
    .describe(
      'Add up the measures over the period: one row per x (and split), the other dimensions summed away. Use it for a total per channel, such as x "source" with total true. Only measures that add up, never a rate or a position.',
    ),
})

export type ChartSpec = z.infer<typeof chartSpec>

export type ChartPlan =
  | {
      kind: 'line' | 'bar' | 'stacked_bar'
      title: string
      xLabel: string
      /** Dates are written short on the axis, in the reader's language. */
      xUnit: Unit
      categories: string[]
      unit: Unit
      lowerIsBetter: boolean
      series: { name: string; values: (number | null)[] }[]
    }
  | { kind: 'table'; title: string; columns: Column[]; rows: Row[] }

/** A chart that does not fit its result, with the reason the model reads and can act on. */
export class ChartSpecError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChartSpecError'
  }
}

/** Rows a table shows; a longer result is better read as a chart or a link. */
export const TABLE_ROWS = 50

/**
 * The result added up over the period: one row per x (and split), each measure summed, the other
 * dimensions gone. A rate or a position summed over weeks is a number that means nothing, so it is
 * refused rather than drawn.
 */
function totalled(
  spec: ChartSpec,
  result: MetricResult,
  column: (key: string) => Column,
): MetricResult {
  const x = spec.x ? column(spec.x) : result.columns.find((c) => c.role === 'dimension')
  if (!x || x.role !== 'dimension') {
    throw new ChartSpecError(`A total needs x, a dimension of ${spec.result} to add up along.`)
  }
  const kept = [x, ...(spec.split ? [column(spec.split)] : [])]
  const measures = (spec.y ?? result.columns.filter((c) => c.role === 'measure').map((c) => c.key))
    .map(column)
    .filter((c) => c.role === 'measure')
  const fixed = measures.find((m) => m.additive !== true)
  if (fixed) {
    throw new ChartSpecError(
      `"${fixed.key}" cannot be added up over the period; leave it out of y or draw it without total.`,
    )
  }
  const groups = new Map<string, Row>()
  for (const r of result.rows) {
    const key = JSON.stringify(kept.map((d) => r[d.key] ?? null))
    const row = groups.get(key) ?? {
      ...Object.fromEntries(kept.map((d) => [d.key, r[d.key] ?? null])),
      ...Object.fromEntries(measures.map((m) => [m.key, null])),
    }
    for (const m of measures) {
      const v = r[m.key]
      if (typeof v === 'number')
        row[m.key] = (typeof row[m.key] === 'number' ? Number(row[m.key]) : 0) + v
    }
    groups.set(key, row)
  }
  return { ...result, columns: [...kept, ...measures], rows: [...groups.values()] }
}

/** A table with one row per x and one column per value of the split, for one measure. */
function pivotTable(
  spec: ChartSpec,
  result: MetricResult,
  column: (key: string) => Column,
): ChartPlan {
  const dimensions = result.columns.filter((c) => c.role === 'dimension')
  const x = spec.x ? column(spec.x) : (dimensions.find((d) => d.unit === 'date') ?? dimensions[0])
  const split = column(spec.split!)
  if (!x || x.role !== 'dimension' || split.role !== 'dimension' || split.key === x.key) {
    throw new ChartSpecError(`A split table needs two dimensions of ${spec.result}, x and split.`)
  }
  const measures = (spec.y ?? result.columns.filter((c) => c.role === 'measure').map((c) => c.key))
    .map(column)
    .filter((c) => c.role === 'measure')
  if (measures.length !== 1) throw new ChartSpecError('With split, y takes one measure.')
  const y = measures[0]!
  const names = [...new Set(result.rows.map((r) => String(r[split.key] ?? '')))]
  const byX = new Map<string, Row>()
  for (const r of result.rows) {
    const at = String(r[x.key] ?? '')
    const row = byX.get(at) ?? {
      [x.key]: r[x.key] ?? null,
      ...Object.fromEntries(names.map((n) => [n, null])),
    }
    row[String(r[split.key] ?? '')] = r[y.key] ?? null
    byX.set(at, row)
  }
  return {
    kind: 'table',
    title: spec.title,
    columns: [x, ...names.map((name) => ({ ...y, key: name, label: name }))],
    rows: [...byX.values()].slice(0, TABLE_ROWS),
  }
}

/** The chart a spec asks for, checked against the columns of its result. */
export function planChart(spec: ChartSpec, result: MetricResult): ChartPlan {
  const column = (key: string) => {
    const found = result.columns.find((c) => c.key === key)
    if (!found) {
      throw new ChartSpecError(
        `${spec.result} has no column "${key}". Its columns: ${result.columns.map((c) => c.key).join(', ')}.`,
      )
    }
    return found
  }
  if (result.rows.length === 0) throw new ChartSpecError(`${spec.result} has no rows to draw.`)
  if (spec.total) return planChart({ ...spec, total: false }, totalled(spec, result, column))
  const measures = result.columns.filter((c) => c.role === 'measure')
  const dimensions = result.columns.filter((c) => c.role === 'dimension')

  if (spec.kind === 'table' && spec.split) return pivotTable(spec, result, column)
  if (spec.kind === 'table') {
    const keys = spec.y ?? result.columns.map((c) => c.key)
    // The dimensions come first, x leading when given: a row of numbers with no week or name means
    // nothing, and dropping one dimension leaves rows that look like duplicates.
    const leading = [...(spec.x ? [spec.x] : []), ...dimensions.map((d) => d.key)]
    const columns = [...new Set([...leading, ...keys])].map(column)
    return { kind: 'table', title: spec.title, columns, rows: result.rows.slice(0, TABLE_ROWS) }
  }

  const x = spec.x ? column(spec.x) : (dimensions.find((d) => d.unit === 'date') ?? dimensions[0])
  if (!x || x.role !== 'dimension') {
    throw new ChartSpecError(
      `x must be a dimension of ${spec.result}: ${dimensions.map((d) => d.key).join(', ')}.`,
    )
  }
  const ys = (spec.y ?? measures.map((m) => m.key)).map(column)
  const notMeasure = ys.find((y) => y.role !== 'measure')
  if (notMeasure)
    throw new ChartSpecError(`"${notMeasure.key}" is not a measure; y takes measures.`)
  const units = new Set(ys.map((y) => y.unit))
  if (units.size > 1) {
    throw new ChartSpecError(
      `${ys.map((y) => y.key).join(' and ')} have different units; draw each in its own chart.`,
    )
  }
  const unit = ys[0]!.unit
  const lowerIsBetter = ys.every((y) => y.lowerIsBetter === true)
  const categories = [...new Set(result.rows.map((r) => String(r[x.key] ?? '')))]
  const at = (row: Row | undefined, key: string) => {
    const v = row?.[key]
    return typeof v === 'number' ? v : null
  }

  if (spec.split) {
    const split = column(spec.split)
    if (split.role !== 'dimension' || split.key === x.key) {
      throw new ChartSpecError(`split must be another dimension of ${spec.result}.`)
    }
    if (ys.length !== 1) throw new ChartSpecError('With split, y takes one measure.')
    const y = ys[0]!
    const names = [...new Set(result.rows.map((r) => String(r[split.key] ?? '')))]
    return {
      kind: spec.kind,
      title: spec.title,
      xLabel: x.label,
      xUnit: x.unit,
      categories,
      unit,
      lowerIsBetter,
      series: names.map((name) => ({
        name,
        values: categories.map((c) =>
          at(
            result.rows.find((r) => String(r[x.key]) === c && String(r[split.key]) === name),
            y.key,
          ),
        ),
      })),
    }
  }
  if (result.rows.length !== categories.length) {
    const other = dimensions.find((d) => d.key !== x.key)
    throw new ChartSpecError(
      `${spec.result} has several rows per ${x.key}${other ? `; set split to "${other.key}"` : ''}.`,
    )
  }
  return {
    kind: spec.kind,
    title: spec.title,
    xLabel: x.label,
    xUnit: x.unit,
    categories,
    unit,
    lowerIsBetter,
    series: ys.map((y) => ({
      name: y.label,
      values: result.rows.map((r) => at(r, y.key)),
    })),
  }
}

/** The colors of the series, in order, readable on a light and a dark background. */
export const SERIES_COLORS = ['#4f46e5', '#0d9488', '#d97706', '#db2777', '#2563eb', '#65a30d']

export type ChartTheme = 'light' | 'dark'

const THEME: Record<ChartTheme, { text: string; muted: string; grid: string; background: string }> =
  {
    light: { text: '#18181b', muted: '#52525b', grid: '#e4e4e7', background: '#ffffff' },
    dark: { text: '#fafafa', muted: '#a1a1aa', grid: '#3f3f46', background: '#18181b' },
  }

/** The ECharts option of a chart plan. A table has none: it is drawn as a table. */
export function chartOption(
  plan: Extract<ChartPlan, { kind: 'line' | 'bar' | 'stacked_bar' }>,
  language: string,
  theme: ChartTheme = 'light',
  opts: { animation?: boolean; fontFamily?: string } = {},
): Record<string, unknown> {
  const colors = THEME[theme]
  const fontFamily = opts.fontFamily ?? 'Inter, "DejaVu Sans", Arial, sans-serif'
  const format = (v: number) => formatValue(v, plan.unit, language)
  const many = plan.series.length > 1
  const day = new Intl.DateTimeFormat(localeOf(language), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
  const category = (v: string) =>
    plan.xUnit === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v)
      ? day.format(new Date(`${v}T00:00:00Z`))
      : v.length > 18
        ? `${v.slice(0, 17)}…`
        : v
  return {
    animation: opts.animation ?? false,
    backgroundColor: colors.background,
    color: SERIES_COLORS,
    textStyle: { fontFamily, color: colors.text },
    title: {
      text: plan.title,
      left: 16,
      top: 12,
      textStyle: { fontSize: 16, fontWeight: 600, color: colors.text, fontFamily },
    },
    legend: many
      ? { top: 40, left: 16, textStyle: { color: colors.muted, fontFamily }, itemWidth: 14 }
      : undefined,
    grid: { left: 16, right: 24, top: many ? 76 : 52, bottom: 16, containLabel: true },
    tooltip: {
      trigger: 'axis',
      valueFormatter: (v: unknown) => (typeof v === 'number' ? format(v) : '–'),
    },
    xAxis: {
      type: 'category',
      data: plan.categories,
      axisLabel: { color: colors.muted, fontFamily, hideOverlap: true, formatter: category },
      axisLine: { lineStyle: { color: colors.grid } },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      inverse: plan.lowerIsBetter,
      scale: plan.unit === 'position',
      // A count has no fractions: without this, a week of 0 and a week of 1 draw ticks at 0.2.
      minInterval: plan.unit === 'count' ? 1 : undefined,
      axisLabel: { color: colors.muted, fontFamily, formatter: format },
      splitLine: { lineStyle: { color: colors.grid } },
    },
    series: plan.series.map((s) => ({
      name: s.name,
      type: plan.kind === 'line' ? 'line' : 'bar',
      stack: plan.kind === 'stacked_bar' ? 'total' : undefined,
      data: s.values,
      connectNulls: false,
      symbolSize: 6,
      lineStyle: plan.kind === 'line' ? { width: 2.5 } : undefined,
      barMaxWidth: 36,
      label:
        plan.kind !== 'line' && plan.categories.length <= 12 && !many
          ? {
              show: true,
              position: 'top',
              color: colors.muted,
              formatter: (p: { value: unknown }) =>
                typeof p.value === 'number' ? format(p.value) : '',
            }
          : undefined,
    })),
  }
}

/** One sentence that describes a chart for people who cannot see it. */
export function chartAlt(plan: ChartPlan, language: string): string {
  if (plan.kind === 'table') return `${plan.title}: ${plan.rows.length} rows`
  const parts = plan.series.map((s) => {
    const values = s.values.filter((v): v is number => v !== null)
    const last = values[values.length - 1]
    return `${s.name}${last === undefined ? '' : ` ${formatValue(last, plan.unit, language)} at ${plan.categories[plan.categories.length - 1]}`}`
  })
  return `${plan.title}. ${plan.categories[0]} to ${plan.categories[plan.categories.length - 1]}. ${parts.join('; ')}.`
}

/** The data tools that make a bot an analyst: it then reads numbers through the metric catalog. */
export const ANALYST_DATA_TOOLS = ['analytics', 'rankings', 'geo_visibility'] as const

/** Whether a bot reads the project's numbers, and so cites them and can write the weekly report. */
export function isAnalyst(bot: { tools: readonly string[] }): boolean {
  return bot.tools.some((t) => (ANALYST_DATA_TOOLS as readonly string[]).includes(t))
}
