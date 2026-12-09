/**
 * Loads a code chunk the first time it is needed and shares it after that. A failed load is not
 * kept: it is retried once after `retryAfterMs`, and if that fails too the error goes to the
 * caller while the next call starts over. A kept failure would break every later use until the
 * page is reloaded, which is what a dropped request or a deploy that replaced the chunk would do.
 */
export function onceLoaded<T>(
  fetchChunk: () => Promise<T>,
  { retryAfterMs = 1000 }: { retryAfterMs?: number } = {},
): () => Promise<T> {
  let loading: Promise<T> | undefined
  return () => {
    loading ??= fetchChunk()
      .catch(async () => {
        await new Promise((resolve) => setTimeout(resolve, retryAfterMs))
        return fetchChunk()
      })
      .catch((e: unknown) => {
        loading = undefined
        throw e
      })
    return loading
  }
}
