/** The pieces every OAuth redirect in LoopGTM shares: the state cookie, its reading and the origin. */

/** Where the app is reached: the deployed domain, or localhost on the port it runs on. */
export function publicOrigin(env: NodeJS.ProcessEnv): string {
  return env.LOOPGTM_DOMAIN
    ? `https://${env.LOOPGTM_DOMAIN}`
    : `http://localhost:${env.PORT ?? '3000'}`
}

/** A cookie that holds an OAuth state for `path` only. `maxAge` 0 clears it. */
export function stateCookie(
  name: string,
  value: string,
  opts: { path: string; maxAge: number; secure: boolean },
): string {
  return [
    `${name}=${value}`,
    `Path=${opts.path}`,
    `Max-Age=${opts.maxAge}`,
    'HttpOnly',
    'SameSite=Lax',
    ...(opts.secure ? ['Secure'] : []),
  ].join('; ')
}

export function cookieValue(request: Request, name: string): string {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return ''
}

export function redirect(to: string, headers = new Headers()): Response {
  headers.set('location', to)
  return new Response(null, { status: 302, headers })
}
