/**
 * The client of the render service in `ops/renderer` (docs/adr/0001-short-video-rendering.md).
 * The service and the app share one folder per video; calls name the folder, never a path.
 */
import type { Ratio, Shot } from './composition'

export class RendererError extends Error {
  override name = 'RendererError'
}

export type RenderedFile = { file: string; bytes: number; seconds: number }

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
    /** Phone sized screenshots of a page, one per screen of content, with the text each shows. */
    async shots(folder: string, url: string, count: number): Promise<Shot[]> {
      return (await call<{ shots: Shot[] }>('/shots', { folder, url, count })).shots
    },
    /** Renders `<folder>/<ratio>/index.html` to `<folder>/<ratio>.mp4`. */
    render(folder: string, ratio: Ratio) {
      return call<RenderedFile>('/render', { folder, ratio: ratioFolder(ratio) })
    },
  }
}

export type Renderer = ReturnType<typeof rendererClient>
