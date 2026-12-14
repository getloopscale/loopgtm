/**
 * The video agent looks at its own cut before the full render. A still of each part (the hook,
 * each scene with its caption whole, the close) goes to the model with the script; when it finds
 * something a viewer would notice, the script is written again once with what it found, and what
 * is still wrong after that goes on the video as a warning.
 *
 * Stills cost one browser in the render service and one model call; a full render costs minutes per
 * ratio, so a defect is cheapest to catch here.
 */
import { z } from 'zod'

import type { Timeline, VideoScript } from './composition'
import type { RenderCheck } from './renderer'

/** A still is taken this long before its text starts to leave, when the text is whole and lit. */
const BEFORE_OUT = 0.15

/** One part of a video and the time its still is taken at. */
export type Still = { part: string; at: number }

const tenth = (n: number) => Math.round(n * 10) / 10

/** The still of each part, in the order the video plays them. */
export function stillTimes(t: Timeline): Still[] {
  const whole = (w: { start: number; end: number; out: number }) =>
    Math.max(w.start, tenth(w.end - w.out - BEFORE_OUT))
  return [
    { part: 'hook', at: whole(t.hook) },
    ...t.scenes.map((s, i) => ({ part: `scene ${i + 1}`, at: whole(s.caption) })),
    { part: 'close', at: whole(t.close) },
  ]
}

const problemSchema = (parts: readonly string[]) =>
  z.object({
    part: z.string().refine((p) => parts.includes(p), `part must be one of: ${parts.join(', ')}`),
    what: z.string().min(3).max(300),
    fix: z.string().min(3).max(300),
  })

/** What the reviewer answers: ok, or fix with each problem a viewer would notice. */
export const reviewSchema = (parts: readonly string[]) =>
  z
    .object({
      verdict: z.enum(['ok', 'fix']),
      problems: z.array(problemSchema(parts)).max(12),
    })
    .refine((r) => (r.verdict === 'ok') === (r.problems.length === 0), {
      message: 'A "fix" verdict lists its problems, and an "ok" verdict lists none',
      path: ['problems'],
    })

export type StillReview = z.infer<ReturnType<typeof reviewSchema>>
export type StillProblem = StillReview['problems'][number]

/** The prompt of the review: what to look for, and which image is which part. */
export function reviewPrompt(
  script: Pick<VideoScript, 'hook' | 'close'> & { scenes: { caption: string }[] },
  stills: Still[],
) {
  const system = [
    'You are the video agent of LoopGTM, checking your own cut of a short vertical video before it is rendered in full. Each attached image is a still of one part, taken when its text is whole: the hook, each scene with its caption, and the close.',
    'How the video is made, so you do not report it: each screen is a real capture of the project, seen through a window that scrolls, so lines cut at the window edges are normal. The camera lights the element a scene is about and dims the rest on purpose. Text in a field is typed by the video on purpose, in the persona words. The captures are the project own screens and cannot change: never ask to recapture, edit, redact or label them.',
    'Report only what a viewer would notice as broken: the caption or the hook cut off, overlapping or running out of its box; text over the lit element so it cannot be read; the lit element cut off, empty, or not the one the caption is about; a highlight on words the caption does not show; a blank or half loaded screen; a caption that a screen contradicts, or a number no screen shows. A caption may say more than its element: it says what the element cannot say on its own, so that is never a problem.',
    'Do not judge taste or wording you merely would have written differently. Answer "ok" with no problems when nothing above is wrong, which is the usual answer.',
    'Otherwise answer "fix" and list each problem: the part ("hook", "scene 2", "close"), what is wrong in a sentence, and the change to the script that fixes it. The script is all you can change: a caption, its highlight, the element a scene frames ("focus"), the capture it uses ("shot"), the text it types, the hook or the close.',
    'Finish by calling submit_result.',
  ].join('\n')
  const what = (part: string) => {
    if (part === 'hook') return `hook, "${script.hook.join(' / ')}"`
    if (part === 'close') return `close, "${script.close}"`
    const scene = script.scenes[Number(part.split(' ')[1]) - 1]
    return `${part}, caption "${scene?.caption ?? ''}"`
  }
  const message = [
    '## The stills, in order',
    ...stills.map((s, i) => `Image ${i + 1}: ${what(s.part)} (at ${s.at} s)`),
  ].join('\n')
  return { system, message }
}

/** What the script writer reads when the review sent its script back. */
export function revisionNote(problems: StillProblem[]) {
  return [
    '',
    '## The review of your first cut',
    'You wrote a script for this video already. Its stills showed the problems below; write the script again with each one fixed, and keep what worked.',
    ...problems.map((p) => `- ${p.part}: ${p.what.replace(/\.$/, '')}. Fix: ${p.fix}`),
  ].join('\n')
}

/** The problems a review still found, as warnings on the rendered video. */
export function reviewWarnings(review: StillReview): RenderCheck[] {
  return review.problems.map((p) => ({
    check: 'review',
    status: 'warn',
    detail: `${p.part}: ${p.what}`,
  }))
}
