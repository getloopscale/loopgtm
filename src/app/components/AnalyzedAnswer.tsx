import { Alert, Button } from '@getloopscale/ui'
import { MetaLine } from 'loopzero-ui/meta-line'
import { ArrowDown, ArrowUp, Download, X } from 'lucide-react'
import { useTheme } from 'loopzero-ui'
import { Markdown, preloadMarkdown } from 'loopzero-ui/markdown'
import { useEffect, useRef, useState, type MouseEvent } from 'react'

import {
  chartOption,
  formatCell,
  formatValue,
  localeOf,
  planChart,
  type ChartPlan,
  type Column,
  type MetricResult,
} from '../../shared/analysis'
import type { AnswerView, CitationView } from '../../shared/panel'
import { resultCsv, sortRows } from '../lib/analysis'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'
import { loadEcharts } from '../lib/echarts'

// `Markdown` loads its parser on first use and shows the source until then, which for an answer is
// the raw `[49](#cite-0)` of each citation. Starting with the page, the parser is there first.
void preloadMarkdown()

type Result = AnswerView['results'][number]

/**
 * What drawing an answer needs: its parts, what they cite and the results behind them. An analyst
 * answer is one; a meeting turn, cited against the meeting's pack, is another.
 */
export type CitedText = Pick<
  AnswerView,
  'parts' | 'citations' | 'results' | 'charts' | 'unverified' | 'language'
>

/** A chart a bot drew, interactive: hover for each value, the legend turns a series off. */
function ChartView({
  plan,
  language,
  alt,
}: {
  plan: Extract<ChartPlan, { kind: 'line' | 'bar' | 'stacked_bar' }>
  language: string
  alt: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const { mode } = useTheme()
  const { t } = useCopy()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const el = box.current
    if (!el) return
    let disposed = false
    let dispose = () => {}
    loadEcharts()
      .then((echarts) => {
        if (disposed) return
        const chart = echarts.init(el, null, { renderer: 'svg' })
        const option = chartOption(plan, language, mode === 'dark' ? 'dark' : 'light', {
          animation: true,
          // The page's own font, so the chart reads as part of the answer.
          fontFamily: getComputedStyle(el).fontFamily,
        })
        chart.setOption({
          ...option,
          backgroundColor: 'transparent',
          // Flush with the text around it: the PNG for chat apps keeps its own margins.
          title: { ...Object(option.title), left: 0, top: 0 },
          legend: option.legend ? { ...Object(option.legend), left: 0, top: 28 } : undefined,
          grid: { ...Object(option.grid), left: 0, right: 8, top: option.legend ? 64 : 40 },
        })
        const resize = new ResizeObserver(() => chart.resize())
        resize.observe(el)
        dispose = () => {
          resize.disconnect()
          chart.dispose()
        }
      })
      .catch((e: unknown) => {
        // The chart code did not load, even after one retry: say so in words, offer another try.
        console.error('chart code failed to load', e)
        if (!disposed) setFailed(true)
      })
    return () => {
      disposed = true
      dispose()
    }
  }, [plan, language, mode, attempt])
  if (failed)
    return (
      <Alert
        intent="destructive"
        title={t.answer.chartLoadError}
        action={
          <Button
            variant="secondary"
            onClick={() => {
              setFailed(false)
              setAttempt((n) => n + 1)
            }}
          >
            {t.answer.tryAgain}
          </Button>
        }
      />
    )
  return <div ref={box} role="img" aria-label={alt} className="h-72 w-full min-w-0" />
}

/** A result's rows as a table: click a header to sort, numbers in the project's language. */
function ResultTable({
  title,
  columns,
  rows,
  language,
  marked,
}: {
  title?: string
  columns: Column[]
  rows: MetricResult['rows']
  language: string
  /** The cell a citation points at: a row index in `rows`, and a column key. */
  marked?: { row: number; column: string }
}) {
  const [sort, setSort] = useState<{ key: string; direction: 'asc' | 'desc' }>()
  const indexed = rows.map((row, index) => ({ row, index }))
  const column = columns.find((c) => c.key === sort?.key)
  const shown =
    sort && column
      ? sortRows(
          indexed.map(({ row, index }) => ({ ...row, __index: index })),
          column,
          sort.direction,
        ).map((row) => ({ row, index: Number(row.__index) }))
      : indexed
  return (
    <div className="max-w-full overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        {title ? <caption className="px-3 py-2 text-left font-medium">{title}</caption> : null}
        <thead className="bg-muted/60 text-muted-foreground">
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={
                    active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'
                  }
                  className={`px-3 py-1.5 font-medium ${c.role === 'measure' ? 'text-right' : 'text-left'}`}
                >
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 hover:text-foreground"
                    onClick={() =>
                      setSort({
                        key: c.key,
                        direction: active && sort.direction === 'desc' ? 'asc' : 'desc',
                      })
                    }
                  >
                    {c.label}
                    {active ? (
                      sort.direction === 'asc' ? (
                        <ArrowUp aria-hidden className="size-3" />
                      ) : (
                        <ArrowDown aria-hidden className="size-3" />
                      )
                    ) : null}
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map(({ row, index }) => (
            <tr key={index} className="border-t border-border">
              {columns.map((c) => {
                const hit = marked?.row === index && marked.column === c.key
                return (
                  <td
                    key={c.key}
                    className={`px-3 py-1.5 whitespace-nowrap ${c.role === 'measure' ? 'text-right tabular-nums' : ''} ${hit ? 'bg-primary/15 font-semibold' : ''}`}
                  >
                    {formatCell(row[c.key] ?? null, c, language)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Saves a result as CSV, named after its metric and period. */
function downloadCsv(result: MetricResult) {
  const blob = new Blob([resultCsv(result)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${result.metric}-${result.from}-${result.to}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

function when(iso: string, language: string) {
  return new Intl.DateTimeFormat(localeOf(language), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso))
}

function day(date: string, language: string) {
  return new Intl.DateTimeFormat(localeOf(language), {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`))
}

/** Where one number came from: the result, its source, period, query and reading time. */
function CitationDetail({
  citation,
  entry,
  language,
  onClose,
}: {
  citation: CitationView
  entry: Result
  language: string
  onClose: () => void
}) {
  const { t } = useCopy()
  const c = t.answer
  const { result } = entry
  const row = /^\d+$/.test(citation.at) ? Number(citation.at) - 1 : undefined
  const stat = result.stats.find((s) => s.key === citation.at && s.column === citation.column)
  const query = Object.entries(entry.query)
    .filter(([, v]) => v !== undefined && v !== false)
    .map(([k, v]) => `${k}: ${String(v)}`)
  return (
    <section
      aria-label={`${c.cited}: ${citation.text}`}
      className="flex flex-col gap-3 rounded-xl border border-border bg-muted/30 p-3 text-sm"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {c.cited}: <span className="tabular-nums">{citation.text}</span>
            {stat ? (
              <span className="ml-3 font-normal text-muted-foreground">{stat.label}</span>
            ) : null}
          </p>
          <p className="text-muted-foreground">
            {result.title}: {result.definition}
          </p>
        </div>
        <Button
          size="icon"
          variant="ghost"
          aria-label={c.close}
          onClick={onClose}
          className="shrink-0"
        >
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-muted-foreground">{c.source}</dt>
        <dd className="min-w-0 break-words">{result.source}</dd>
        <dt className="text-muted-foreground">{c.period}</dt>
        <dd>
          {day(result.from, language)} – {day(result.to, language)}
        </dd>
        <dt className="text-muted-foreground">{c.readAt}</dt>
        <dd>{when(entry.readAt, language)}</dd>
        <dt className="text-muted-foreground">{c.query}</dt>
        <dd className="min-w-0 font-mono text-xs break-words">
          <MetaLine items={query} />
        </dd>
      </dl>
      {result.notes.length > 0 ? (
        <ul className="list-disc pl-5 text-muted-foreground">
          {result.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      <ResultTable
        columns={result.columns}
        rows={result.rows}
        language={language}
        marked={row === undefined ? undefined : { row, column: citation.column }}
      />
      {stat ? (
        <p className="text-muted-foreground">
          {c.figures}:{' '}
          <MetaLine
            items={result.stats
              .filter((s) => s.column === citation.column)
              .map((s) => `${s.label} ${formatValue(s.value, s.unit, language, s.signed)}`)}
          />
        </p>
      ) : null}
      <div>
        <Button size="sm" variant="secondary" onClick={() => downloadCsv(result)}>
          <Download aria-hidden className="size-4" />
          <MetaLine items={[c.csv, c.rows(result.rows.length)]} />
        </Button>
      </div>
    </section>
  )
}

/** One placed chart or table of an answer, drawn from its stored result. */
function PlacedChart({ answer, chartRef }: { answer: CitedText; chartRef: string }) {
  const { t } = useCopy()
  const chart = answer.charts.find((c) => c.ref === chartRef)
  const entry = answer.results.find((r) => r.ref === chart?.spec.result)
  if (!chart || !entry) return null
  let plan: ChartPlan
  try {
    plan = planChart(chart.spec, entry.result)
  } catch {
    // A stored spec was checked when it was drawn; one that no longer fits says so, in place.
    return <Alert intent="destructive" title={t.answer.chartError} />
  }
  if (plan.kind === 'table') {
    return (
      <div className="flex flex-col gap-2">
        <ResultTable
          title={plan.title}
          columns={plan.columns}
          rows={plan.rows}
          language={answer.language}
        />
        <div>
          <Button size="sm" variant="ghost" onClick={() => downloadCsv(entry.result)}>
            <Download aria-hidden className="size-4" />
            {t.answer.csv}
          </Button>
        </div>
      </div>
    )
  }
  return <ChartView plan={plan} language={answer.language} alt={plan.title} />
}

/**
 * An analyst answer as stored: its text with each number a link to where it came from, its charts
 * in place, and the warning for any number that was sent unverified.
 */
export function AnalyzedAnswerView({ answer }: { answer: CitedText }) {
  const { t } = useCopy()
  const [open, setOpen] = useState<number>()
  const citation = open === undefined ? undefined : answer.citations[open]
  const entry = answer.results.find((r) => r.ref === citation?.result)

  function onClick(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return
    const link = event.target.closest('a[href^="#cite-"]')
    if (!link) return
    event.preventDefault()
    const index = Number(link.getAttribute('href')?.slice('#cite-'.length))
    setOpen((current) => (current === index ? undefined : index))
  }

  const sample = answer.results.some((r) => r.result.sample === true)

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {sample ? (
        // Stated by the panel, not left to the bot's wording: a demo must never pass for a reading.
        <p
          title={t.answer.sampleHint}
          className="w-fit rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300"
        >
          {t.answer.sample}
        </p>
      ) : null}
      {answer.parts.map((part, i) =>
        part.kind === 'text' ? (
          // A click on a cited number opens where it came from; the rest of the text is plain.
          <div key={i} onClick={onClick} className="cited min-w-0">
            <Markdown source={part.markdown} />
          </div>
        ) : (
          <PlacedChart key={part.ref} answer={answer} chartRef={part.ref} />
        ),
      )}
      {citation && entry ? (
        <CitationDetail
          citation={citation}
          entry={entry}
          language={answer.language}
          onClose={() => setOpen(undefined)}
        />
      ) : null}
      {answer.unverified.length > 0 ? (
        <Alert intent="warning" title={t.answer.unverified(answer.unverified.join(', '))} />
      ) : null}
    </div>
  )
}

/** An analyst answer read from the panel API; its plain text shows until the results arrive. */
export function AnalyzedAnswer({
  base,
  messageId,
  fallback,
}: {
  base: string
  messageId: string
  fallback: string
}) {
  const stored = useResource<{ answer: AnswerView }>(`${base}/answers/${messageId}`, {
    // A stored answer never changes; the slow timer only retries a failed first read.
    everyMs: 600_000,
  })
  if (!stored.data) return <Markdown source={fallback} />
  return <AnalyzedAnswerView answer={stored.data.answer} />
}
