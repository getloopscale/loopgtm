import { LoopMemAdapter, type FetchLike } from 'loopzero-memory-loopmem'

/**
 * A bot's memory in LoopMem, in the agent scope named by the bot's id. Two categories:
 * `instructions` are kept as the owner gave them and read before every turn; `notes` are what
 * LoopMem's extraction kept of the owner's messages, recalled by how well they match the question.
 * A nightly dream consolidates the notes (docs/adr and the always-on bots plan, item 3.4b).
 */

export const INSTRUCTIONS_CATEGORY = 'instructions'
export const NOTES_CATEGORY = 'notes'
/** The addresses of the stories a bot's routines already reported, one memory each. */
export const REPORTED_CATEGORY = 'reported'

/** At most this many reported addresses read: more than a week of daily reports. */
const REPORTED_READ = 200

/** At most this many notes recalled for one question. */
const NOTES_RECALLED = 5

/** At most this many standing instructions read before a turn. */
const INSTRUCTIONS_READ = 50

export type MemorySettings = { baseUrl: string; apiKey: string }

/** LoopMem is half configured: there is an address and no key, or the reverse. */
export class MemorySettingsError extends Error {
  override name = 'MemorySettingsError'
}

/**
 * Where LoopMem answers, from `LOOPMEM_URL` and `LOOPMEM_API_KEY`. Null when neither is set: the
 * bots then run without memory, as in development and in tests.
 */
export function memorySettings(env: NodeJS.ProcessEnv = process.env): MemorySettings | null {
  const baseUrl = env.LOOPMEM_URL?.trim().replace(/\/+$/, '')
  const apiKey = env.LOOPMEM_API_KEY?.trim()
  if (!baseUrl && !apiKey) return null
  if (!baseUrl) throw new MemorySettingsError('LOOPMEM_API_KEY is set but LOOPMEM_URL is not')
  if (!apiKey) {
    throw new MemorySettingsError(`LOOPMEM_URL is ${baseUrl} but LOOPMEM_API_KEY is not set`)
  }
  return { baseUrl, apiKey }
}

/** What a bot remembers before a turn. */
export type RememberedNotes = {
  instructions: string[]
  notes: string[]
  /** Addresses of the stories the bot already reported, which a routine leaves out. */
  reported: string[]
}

export const NOTHING_REMEMBERED: RememberedNotes = { instructions: [], notes: [], reported: [] }

/** One message the owner wrote to a bot, for LoopMem to keep what it says. */
export type OwnerMessage = { botId: string; messageId: string; text: string }

export interface BotMemory {
  /** The bot's standing instructions and the notes that match `query`. */
  read(botId: string, query: string): Promise<RememberedNotes>
  /** Queues an owner's message for extraction; the answer does not wait for it. */
  noteOwnerMessage(message: OwnerMessage): Promise<void>
  /** Keeps an instruction as it is; `replaces` names an earlier one, which stops being read. */
  rememberInstruction(
    botId: string,
    instruction: { text: string; replaces?: string },
  ): Promise<{ replaced: boolean }>
  /** Runs LoopMem's extraction on an owner's message, in the job the message was queued for. */
  extract(message: OwnerMessage): Promise<void>
  /** Keeps the addresses a routine's answer reported, each once. */
  noteReported(botId: string, urls: readonly string[]): Promise<void>
}

/** No memory: nothing is read, nothing is kept. */
export const NO_MEMORY: BotMemory = {
  read: async () => NOTHING_REMEMBERED,
  noteOwnerMessage: async () => {},
  rememberInstruction: async () => {
    throw new MemorySettingsError('The bots have no memory: LOOPMEM_URL is not set')
  },
  extract: async () => {},
  noteReported: async () => {},
}

export function loopmemBotMemory(
  settings: MemorySettings,
  deps: { enqueue: (message: OwnerMessage) => Promise<void>; fetch?: FetchLike },
): BotMemory {
  const store = new LoopMemAdapter({
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    scope: 'agent',
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
  })
  const instructionsOf = (botId: string) =>
    store.listScope(
      { agentId: botId },
      { category: INSTRUCTIONS_CATEGORY, limit: INSTRUCTIONS_READ },
    )
  return {
    async read(botId, query) {
      const [instructions, notes, reported] = await Promise.all([
        instructionsOf(botId),
        store.recall(query, { userId: botId, agentId: botId }, NOTES_RECALLED),
        store.listScope({ agentId: botId }, { category: REPORTED_CATEGORY, limit: REPORTED_READ }),
      ])
      const standing = instructions.map((m) => m.text)
      return {
        // Oldest first, so a later instruction reads as the one that came after.
        instructions: standing.reverse(),
        notes: notes
          .map((n) => n.content)
          .filter((n) => !standing.includes(n) && !reported.some((r) => r.text === n)),
        reported: reported.map((m) => m.text),
      }
    },
    noteOwnerMessage: (message) => deps.enqueue(message),
    async rememberInstruction(botId, { text, replaces }) {
      const earlier = replaces
        ? (await instructionsOf(botId)).find((m) => sameText(m.text, replaces))
        : undefined
      await store.remember({ agentId: botId }, text, { category: INSTRUCTIONS_CATEGORY })
      if (earlier) await store.forget(earlier.id)
      return { replaced: earlier !== undefined }
    },
    async extract(message) {
      await store.remember({ agentId: message.botId }, message.text, {
        category: NOTES_CATEGORY,
        infer: true,
        idempotencyKey: `owner-message:${message.messageId}`,
      })
    },
    async noteReported(botId, urls) {
      for (const url of new Set(urls)) {
        await store.remember({ agentId: botId }, url, {
          category: REPORTED_CATEGORY,
          idempotencyKey: `reported:${botId}:${url}`,
        })
      }
    },
  }
}

function sameText(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
  return norm(a) === norm(b)
}
