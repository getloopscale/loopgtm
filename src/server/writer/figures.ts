import { z } from 'zod'

/** What a figure shows: the files of a project, what a terminal printed, or lines of code. */
export const FIGURE_KINDS = ['tree', 'terminal', 'code'] as const

/**
 * A figure of a technical article. Its text is copied from one numbered source, so the image shows
 * what the reader will see rather than what the writer imagined.
 */
export const figureSchema = z.object({
  kind: z.enum(FIGURE_KINDS),
  /** The source the text is copied from, like S2. */
  ref: z.string().regex(/^[PS]\d+$/),
  text: z.string().min(1).max(2_000),
  caption: z.string().min(3).max(200),
  alt: z.string().min(5).max(300),
})

export type Figure = z.infer<typeof figureSchema>

/** The line the writer puts where figure n goes: `[[figure:1]]`, alone on its line. */
const MARK = /^\s*\[\[figure:(\d+)\]\]\s*$/
const MARKS = /^\s*\[\[figure:(\d+)\]\]\s*$/gm
const LOCAL_IMAGE = /!\[[^\]]*\]\((\/[^)\s]+)\)/g

/** Page text is read with its whitespace squashed, so text is compared the same way. */
const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Where the site serves figure n of an article: beside its cover, numbered from 1. */
export function figurePath(slug: string, n: number) {
  return `/blog/${slug}-${n}.webp`
}

/**
 * The problems of the figures, one sentence each for the model to fix, or nothing when they pass:
 * each figure cites a source whose text contains its own, word for word, and the markdown places
 * each figure once with no mark left over.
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
    } else if (!squash(body).includes(squash(figure.text))) {
      problems.push(
        `Figure ${n} is not copied from ${figure.ref}: its text must appear in that source word for word`,
      )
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
