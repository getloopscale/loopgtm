/** The rules of the outreach agent's data (module 19 of docs/SPEC.md), with no database. */

export type CreatorProfile = { platform: 'x' | 'linkedin'; handle: string; profileUrl: string }

/** Paths on X that belong to the site, not to a person. */
const X_RESERVED = new Set([
  'home',
  'search',
  'i',
  'explore',
  'hashtag',
  'intent',
  'share',
  'settings',
  'messages',
  'notifications',
  'login',
  'signup',
  'tos',
  'privacy',
])

/** The X or LinkedIn person a search result points at, or null. */
export function profileOf(raw: string): CreatorProfile | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  const host = url.hostname.replace(/^(www\.|mobile\.)/, '')
  const parts = url.pathname.split('/').filter(Boolean)
  if (host === 'x.com' || host === 'twitter.com') {
    const handle = parts[0]?.toLowerCase()
    if (!handle || X_RESERVED.has(handle) || !/^[a-z0-9_]{1,15}$/.test(handle)) return null
    return { platform: 'x', handle, profileUrl: `https://x.com/${handle}` }
  }
  if (host.endsWith('linkedin.com') && parts[0] === 'in' && parts[1]) {
    const handle = decodeURIComponent(parts[1]).toLowerCase()
    return { platform: 'linkedin', handle, profileUrl: `https://www.linkedin.com/in/${handle}/` }
  }
  return null
}

export type CampaignState = 'brief' | 'agreed' | 'published' | 'paid' | 'dropped'

export class CampaignError extends Error {
  override readonly name = 'CampaignError'
}

const NEXT: Record<CampaignState, CampaignState[]> = {
  brief: ['agreed', 'dropped'],
  agreed: ['published', 'dropped'],
  published: ['paid', 'dropped'],
  paid: [],
  dropped: [],
}

/** The state a person moves a campaign to, or a CampaignError saying why it cannot move. */
export function moveCampaign(
  from: CampaignState,
  to: CampaignState,
  opts: { postUrl?: string | null },
): CampaignState {
  if (!NEXT[from].includes(to)) {
    throw new CampaignError(`A campaign cannot go from ${from} to ${to}`)
  }
  if (to === 'published' && !opts.postUrl) {
    throw new CampaignError("A published campaign needs the address of the creator's post")
  }
  return to
}
