/** How long the site gets to answer whether a page is live. */
const LIVE_TIMEOUT_MS = 15_000

/** Whether a page of the site answers with a success, following redirects. */
export async function pageIsLive(url: string, fetch: typeof globalThis.fetch = globalThis.fetch) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
    })
    return res.status < 400
  } catch {
    // A page that does not answer is not live yet; the next run asks again.
    return false
  }
}
