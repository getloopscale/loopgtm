/**
 * The ECharts options of the overview's charts, as pure functions of the numbers, so a test can
 * read what a chart is given without drawing it. Marks follow one spec: 2px lines, a 10% area
 * wash, bars at most 24px with a rounded data end, solid hairline grids, and a tooltip on each.
 */

export type ChartMode = 'light' | 'dark'

/** The channels in the order their colours and stacks follow, every chart alike. */
export const CHANNEL_ORDER = ['blog', 'x', 'linkedin'] as const

/**
 * The series colours, in a fixed order, checked with the dataviz palette validator (lightness
 * band, chroma floor, colour blind separation of neighbours, 3:1 against the card surface): on
 * the light card `#fbfaf7` and on the dark card `#181c1d`. Status colours are not used here.
 */
export const SERIES: Record<ChartMode, readonly [string, string, string]> = {
  light: ['#556B00', '#2C5E99', '#C2602B'],
  dark: ['#86A62A', '#5F95D9', '#D9804F'],
}

/** Channels past the three, folded into the theme's quiet gray so no ninth hue is ever made up. */
const OTHER = 'var(--muted-foreground)'

/** The text, grid and surface of the theme. The charts are SVG, so they follow it as CSS does. */
const INK = {
  text: 'var(--foreground)',
  muted: 'var(--muted-foreground)',
  grid: 'var(--border)',
  surface: 'var(--card)',
}

export function channelColor(channel: string, mode: ChartMode): string {
  const slot = CHANNEL_ORDER.findIndex((c) => c === channel)
  return slot >= 0 ? SERIES[mode][slot]! : OTHER
}

/**
 * A run of 7 or more empty days before the first number is a site that did not exist yet or was
 * not measured: the chart starts the day before the first number instead of drawing a flat week.
 */
export const TRIM_AFTER_ZEROS = 7

/** The index the chart starts at: 0, or the day before the first number after a long empty run. */
export function firstShownIndex(values: readonly (number | null)[]): number {
  const first = values.findIndex((v) => v !== null && v !== 0)
  return first >= TRIM_AFTER_ZEROS ? first - 1 : 0
}

export type ChartText = {
  mode: ChartMode
  fontFamily?: string
  /** A day `YYYY-MM-DD` as the axis and tooltip show it. */
  day: (day: string) => string
  number: (n: number) => string
}

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

type AxisPoint = { dataIndex: number }

function base(c: ChartText) {
  return {
    animation: false,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: c.fontFamily, color: INK.text },
    tooltip: {
      trigger: 'axis',
      confine: true,
      backgroundColor: INK.surface,
      borderColor: INK.grid,
      textStyle: { color: INK.text, fontFamily: c.fontFamily, fontSize: 12 },
      axisPointer: { type: 'line', lineStyle: { color: INK.grid } },
    },
  }
}

function dayAxis(days: string[], c: ChartText) {
  return {
    type: 'category',
    data: days,
    boundaryGap: true,
    axisLabel: { color: INK.muted, hideOverlap: true, formatter: c.day, fontSize: 11 },
    axisLine: { lineStyle: { color: INK.grid } },
    axisTick: { show: false },
  }
}

function valueAxis(c: ChartText, extra: Record<string, unknown> = {}) {
  return {
    type: 'value',
    minInterval: 1,
    axisLabel: { color: INK.muted, fontSize: 11, formatter: c.number },
    splitLine: { lineStyle: { color: INK.grid, type: 'solid', width: 1 } },
    ...extra,
  }
}

/** A tile's trend: one line, no axes, the day and value on hover. */
export function sparkOption(values: (number | null)[], days: string[], name: string, c: ChartText) {
  const color = SERIES[c.mode][0]
  return {
    ...base(c),
    grid: { left: 2, right: 2, top: 4, bottom: 2 },
    tooltip: {
      ...base(c).tooltip,
      axisPointer: { type: 'none' },
      formatter: (points: AxisPoint[]) => {
        const i = points[0]?.dataIndex ?? 0
        const v = values[i]
        return `${escape(c.day(days[i]!))}<br/>${escape(name)}: <b>${v === null || v === undefined ? '–' : c.number(v)}</b>`
      },
    },
    xAxis: { type: 'category', show: false, data: days, boundaryGap: false },
    yAxis: { type: 'value', show: false, min: 0 },
    series: [
      {
        type: 'line',
        name,
        data: values,
        showSymbol: false,
        lineStyle: { width: 2, color },
        itemStyle: { color },
        areaStyle: { color, opacity: 0.1 },
      },
    ],
  }
}

/**
 * Visits per day with a dot on each day something went out; the tooltip lists what went out.
 * `published` holds, per day, the line the tooltip shows, such as "2 Blog, 1 X".
 */
export function visitsOption(input: {
  days: string[]
  visits: number[]
  published: Map<string, string>
  labels: { visits: string; published: string }
  text: ChartText
}) {
  const { labels, text: c } = input
  const start = firstShownIndex(input.visits)
  const days = input.days.slice(start)
  const visits = input.visits.slice(start)
  const [line, marker] = [SERIES[c.mode][0], SERIES[c.mode][1]]
  return {
    ...base(c),
    grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
    tooltip: {
      ...base(c).tooltip,
      formatter: (points: AxisPoint[]) => {
        const i = points[0]?.dataIndex ?? 0
        const day = days[i]!
        const went = input.published.get(day)
        return [
          escape(c.day(day)),
          `${escape(labels.visits)}: <b>${c.number(visits[i] ?? 0)}</b>`,
          went ? `${escape(labels.published)}: ${escape(went)}` : null,
        ]
          .filter(Boolean)
          .join('<br/>')
      },
    },
    xAxis: dayAxis(days, c),
    yAxis: valueAxis(c),
    series: [
      {
        type: 'line',
        name: labels.visits,
        data: visits,
        showSymbol: false,
        lineStyle: { width: 2, color: line, join: 'round', cap: 'round' },
        itemStyle: { color: line },
        areaStyle: { color: line, opacity: 0.1 },
      },
      {
        type: 'scatter',
        name: labels.published,
        data: days.map((day, i) => (input.published.has(day) ? visits[i]! : null)),
        symbolSize: 10,
        itemStyle: { color: marker, borderColor: INK.surface, borderWidth: 2 },
        z: 3,
      },
    ],
  }
}

/** Google impressions per day as bars; a day not reported yet draws nothing and says so. */
export function impressionsOption(input: {
  days: string[]
  impressions: (number | null)[]
  clicks: (number | null)[]
  start: number
  labels: { impressions: string; clicks: string; notReported: string }
  text: ChartText
}) {
  const { labels, text: c, start } = input
  const days = input.days.slice(start)
  const impressions = input.impressions.slice(start)
  const clicks = input.clicks.slice(start)
  const color = SERIES[c.mode][1]
  return {
    ...base(c),
    grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
    tooltip: {
      ...base(c).tooltip,
      axisPointer: { type: 'shadow', shadowStyle: { opacity: 0.06 } },
      formatter: (points: AxisPoint[]) => {
        const i = points[0]?.dataIndex ?? 0
        const value = impressions[i]
        if (value === null || value === undefined) {
          return `${escape(c.day(days[i]!))}<br/>${escape(labels.notReported)}`
        }
        return [
          escape(c.day(days[i]!)),
          `${escape(labels.impressions)}: <b>${c.number(value)}</b>`,
          `${escape(labels.clicks)}: <b>${c.number(clicks[i] ?? 0)}</b>`,
        ].join('<br/>')
      },
    },
    xAxis: dayAxis(days, c),
    yAxis: valueAxis(c),
    series: [
      {
        type: 'bar',
        name: labels.impressions,
        data: impressions,
        barMaxWidth: 24,
        itemStyle: { color, borderRadius: [4, 4, 0, 0] },
      },
    ],
  }
}

/** The average position per day on its own chart, the axis upside down: higher is better. */
export function positionOption(input: {
  days: string[]
  position: (number | null)[]
  start: number
  label: string
  text: ChartText
}) {
  const { text: c, start } = input
  const days = input.days.slice(start)
  const position = input.position.slice(start)
  const color = SERIES[c.mode][2]
  return {
    ...base(c),
    grid: { left: 8, right: 16, top: 12, bottom: 8, containLabel: true },
    tooltip: {
      ...base(c).tooltip,
      formatter: (points: AxisPoint[]) => {
        const i = points[0]?.dataIndex ?? 0
        const v = position[i]
        return `${escape(c.day(days[i]!))}<br/>${escape(input.label)}: <b>${v === null || v === undefined ? '–' : c.number(v)}</b>`
      },
    },
    xAxis: dayAxis(days, c),
    yAxis: valueAxis(c, { inverse: true, min: 1, minInterval: undefined, splitNumber: 3 }),
    series: [
      {
        type: 'line',
        name: input.label,
        data: position,
        connectNulls: false,
        showSymbol: true,
        symbolSize: 8,
        lineStyle: { width: 2, color },
        itemStyle: { color, borderColor: INK.surface, borderWidth: 2 },
      },
    ],
  }
}

/** Findings by kind as horizontal bars, each named on its left and counted at its tip. */
export function findingsOption(input: {
  rows: { label: string; count: number }[]
  text: ChartText
}) {
  const { text: c } = input
  const color = SERIES[c.mode][0]
  return {
    ...base(c),
    grid: { left: 8, right: 36, top: 4, bottom: 4, containLabel: true },
    tooltip: { ...base(c).tooltip, trigger: 'item' },
    xAxis: { type: 'value', show: false },
    yAxis: {
      type: 'category',
      inverse: true,
      data: input.rows.map((r) => r.label),
      axisLabel: { color: INK.text, fontSize: 12 },
      axisLine: { show: false },
      axisTick: { show: false },
    },
    series: [
      {
        type: 'bar',
        data: input.rows.map((r) => r.count),
        barMaxWidth: 16,
        itemStyle: { color, borderRadius: [0, 4, 4, 0] },
        label: { show: true, position: 'right', color: INK.text, formatter: '{c}' },
      },
    ],
  }
}

/** Publications per week, one stacked bar per week, a channel per segment, with a legend. */
export function publicationsOption(input: {
  weeks: { week: string; counts: Record<string, number> }[]
  channels: { key: string; name: string }[]
  text: ChartText
}) {
  const { text: c } = input
  return {
    ...base(c),
    tooltip: {
      ...base(c).tooltip,
      axisPointer: { type: 'shadow', shadowStyle: { opacity: 0.06 } },
    },
    legend: {
      top: 0,
      left: 0,
      itemWidth: 10,
      itemHeight: 10,
      icon: 'roundRect',
      textStyle: { color: INK.text, fontSize: 12 },
    },
    grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
    xAxis: dayAxis(
      input.weeks.map((w) => w.week),
      c,
    ),
    yAxis: valueAxis(c),
    series: input.channels.map((channel) => ({
      type: 'bar',
      name: channel.name,
      stack: 'published',
      // A zero draws nothing: its surface border would otherwise cut a notch in the axis.
      data: input.weeks.map((w) => {
        const value = w.counts[channel.key] ?? 0
        return value > 0 ? value : { value, itemStyle: { borderWidth: 0 } }
      }),
      barMaxWidth: 24,
      // 1px of surface colour on each segment: a 2px gap between neighbours, not a stroke.
      itemStyle: {
        color: channelColor(channel.key, c.mode),
        borderColor: INK.surface,
        borderWidth: 1,
      },
      // The same colours on hover: ECharts lightens them there, and a CSS variable would vanish.
      emphasis: {
        itemStyle: { color: channelColor(channel.key, c.mode), borderColor: INK.surface },
      },
    })),
  }
}
