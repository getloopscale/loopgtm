import { CHATGPT_CODEX_BASE_URL, codexFetch } from 'loopzero-sdk/auth'

import type { EngineAnswer } from './analyze'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** An AI assistant with web search, asked the way a buyer would ask it. */
export type AnswerEngine = {
  name: string
  label: string
  ask(prompt: string, signal: AbortSignal): Promise<EngineAnswer>
}

/** Tracking parameters an engine adds to the links it cites; they are not part of the address. */
const TRACKING = ['utm_source', 'utm_medium', 'utm_campaign']

function cleanUrl(url: string): string {
  try {
    const u = new URL(url)
    for (const p of TRACKING) u.searchParams.delete(p)
    return u.href
  } catch {
    return url
  }
}
const unique = (urls: string[]) => [...new Set(urls.map(cleanUrl))]

async function failed(engine: string, res: Response): Promise<never> {
  const text = (await res.text().catch(() => '')).slice(0, 300)
  throw new Error(`${engine} answered ${res.status}: ${text}`)
}

/** ChatGPT with web search, on the owner's subscription. */
export function chatgptEngine(opts: { model: string; fetch?: Fetch }): AnswerEngine {
  const fetch = opts.fetch ?? codexFetch()
  return {
    name: 'chatgpt',
    label: 'ChatGPT',
    async ask(prompt, signal) {
      const res = await fetch(`${CHATGPT_CODEX_BASE_URL}/responses`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          // `codexFetch` signs the request; the client's name is the caller's to send.
          originator: 'loopzero',
        },
        body: JSON.stringify({
          model: opts.model,
          instructions: 'Answer the question. Search the web and cite your sources.',
          input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }],
          tools: [{ type: 'web_search' }],
          store: false,
          stream: true,
        }),
        signal,
      })
      if (!res.ok) return failed('ChatGPT', res)
      let answer = ''
      const citations: string[] = []
      for (const line of (await res.text()).split('\n')) {
        if (!line.startsWith('data:')) continue
        let event: {
          type?: string
          delta?: string
          item?: { type?: string; content?: { annotations?: { url?: string }[] }[] }
          response?: { error?: { message?: string } }
          message?: string
        }
        try {
          event = JSON.parse(line.slice(5))
        } catch {
          continue
        }
        if (event.type === 'response.output_text.delta') answer += event.delta ?? ''
        if (event.type === 'response.output_item.done' && event.item?.type === 'message') {
          for (const part of event.item.content ?? []) {
            for (const a of part.annotations ?? []) if (a.url) citations.push(a.url)
          }
        }
        if (event.type === 'response.failed' || event.type === 'error') {
          throw new Error(
            `ChatGPT failed: ${event.response?.error?.message ?? event.message ?? 'no message'}`,
          )
        }
      }
      return { answer, citations: unique(citations) }
    },
  }
}

/** Gemini grounded on Google Search. Its sources come as redirect links titled with their domain. */
export function geminiEngine(opts: { key: string; model: string; fetch?: Fetch }): AnswerEngine {
  const fetch = opts.fetch ?? globalThis.fetch
  return {
    name: 'gemini',
    label: 'Gemini',
    async ask(prompt, signal) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${opts.model}:generateContent`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.key },
          body: JSON.stringify({
            // Gemini decides on its own whether to search, and answered buyer questions from memory
            // with no source; asked this way it searched on 3 of 3 (2026-12-03).
            contents: [{ parts: [{ text: `Search the web, then answer: ${prompt}` }] }],
            tools: [{ google_search: {} }],
          }),
          signal,
        },
      )
      if (!res.ok) return failed('Gemini', res)
      const json = (await res.json()) as {
        candidates?: {
          content?: { parts?: { text?: string }[] }
          groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] }
        }[]
      }
      const candidate = json.candidates?.[0]
      const citations = (candidate?.groundingMetadata?.groundingChunks ?? []).flatMap((c) => {
        const { uri, title } = c.web ?? {}
        if (uri && !uri.includes('vertexaisearch.cloud.google.com')) return [uri]
        return title ? [`https://${title}/`] : []
      })
      return {
        answer: (candidate?.content?.parts ?? []).map((p) => p.text ?? '').join(''),
        citations: unique(citations),
      }
    },
  }
}

/** Perplexity's Sonar models, which search on every question. */
export function perplexityEngine(opts: {
  key: string
  model: string
  fetch?: Fetch
}): AnswerEngine {
  const fetch = opts.fetch ?? globalThis.fetch
  return {
    name: 'perplexity',
    label: 'Perplexity',
    async ask(prompt, signal) {
      const res = await fetch('https://api.perplexity.ai/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.key}` },
        body: JSON.stringify({ model: opts.model, messages: [{ role: 'user', content: prompt }] }),
        signal,
      })
      if (!res.ok) return failed('Perplexity', res)
      const json = (await res.json()) as {
        choices?: { message?: { content?: string } }[]
        citations?: string[]
        search_results?: { url?: string }[]
      }
      const citations = json.citations ?? (json.search_results ?? []).flatMap((r) => r.url ?? [])
      return { answer: json.choices?.[0]?.message?.content ?? '', citations: unique(citations) }
    },
  }
}

/** Any model on OpenRouter with its web plugin, so the owner can add an assistant by its id. */
export function openrouterEngine(opts: {
  key: string
  model: string
  fetch?: Fetch
}): AnswerEngine {
  const fetch = opts.fetch ?? globalThis.fetch
  return {
    name: `openrouter:${opts.model}`,
    label: opts.model,
    async ask(prompt, signal) {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${opts.key}` },
        body: JSON.stringify({
          model: opts.model,
          plugins: [{ id: 'web' }],
          messages: [{ role: 'user', content: prompt }],
        }),
        signal,
      })
      if (!res.ok) return failed(`OpenRouter ${opts.model}`, res)
      const json = (await res.json()) as {
        choices?: {
          message?: { content?: string; annotations?: { url_citation?: { url?: string } }[] }
        }[]
      }
      const message = json.choices?.[0]?.message
      return {
        answer: message?.content ?? '',
        citations: unique((message?.annotations ?? []).flatMap((a) => a.url_citation?.url ?? [])),
      }
    },
  }
}

/**
 * The engines GEO tracking asks: ChatGPT on the subscription always, and each other one whose key is
 * set. `GEO_OPENROUTER_MODELS` lists OpenRouter models, one engine each.
 */
export function configuredEngines(env: NodeJS.ProcessEnv = process.env): AnswerEngine[] {
  const engines = [
    chatgptEngine({ model: (env.LLM_MODEL ?? 'openai-chatgpt/gpt-6.2-sol').split('/').pop()! }),
  ]
  if (env.GEMINI_API_KEY) {
    engines.push(
      geminiEngine({
        key: env.GEMINI_API_KEY,
        model: env.GEO_GEMINI_MODEL ?? 'gemini-flash-latest',
      }),
    )
  }
  if (env.PERPLEXITY_API_KEY) {
    engines.push(
      perplexityEngine({ key: env.PERPLEXITY_API_KEY, model: env.GEO_PERPLEXITY_MODEL ?? 'sonar' }),
    )
  }
  if (env.OPENROUTER_API_KEY) {
    for (const model of (env.GEO_OPENROUTER_MODELS ?? '').split(',')) {
      if (model.trim())
        engines.push(openrouterEngine({ key: env.OPENROUTER_API_KEY, model: model.trim() }))
    }
  }
  return engines
}
