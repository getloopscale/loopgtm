import { describe, expect, it, vi } from 'vitest'

import {
  GoogleAdsScopeMissingError,
  keywordIdeas,
  keywordPlannerConfig,
  keywordTargeting,
} from './keyword-planner'

const URL_FOR = 'https://googleads.googleapis.com/v26/customers/1190271319:generateKeywordIdeas'

describe('the Google Ads account the Keyword Planner runs in', () => {
  it('reads the customer id without dashes and names what is missing', () => {
    expect(keywordPlannerConfig({ GOOGLE_ADS_CUSTOMER_ID: '119-027-1319' })).toEqual({
      config: { customerId: '1190271319' },
    })
    expect(
      keywordPlannerConfig({
        GOOGLE_ADS_CUSTOMER_ID: '1234567890',
        GOOGLE_ADS_LOGIN_CUSTOMER_ID: '119-027-1319',
      }),
    ).toEqual({ config: { customerId: '1234567890', loginCustomerId: '1190271319' } })
    expect(keywordPlannerConfig({})).toEqual({ missing: ['GOOGLE_ADS_CUSTOMER_ID'] })
  })

  it('refuses an id that is not ten digits', () => {
    expect(() => keywordPlannerConfig({ GOOGLE_ADS_CUSTOMER_ID: 'loopscale' })).toThrow(
      'GOOGLE_ADS_CUSTOMER_ID must be a ten digit Google Ads customer id',
    )
  })
})

describe('the language and country of the ideas', () => {
  it('follows the language of the project', () => {
    expect(keywordTargeting('en')).toEqual({
      language: 'languageConstants/1000',
      geoTargetConstants: ['geoTargetConstants/2840'],
    })
    expect(keywordTargeting('pt-BR')).toEqual({
      language: 'languageConstants/1014',
      geoTargetConstants: ['geoTargetConstants/2076'],
    })
  })
})

describe('keyword ideas', () => {
  it('sends the seed and the targeting, and returns each idea with its monthly volume, highest first', async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe(URL_FOR)
      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer tok')
      expect(headers.get('login-customer-id')).toBeNull()
      expect(JSON.parse(String(init?.body))).toEqual({
        language: 'languageConstants/1000',
        geoTargetConstants: ['geoTargetConstants/2840'],
        keywordPlanNetwork: 'GOOGLE_SEARCH',
        includeAdultKeywords: false,
        pageSize: 50,
        keywordSeed: { keywords: ['ai agent hosting'] },
      })
      return Response.json({
        results: [
          {
            text: 'deploy ai agent',
            keywordIdeaMetrics: { avgMonthlySearches: '90', competition: 'LOW' },
          },
          {
            text: 'ai agent hosting',
            keywordIdeaMetrics: { avgMonthlySearches: '1300', competition: 'MEDIUM' },
          },
          { text: 'agent hosting free' },
        ],
      })
    })
    expect(
      await keywordIdeas({
        token: 'tok',
        config: { customerId: '1190271319' },
        language: 'en',
        seed: { keywords: ['ai agent hosting'] },
        fetch,
      }),
    ).toEqual([
      { keyword: 'ai agent hosting', monthlySearches: 1300, competition: 'MEDIUM' },
      { keyword: 'deploy ai agent', monthlySearches: 90, competition: 'LOW' },
      { keyword: 'agent hosting free', monthlySearches: 0, competition: null },
    ])
  })

  it('seeds from a competitor page and names the manager account when one is configured', async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('login-customer-id')).toBe('1190271319')
      expect(JSON.parse(String(init?.body))).toMatchObject({
        urlSeed: { url: 'https://render.com/docs' },
      })
      return Response.json({})
    })
    expect(
      await keywordIdeas({
        token: 'tok',
        config: { customerId: '1234567890', loginCustomerId: '1190271319' },
        language: 'en',
        seed: { url: 'https://render.com/docs' },
        fetch,
      }),
    ).toEqual([])
  })

  it('combines words and a page when both are given', async () => {
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        keywordAndUrlSeed: { url: 'https://render.com/', keywords: ['hosting'] },
      })
      return Response.json({})
    })
    await keywordIdeas({
      token: 'tok',
      config: { customerId: '1190271319' },
      language: 'en',
      seed: { keywords: ['hosting'], url: 'https://render.com/' },
      fetch,
    })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('says the Google sign in lacks the Ads permission when Google answers with an insufficient scope', async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        {
          error: {
            code: 403,
            status: 'PERMISSION_DENIED',
            message: 'Request had insufficient authentication scopes.',
            details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
          },
        },
        { status: 403 },
      ),
    )
    await expect(
      keywordIdeas({
        token: 'tok',
        config: { customerId: '1190271319' },
        language: 'en',
        seed: { keywords: ['x'] },
        fetch,
      }),
    ).rejects.toBeInstanceOf(GoogleAdsScopeMissingError)
  })

  it('reports any other refusal with the status and the Google Ads error codes', async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        {
          error: {
            code: 403,
            message: 'The caller does not have permission',
            details: [
              {
                errors: [
                  {
                    errorCode: { authorizationError: 'USER_PERMISSION_DENIED' },
                    message: "User doesn't have permission to access customer.",
                  },
                ],
              },
            ],
          },
        },
        { status: 403 },
      ),
    )
    await expect(
      keywordIdeas({
        token: 'tok',
        config: { customerId: '1190271319' },
        language: 'en',
        seed: { keywords: ['x'] },
        fetch,
      }),
    ).rejects.toThrow(
      "Keyword Planner request for customer 1190271319 failed (403): The caller does not have permission [authorizationError USER_PERMISSION_DENIED: User doesn't have permission to access customer.]",
    )
  })

  it('refuses an empty seed before calling Google', async () => {
    const fetch = vi.fn()
    await expect(
      keywordIdeas({
        token: 'tok',
        config: { customerId: '1190271319' },
        language: 'en',
        seed: { keywords: [] },
        fetch,
      }),
    ).rejects.toThrow('a keyword idea search needs at least one word or a page address')
    expect(fetch).not.toHaveBeenCalled()
  })
})
