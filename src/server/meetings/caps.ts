/**
 * The limits of the meeting room. A meeting calls a model once per bot per round, so these bound
 * what one costs and how often one may run.
 */

/** Owner meetings per project and UTC day (the panel, the chat, the owner in a group). */
export const OWNER_MEETINGS_PER_DAY = 10
/** Meetings a bot calls on its own, per project and UTC day. */
export const BOT_MEETINGS_PER_DAY = 2

/** Cards one meeting files; the actions below them are held. */
export const MAX_CARDS_PER_MEETING = 3

/** Meeting cards waiting in a project's queue at most; a new meeting's actions past it are held. */
export const MAX_WAITING_MEETING_CARDS = 6
/** Days a meeting card waits before it is skipped: by then its numbers are a week old. */
export const CARD_TTL_DAYS = 7

/** A meeting that has not moved for this long stopped, most likely with the server under it. */
export const STALE_AFTER_MS = 30 * 60_000

/** Model calls the synthesis keeps for itself: its attempt and its one retry. */
export const SYNTHESIS_CALLS = 2
/**
 * Spare calls for the turns of rounds 1 to 3 that must run again: a provider too busy, or an empty
 * answer. A retry takes only from these, never from a turn that has not had its first call yet.
 */
export const RETRY_CALLS = 2
/** The most calls a meeting may make, whatever its size. */
export const MAX_CALL_BUDGET = 17

/** One call per bot in each of rounds 1 to 3, the synthesis's two, and the spare calls. */
export function callBudget(participants: number): number {
  return Math.min(participants * 3 + SYNTHESIS_CALLS + RETRY_CALLS, MAX_CALL_BUDGET)
}

/** The longest one model call of a meeting may take. */
export const TURN_TIMEOUT_MS = 120_000
/** USD ceiling of one call, and the model rounds it may take to submit a valid answer. */
export const CALL_BUDGET_USD = 0.5
export const CALL_MAX_ITERATIONS = 4

/**
 * The waits before a turn runs again when its provider was too busy (overloaded, HTTP 503). A real
 * meeting met this on the ChatGPT provider with three turns at once. Each try takes a call.
 */
export const BUSY_RETRY_DELAYS_MS: readonly number[] = [5_000, 20_000]

/**
 * Questions the owner may ask the bots by @handle in one meeting. Each answer is one model call,
 * counted apart from `call_budget`, so asking never takes a call from the rounds.
 */
export const MAX_OWNER_QUESTIONS = 3
/** Messages the owner may write in one meeting; every later prompt carries them all. */
export const MAX_OWNER_MESSAGES = 30
