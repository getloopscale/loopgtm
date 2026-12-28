// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/lib/live.ts. See NOTICE.
import { useCallback, useEffect, useRef, useState } from 'react'

import { ApiError, get } from './api'

export type Resource<T> = {
  data: T | undefined
  error: string | undefined
  /** True when the API said nobody is signed in. */
  signedOut: boolean
  /** Reads again; settles once the read ended, whatever it answered (an error lands in `error` or `signedOut`). */
  reload: () => Promise<void>
  /**
   * Reads again and resolves once what the page holds is at least as new as this read: `true` then,
   * `false` when the read failed or the resource left the page.
   */
  refresh: () => Promise<boolean>
}

type Loaded<T> = {
  path: string
  data: T | undefined
  error: string | undefined
  signedOut: boolean
}

/** What was read for `path`, or nothing yet when what is kept was read for another path. */
function samePath<T>(loaded: Loaded<T>, path: string): Loaded<T> {
  return loaded.path === path
    ? loaded
    : { path, data: undefined, error: undefined, signedOut: false }
}

/**
 * Loads `path` and keeps it fresh on a timer. LoopGTM has no event stream yet, so the timer is the only
 * thing that reads again, besides `reload` and `refresh` after the page changed something itself.
 */
export function useResource<T>(
  path: string,
  {
    everyMs = 10_000,
    enabled = true,
  }: {
    everyMs?: number
    /** False holds the reads: nothing is asked and the timer stops until it turns true. */
    enabled?: boolean
  } = {},
): Resource<T> {
  // What was read is kept with the path it was read for, so a page whose path changed never shows the last one's.
  const [state, setState] = useState<Loaded<T>>({
    path,
    data: undefined,
    error: undefined,
    signedOut: false,
  })
  // Every read is numbered, and an answer older than the one already shown is dropped: a slow poll that
  // started before a save must not put back what the save replaced.
  const asked = useRef(0)
  const shown = useRef(0)
  // The reader of the effect that is running now: `reload` from an earlier render reaches the current path.
  const current = useRef<() => Promise<boolean>>(() => Promise.resolve(false))
  const refresh = useCallback((): Promise<boolean> => current.current(), [])
  const reload = useCallback(async (): Promise<void> => {
    await current.current()
  }, [])

  useEffect(() => {
    // One flag per effect: an answer to a request of an earlier path or a page that left is dropped.
    let alive = true
    const read = async (): Promise<boolean> => {
      const mine = ++asked.current
      try {
        const value = await get<T>(path)
        if (!alive) return false
        if (mine < shown.current) return true
        shown.current = mine
        setState({ path, data: value, error: undefined, signedOut: false })
        return true
      } catch (e: unknown) {
        if (!alive || mine < shown.current) return false
        const failure =
          e instanceof ApiError && (e.status === 403 || e.status === 401)
            ? { signedOut: true }
            : { error: e instanceof Error ? e.message : String(e) }
        setState((last) => ({ ...samePath(last, path), ...failure }))
        return false
      }
    }
    current.current = read
    if (!enabled) {
      current.current = () => Promise.resolve(false)
      return () => {
        alive = false
      }
    }
    void read()
    const timer = setInterval(() => void read(), everyMs)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [path, everyMs, enabled])

  const kept = samePath(state, path)
  return { data: kept.data, error: kept.error, signedOut: kept.signedOut, reload, refresh }
}
