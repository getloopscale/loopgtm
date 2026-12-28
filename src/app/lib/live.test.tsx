// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/lib/live.test.tsx. See NOTICE.
// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useResource } from './live'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('reload', () => {
  it('settles once the read ended, keeping a failure in error or signedOut', async () => {
    const answers = [
      new Response(JSON.stringify({ n: 1 })),
      new Response(JSON.stringify({ error: 'boom' }), { status: 500 }),
      new Response(JSON.stringify({ error: 'boom' }), { status: 500 }),
      new Response('{}', { status: 401 }),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => answers.shift()!),
    )
    const { result } = renderHook(() => useResource<{ n: number }>('/z', { everyMs: 600_000 }))
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }))

    await act(() => result.current.reload())
    const shown = result.current.error
    expect(shown).toBeTruthy()
    await act(() => result.current.reload())
    expect(result.current.error).toBe(shown)
    await act(() => result.current.reload())
    expect(result.current.signedOut).toBe(true)
    expect(result.current.data).toEqual({ n: 1 })
  })
})

describe('useResource', () => {
  it('treats a text 401 response as signed out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Unauthorized', { status: 401 })),
    )
    const { result } = renderHook(() => useResource('/z', { everyMs: 600_000 }))
    await waitFor(() => expect(result.current.signedOut).toBe(true))
    expect(result.current.error).toBeUndefined()
  })
  it('asks nothing while held, and reads as soon as it is let go', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ n: 1 })))
    vi.stubGlobal('fetch', fetch)
    const { result, rerender } = renderHook(
      ({ enabled }) => useResource<{ n: number }>('/z', { everyMs: 600_000, enabled }),
      { initialProps: { enabled: false } },
    )
    await act(() => result.current.reload())
    expect(fetch).not.toHaveBeenCalled()
    expect(result.current.data).toBeUndefined()

    rerender({ enabled: true })
    await waitFor(() => expect(result.current.data).toEqual({ n: 1 }))
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('answers that arrive out of order', () => {
  function deferred() {
    const replies: ((body: unknown, status?: number) => void)[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            replies.push((body, status = 200) =>
              resolve(new Response(JSON.stringify(body), { status })),
            )
          }),
      ),
    )
    return replies
  }

  it('keeps the newer answer when an older read answers last', async () => {
    const replies = deferred()
    const { result } = renderHook(() => useResource<{ n: number }>('/o', { everyMs: 600_000 }))
    await waitFor(() => expect(replies).toHaveLength(1))
    let fresh: Promise<boolean> | undefined
    act(() => {
      fresh = result.current.refresh()
    })
    await waitFor(() => expect(replies).toHaveLength(2))

    await act(async () => replies[1]!({ n: 2 }))
    expect(await fresh).toBe(true)
    expect(result.current.data).toEqual({ n: 2 })

    await act(async () => replies[0]!({ n: 1 }))
    expect(result.current.data).toEqual({ n: 2 })
  })

  it('shows no error from an older read once a newer one answered', async () => {
    const replies = deferred()
    const { result } = renderHook(() => useResource<{ n: number }>('/p', { everyMs: 600_000 }))
    await waitFor(() => expect(replies).toHaveLength(1))
    act(() => {
      void result.current.reload()
    })
    await waitFor(() => expect(replies).toHaveLength(2))
    await act(async () => replies[1]!({ n: 2 }))
    await act(async () => replies[0]!({ error: 'boom', message: 'boom' }, 500))
    expect(result.current.error).toBeUndefined()
    expect(result.current.data).toEqual({ n: 2 })
  })

  it('says a refresh that failed did not bring fresh data', async () => {
    const replies = deferred()
    const { result } = renderHook(() => useResource<{ n: number }>('/q', { everyMs: 600_000 }))
    await waitFor(() => expect(replies).toHaveLength(1))
    await act(async () => replies[0]!({ n: 1 }))
    let fresh: Promise<boolean> | undefined
    act(() => {
      fresh = result.current.refresh()
    })
    await waitFor(() => expect(replies).toHaveLength(2))
    await act(async () => replies[1]!({ error: 'boom', message: 'boom' }, 500))
    expect(await fresh).toBe(false)
    expect(result.current.data).toEqual({ n: 1 })
  })
})

describe('useResource when its path changes', () => {
  function deferredFetch() {
    const pending = new Map<
      string,
      { resolve: (r: Response) => void; reject: (e: unknown) => void }
    >()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (url: string) =>
          new Promise<Response>((resolve, reject) => pending.set(url, { resolve, reject })),
      ),
    )
    return pending
  }
  const json = (value: unknown) => new Response(JSON.stringify(value))

  function mount() {
    return renderHook(
      ({ path }: { path: string }) => useResource<{ task: string }>(path, { everyMs: 600_000 }),
      { initialProps: { path: '/tasks/a' } },
    )
  }

  it('shows nothing of the first path while the second one loads', async () => {
    const pending = deferredFetch()
    const { result, rerender } = mount()
    await act(async () => pending.get('/tasks/a')!.resolve(json({ task: 'a' })))
    await waitFor(() => expect(result.current.data).toEqual({ task: 'a' }))

    rerender({ path: '/tasks/b' })

    expect(result.current.data).toBeUndefined()
    await act(async () => pending.get('/tasks/b')!.resolve(json({ task: 'b' })))
    await waitFor(() => expect(result.current.data).toEqual({ task: 'b' }))
  })

  it('drops a late answer for the first path', async () => {
    const pending = deferredFetch()
    const { result, rerender } = mount()
    rerender({ path: '/tasks/b' })
    await act(async () => pending.get('/tasks/b')!.resolve(json({ task: 'b' })))
    await waitFor(() => expect(result.current.data).toEqual({ task: 'b' }))

    await act(async () => pending.get('/tasks/a')!.resolve(json({ task: 'a' })))
    await new Promise((r) => setTimeout(r, 20))

    expect(result.current.data).toEqual({ task: 'b' })
  })

  it('drops a late error for the first path', async () => {
    const pending = deferredFetch()
    const { result, rerender } = mount()
    rerender({ path: '/tasks/b' })
    await act(async () => pending.get('/tasks/b')!.resolve(json({ task: 'b' })))
    await waitFor(() => expect(result.current.data).toEqual({ task: 'b' }))

    await act(async () => pending.get('/tasks/a')!.reject(new Error('a failed')))
    await new Promise((r) => setTimeout(r, 20))

    expect(result.current.error).toBeUndefined()
    expect(result.current.data).toEqual({ task: 'b' })
  })

  it('reads the current path when an older reload is called', async () => {
    const fetchMock = vi.fn(async (url: string) => json({ task: url }))
    vi.stubGlobal('fetch', fetchMock)
    const { result, rerender } = mount()
    const first = result.current.reload
    rerender({ path: '/tasks/b' })
    await waitFor(() => expect(result.current.data).toEqual({ task: '/tasks/b' }))

    act(() => {
      void first()
    })

    await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith('/tasks/b', expect.anything()))
  })
})

describe('the timer', () => {
  it('reads again every `everyMs`, and stops once the resource left the page', async () => {
    const fetchMock = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    const { unmount } = renderHook(() => useResource('/t', { everyMs: 30 }))
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3))
    unmount()
    const calls = fetchMock.mock.calls.length
    await new Promise((r) => setTimeout(r, 120))
    expect(fetchMock).toHaveBeenCalledTimes(calls)
  })
})
