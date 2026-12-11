import { z } from 'zod'

/** What a panel figure shows: the files of a project, what a terminal printed, or lines of code. */
export const PANEL_KINDS = ['tree', 'terminal', 'code'] as const
/** What a diagram figure shows: a flow of steps, a before and after, or numbers as bars. */
export const DIAGRAM_KINDS = ['flow', 'rows', 'bars'] as const
export const FIGURE_KINDS = [...PANEL_KINDS, ...DIAGRAM_KINDS] as const

/** What every figure carries: the source it comes from, its caption and its alt text. */
const figureBase = {
  /** The source the figure comes from, like S2. */
  ref: z.string().regex(/^[PS]\d+$/),
  caption: z.string().min(3).max(200),
  alt: z.string().min(5).max(300),
}

const atMostOneHighlight = (items: readonly { highlight?: boolean | undefined }[]) =>
  items.filter((i) => i.highlight).length <= 1

/**
 * A panel of a technical article. Its text is copied from one numbered source, so the image shows
 * what the reader will see rather than what the writer imagined.
 */
const panelFigureSchema = z.object({
  kind: z.enum(PANEL_KINDS),
  ...figureBase,
  text: z.string().min(1).max(2_000),
})

/** Steps in a row, each tied to the next by an arrow; at most one is highlighted. */
const flowFigureSchema = z.object({
  kind: z.literal('flow'),
  ...figureBase,
  title: z.string().min(1).max(80).optional(),
  steps: z
    .array(
      z.object({
        label: z.string().min(1).max(24),
        note: z.string().min(1).max(40).optional(),
        highlight: z.boolean().optional(),
      }),
    )
    .min(2)
    .max(6)
    .refine(atMostOneHighlight, { message: 'At most one step may be highlighted' }),
})

/** Two or three rows of steps on one time line, such as before and after; size is a step's share. */
const rowsFigureSchema = z.object({
  kind: z.literal('rows'),
  ...figureBase,
  title: z.string().min(1).max(80).optional(),
  rows: z
    .array(
      z.object({
        label: z.string().min(1).max(40),
        steps: z
          .array(
            z.object({
              label: z.string().min(1).max(24),
              size: z.number().int().min(1).max(6).optional(),
              highlight: z.boolean().optional(),
              /** A dashed, empty step: something the row does not have to do. */
              empty: z.boolean().optional(),
            }),
          )
          .min(1)
          .max(7),
      }),
    )
    .min(2)
    .max(3),
})

/** Horizontal bars, each with its value written as the source writes it in display. */
const barsFigureSchema = z.object({
  kind: z.literal('bars'),
  ...figureBase,
  title: z.string().min(1).max(80),
  bars: z
    .array(
      z.object({
        label: z.string().min(1).max(30),
        value: z.number().min(0),
        display: z.string().min(1).max(20),
        highlight: z.boolean().optional(),
      }),
    )
    .min(2)
    .max(8),
  note: z.string().min(1).max(120).optional(),
})

/** A figure of an article, told apart by its kind. */
export const figureSchema = z.discriminatedUnion('kind', [
  panelFigureSchema,
  flowFigureSchema,
  rowsFigureSchema,
  barsFigureSchema,
])

export type Figure = z.infer<typeof figureSchema>
export type PanelFigure = z.infer<typeof panelFigureSchema>
export type FlowFigure = z.infer<typeof flowFigureSchema>
export type RowsFigure = z.infer<typeof rowsFigureSchema>
export type BarsFigure = z.infer<typeof barsFigureSchema>

/** The line the writer puts where figure n goes: `[[figure:1]]`, alone on its line. */
const MARK = /^\s*\[\[figure:(\d+)\]\]\s*$/
const MARKS = /^\s*\[\[figure:(\d+)\]\]\s*$/gm
const LOCAL_IMAGE = /!\[[^\]]*\]\((\/[^)\s]+)\)/g

/** Page text is read with its whitespace squashed, so text is compared the same way. */
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/** A number as written, with its thousands separators dropped: `1,200` and `1.200` become `1200`. */
const withoutThousands = (s: string) => s.replace(/(\d)[,.\s\u00a0](?=\d{3}(?!\d))/g, '$1')

const NUMBER = /\d+(?:[.,]\d+)*/g

/** Whether the text writes the number as a whole number, not as part of a longer one. */
function writesNumber(text: string, number: string) {
  return [number, withoutThousands(number)].some((n) =>
    new RegExp(`(?<![\\d.,])${n.replace(/[.]/g, '\\.')}(?![\\d]|[.,]\\d)`).test(text),
  )
}

/** The labels and notes of a flow or rows figure, where a number would have to come from the source. */
function wordsOf(figure: FlowFigure | RowsFigure): string[] {
  if (figure.kind === 'flow') return figure.steps.flatMap((s) => [s.label, s.note ?? ''])
  return figure.rows.flatMap((r) => [r.label, ...r.steps.map((s) => s.label)])
}

/** The problems of one figure against the text of the source it cites. */
function figureProblems(figure: Figure, n: number, body: string): string[] {
  const source = squash(body)
  switch (figure.kind) {
    case 'tree':
    case 'terminal':
    case 'code':
      return source.includes(squash(figure.text))
        ? []
        : [
            `Figure ${n} is not copied from ${figure.ref}: its text must appear in that source word for word`,
          ]
    case 'bars':
      return figure.bars
        .map((bar) => squash(bar.display))
        .filter(
          (display) => !source.includes(display) && !source.includes(withoutThousands(display)),
        )
        .map(
          (display) =>
            `Figure ${n} shows "${display}", which ${figure.ref} does not contain: every value of a bar chart must appear in its source as written`,
        )
    case 'flow':
    case 'rows': {
      const numbers = new Set(wordsOf(figure).flatMap((w) => w.match(NUMBER) ?? []))
      return [...numbers]
        .filter((number) => !writesNumber(source, number))
        .map(
          (number) =>
            `Figure ${n} writes the number ${number}, which ${figure.ref} does not contain: every number in a flow or rows figure must come from its source`,
        )
    }
  }
}

/** Where the site serves figure n of an article: beside its cover, numbered from 1. */
export function figurePath(slug: string, n: number) {
  return `/blog/${slug}-${n}.webp`
}

/**
 * The problems of the figures, one sentence each for the model to fix, or nothing when they pass:
 * each figure cites a source; a panel's text is in that source word for word, every value of a bar
 * chart is written there, and every number of a flow or rows figure appears there; and the markdown
 * places each figure once with no mark left over.
 */
export function checkFigures(
  markdown: string,
  figures: readonly Figure[],
  sourceBodies: ReadonlyMap<string, string>,
): string[] {
  const problems: string[] = []
  figures.forEach((figure, i) => {
    const n = i + 1
    const body = sourceBodies.get(figure.ref)
    if (body === undefined) {
      problems.push(`Figure ${n} cites ${figure.ref}, which is not one of the sources`)
    } else {
      problems.push(...figureProblems(figure, n, body))
    }
  })
  const placed = [...markdown.matchAll(MARKS)].map((m) => Number(m[1]))
  figures.forEach((_, i) => {
    if (!placed.includes(i + 1)) {
      problems.push(
        `Figure ${i + 1} is never placed: put [[figure:${i + 1}]] on its own line where it belongs`,
      )
    }
  })
  for (const n of new Set(placed)) {
    if (n < 1 || n > figures.length) {
      problems.push(
        `The markdown places [[figure:${n}]], but there are only ${figures.length} figures`,
      )
    }
  }
  return problems
}

/** The markdown with each figure mark replaced by its image and a caption that cites its source. */
export function placeFigures(markdown: string, figures: readonly Figure[], slug: string): string {
  return markdown
    .split('\n')
    .map((line) => {
      const n = MARK.exec(line)?.[1]
      const figure = n ? figures[Number(n) - 1] : undefined
      if (!figure) return line
      return `![${figure.alt}](${figurePath(slug, Number(n))})\n\n*${figure.caption}* [${figure.ref}]`
    })
    .join('\n')
}

/** The markdown without its figure marks, which state nothing a citation could back. */
export function withoutFigureMarks(markdown: string): string {
  return markdown
    .split('\n')
    .map((line) => (MARK.test(line) ? '' : line))
    .join('\n')
}

/** The local images a body shows, in order. */
export function imagePathsOf(markdown: string): string[] {
  return [...markdown.matchAll(LOCAL_IMAGE)].map((m) => m[1]!)
}
