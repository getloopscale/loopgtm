// The command line a bot's Chrome starts with, kept apart from the supervisor so it can be tested.

/**
 * The page a session asks Chrome to open, or undefined for none. Only an http or https address:
 * anything else on Chrome's command line would be read as a flag or a local file.
 * @param {unknown} value
 * @returns {string | undefined}
 */
export function startPage(value) {
  if (value === undefined) return undefined
  let url
  try {
    url = typeof value === 'string' ? new URL(value) : undefined
  } catch {
    url = undefined
  }
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:'))
    throw new Error(`url must be an http or https address, not ${JSON.stringify(value)}`)
  return url.href
}

/**
 * @param {{ profile: string, mode: 'login'|'agent', url: string | undefined, cdpPort?: number,
 *   width?: number, height?: number }} options
 * @returns {string[]}
 */
export function chromeArgs({ profile, mode, url, cdpPort = 9222, width = 1280, height = 800 }) {
  const args = [
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    `--window-size=${width},${height}`,
    '--window-position=0,0',
    '--start-maximized',
  ]
  // Login mode has no debugging port: the owner types the password, and no script can drive it.
  if (mode === 'agent') args.push(`--remote-debugging-port=${cdpPort}`)
  // Taking over and giving back restart Chrome; the tabs the bot or the owner had come back.
  args.push('--restore-last-session')
  // The page to sign in on opens with them, so the owner never types its address into the screen.
  if (url) args.push(url)
  return args
}
