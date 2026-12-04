/**
 * The profile photo of whoever is signed in, fetched by the server. The panel's content security
 * policy loads images from its own origin only, so the photo Google or GitHub gave at sign in is
 * passed through here rather than loaded by the browser from their hosts.
 */
type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** The only hosts a photo is fetched from: Google's and GitHub's profile photo servers. */
const HOSTS = ['lh3.googleusercontent.com', 'avatars.githubusercontent.com']
const MAX_BYTES = 512 * 1024
const notFound = () => new Response(null, { status: 404 })

export async function avatarResponse(
  picture: string | null,
  fetch: Fetch = globalThis.fetch,
): Promise<Response> {
  let url: URL
  try {
    url = new URL(picture ?? '')
  } catch {
    return notFound()
  }
  if (url.protocol !== 'https:' || !HOSTS.includes(url.hostname)) return notFound()
  const res = await fetch(url.href, { redirect: 'error', signal: AbortSignal.timeout(5_000) })
  const type = res.headers.get('content-type') ?? ''
  const body = res.ok && type.startsWith('image/') ? await res.arrayBuffer() : null
  if (!body || body.byteLength > MAX_BYTES) {
    console.error(
      JSON.stringify({ event: 'avatar_refused', host: url.hostname, status: res.status, type }),
    )
    return new Response(null, { status: 502 })
  }
  return new Response(body, {
    headers: {
      'content-type': type,
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
    },
  })
}
