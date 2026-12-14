/**
 * The client of the render service in `ops/renderer` (its Dockerfile says why it runs apart).
 * The service and the app share one folder per video; calls name the folder, never a path.
 */
import type { Ratio, Shot } from './composition'

export class RendererError extends Error {
  override name = 'RendererError'
}

/** One check of the rendered file against its channel (validate_demo.py in the service). */
export type RenderCheck = {
  check: string
  status: 'pass' | 'warn' | 'fail' | 'skip'
  detail: string
}

export type RenderedFile = {
  file: string
  bytes: number
  seconds: number
  /** What the service measured on the file: format, duration, flashes, legibility, safe zone. */
  checks: RenderCheck[]
}

/** The folder of one aspect ratio inside a video's folder: `9:16` is `9x16`. */
export const ratioFolder = (ratio: Ratio) => ratio.replace(':', 'x')

export function rendererClient({
  baseUrl = process.env.LOOPGTM_RENDERER_URL ?? 'http://renderer:8090',
  fetch = globalThis.fetch,
  signal,
}: {
  baseUrl?: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  signal?: AbortSignal
} = {}) {
  async function call<T>(path: string, body: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })
    } catch (error) {
      throw new RendererError(
        `The render service at ${baseUrl} is unreachable (${error instanceof Error ? error.message : error})`,
      )
    }
    const answer = (await res.json().catch(() => ({}))) as T & { error?: string }
    if (!res.ok) {
      throw new RendererError(
        `The render service answered ${res.status} to ${path}: ${answer.error ?? res.statusText}`,
      )
    }
    return answer
  }

  return {
    /**
     * A page at phone size, down to `screens` phone screens, as one tall capture with the boxes of
     * its blocks of text; empty when the page shows no text.
     */
    async shots(folder: string, url: string, screens: number): Promise<Shot[]> {
      return (await call<{ shots: Shot[] }>('/shots', { folder, url, count: screens })).shots
    },
    /**
     * One still of `<folder>/<ratio>/index.html` at `at` seconds, as a PNG written next to the
     * ratio folder; the answer names the file inside `<folder>`.
     */
    async frame(folder: string, ratio: Ratio, at: number): Promise<string> {
      const { file } = await call<{ file: string }>('/frame', {
        folder,
        ratio: ratioFolder(ratio),
        at,
      })
      if (typeof file !== 'string' || !/^[0-9a-z-]+\.png$/.test(file)) {
        throw new RendererError(
          `The render service named an unexpected frame file: ${String(file)}`,
        )
      }
      return file
    },
    /**
     * Stills of `<folder>/<ratio>/index.html`, one per time in `ats`, as JPEGs written next to the
     * ratio folder; the answer names the files inside `<folder>`, in the order of `ats`.
     */
    async stills(folder: string, ratio: Ratio, ats: number[]): Promise<string[]> {
      const { files } = await call<{ files: unknown }>('/stills', {
        folder,
        ratio: ratioFolder(ratio),
        ats,
      })
      const named = Array.isArray(files)
        ? files.filter((f): f is string => typeof f === 'string' && /^[0-9a-z-]+\.jpg$/.test(f))
        : []
      if (!Array.isArray(files) || named.length !== files.length || named.length !== ats.length) {
        throw new RendererError(
          `The render service answered ${ats.length} stills with unexpected files: ${JSON.stringify(files)}`,
        )
      }
      return named
    },
    /** Renders `<folder>/<ratio>/index.html` to `<folder>/<ratio>.mp4`. */
    render(folder: string, ratio: Ratio) {
      return call<RenderedFile>('/render', { folder, ratio: ratioFolder(ratio) })
    },
  }
}

export type Renderer = ReturnType<typeof rendererClient>
