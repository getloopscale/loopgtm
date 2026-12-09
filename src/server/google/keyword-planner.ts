/**
 * Google Ads Keyword Planner (module 7): keyword ideas with their average monthly searches.
 *
 * Since September 2026 the Google Ads API needs no developer token: the access level (Basic for
 * LoopGTM) belongs to the Google Cloud project that owns the OAuth client, so a call carries only
 * the owner's Google access token. The account the ideas are planned in is `GOOGLE_ADS_CUSTOMER_ID`;
 * `GOOGLE_ADS_LOGIN_CUSTOMER_ID` names the manager account when the call goes through one.
 */
type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** The Google Ads API version this client speaks. Google retires a version about a year after it ships. */
const API = 'https://googleads.googleapis.com/v26'
/** The most ideas one search returns: enough for a list a person reads, and one API operation. */
const PAGE_SIZE = 50

export type KeywordPlannerConfig = { customerId: string; loginCustomerId?: string }

export type KeywordIdea = {
  keyword: string
  /** Average monthly Google searches over the last twelve months; 0 when Google has no figure. */
  monthlySearches: number
  /** How many advertisers bid on it: LOW, MEDIUM or HIGH, or null when Google does not say. */
  competition: 'LOW' | 'MEDIUM' | 'HIGH' | null
}

export type KeywordSeed = { keywords?: string[]; url?: string }

/** The Google sign in was made before LoopGTM asked for the Google Ads permission. */
export class GoogleAdsScopeMissingError extends Error {
  override readonly name = 'GoogleAdsScopeMissingError'
  constructor() {
    super(
      'The Google sign in does not include Google Ads: press "Connect Google again" on the Setup page',
    )
  }
}

function customerId(name: string, value: string): string {
  const digits = value.replace(/-/g, '')
  if (!/^\d{10}$/.test(digits)) {
    throw new Error(`${name} must be a ten digit Google Ads customer id, got "${value}"`)
  }
  return digits
}

export function keywordPlannerConfig(
  env: NodeJS.ProcessEnv = process.env,
): { config: KeywordPlannerConfig } | { missing: string[] } {
  const id = env.GOOGLE_ADS_CUSTOMER_ID
  if (!id) return { missing: ['GOOGLE_ADS_CUSTOMER_ID'] }
  const login = env.GOOGLE_ADS_LOGIN_CUSTOMER_ID
  return {
    config: {
      customerId: customerId('GOOGLE_ADS_CUSTOMER_ID', id),
      ...(login ? { loginCustomerId: customerId('GOOGLE_ADS_LOGIN_CUSTOMER_ID', login) } : {}),
    },
  }
}

/**
 * Where the volumes are counted: a project in English plans for the United States, one in
 * Portuguese for Brazil, the two markets LoopScale sells in.
 */
export function keywordTargeting(language: string): {
  language: string
  geoTargetConstants: string[]
} {
  return language === 'pt-BR'
    ? { language: 'languageConstants/1014', geoTargetConstants: ['geoTargetConstants/2076'] }
    : { language: 'languageConstants/1000', geoTargetConstants: ['geoTargetConstants/2840'] }
}

function seedBody(seed: KeywordSeed): Record<string, unknown> {
  const keywords = (seed.keywords ?? []).map((k) => k.trim()).filter(Boolean)
  if (keywords.length && seed.url) return { keywordAndUrlSeed: { url: seed.url, keywords } }
  if (keywords.length) return { keywordSeed: { keywords } }
  if (seed.url) return { urlSeed: { url: seed.url } }
  throw new Error('a keyword idea search needs at least one word or a page address')
}

type GoogleError = {
  error?: {
    message?: string
    details?: {
      reason?: string
      errors?: { errorCode?: Record<string, string>; message?: string }[]
    }[]
  }
}

function failure(status: number, customer: string, answer: GoogleError): Error {
  const details = answer.error?.details ?? []
  if (details.some((d) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')) {
    return new GoogleAdsScopeMissingError()
  }
  const codes = details
    .flatMap((d) => d.errors ?? [])
    .map((e) => {
      const [kind, code] = Object.entries(e.errorCode ?? {})[0] ?? ['', '']
      return `${kind} ${code}: ${e.message ?? ''}`.trim()
    })
  return new Error(
    `Keyword Planner request for customer ${customer} failed (${status}): ${
      answer.error?.message ?? 'no message'
    }${codes.length ? ` [${codes.join('; ')}]` : ''}`,
  )
}

type IdeaAnswer = {
  results?: {
    text?: string
    keywordIdeaMetrics?: { avgMonthlySearches?: string; competition?: string }
  }[]
}

const isCompetition = (value: string | undefined): value is 'LOW' | 'MEDIUM' | 'HIGH' =>
  value === 'LOW' || value === 'MEDIUM' || value === 'HIGH'

/** Keyword ideas for words, a page, or both, with the most searched first. */
export async function keywordIdeas(opts: {
  token: string
  config: KeywordPlannerConfig
  language: string
  seed: KeywordSeed
  fetch?: Fetch
}): Promise<KeywordIdea[]> {
  const body = {
    ...keywordTargeting(opts.language),
    keywordPlanNetwork: 'GOOGLE_SEARCH',
    includeAdultKeywords: false,
    pageSize: PAGE_SIZE,
    ...seedBody(opts.seed),
  }
  const { customerId, loginCustomerId } = opts.config
  const res = await (opts.fetch ?? globalThis.fetch)(
    `${API}/customers/${customerId}:generateKeywordIdeas`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${opts.token}`,
        accept: 'application/json',
        'content-type': 'application/json',
        ...(loginCustomerId ? { 'login-customer-id': loginCustomerId } : {}),
      },
      body: JSON.stringify(body),
    },
  )
  const answer = (await res.json().catch(() => ({}))) as IdeaAnswer & GoogleError
  if (!res.ok) throw failure(res.status, customerId, answer)
  return (answer.results ?? [])
    .filter((r): r is typeof r & { text: string } => Boolean(r.text))
    .map((r) => {
      const competition = r.keywordIdeaMetrics?.competition
      return {
        keyword: r.text,
        monthlySearches: Number(r.keywordIdeaMetrics?.avgMonthlySearches ?? 0) || 0,
        competition: isCompetition(competition) ? competition : null,
      }
    })
    .sort((a, b) => b.monthlySearches - a.monthlySearches)
}
