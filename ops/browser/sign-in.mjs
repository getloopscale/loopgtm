// Whether a Chrome profile holds a live sign-in to a site, from the rows of its Cookies database.
// The supervisor reads the rows; this module only decides, so it is tested without Chrome.

/** The cookie each site keeps while an account is signed in. */
export const SIGN_IN_COOKIES = {
  x: { hosts: ['.x.com', 'x.com', '.twitter.com'], name: 'auth_token' },
  linkedin: { hosts: ['.linkedin.com', '.www.linkedin.com'], name: 'li_at' },
  google: { hosts: ['.google.com'], name: 'SID' },
}

/** Microseconds between 1601-01-01, where Chrome counts cookie times from, and 1970-01-01. */
const CHROME_EPOCH_OFFSET_US = 11_644_473_600_000_000n

/** A time as Chrome stores it in `expires_utc`. */
export function chromeTime(date) {
  return BigInt(date.getTime()) * 1000n + CHROME_EPOCH_OFFSET_US
}

/**
 * True when one of the rows is the site's sign-in cookie and it has not expired. A cookie without
 * an expiry (`expires_utc` 0) lasts the session, and counts while it is there.
 */
export function signedIn(rows, site, now = new Date()) {
  const cookie = SIGN_IN_COOKIES[site]
  if (!cookie) throw new Error(`No sign-in cookie is known for the site "${site}"`)
  const at = chromeTime(now)
  return rows.some(
    (row) =>
      cookie.hosts.includes(row.host_key) &&
      row.name === cookie.name &&
      (BigInt(row.expires_utc) === 0n || BigInt(row.expires_utc) > at),
  )
}
