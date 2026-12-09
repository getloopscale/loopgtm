import { jobBackend } from '../db/job-backend'
import { loopmemBotMemory, memorySettings, NO_MEMORY, type BotMemory } from './bot-memory'

/** The job that runs LoopMem's extraction on one owner's message. */
export const REMEMBER_OWNER_MESSAGE_JOB = 'remember-owner-message'

let memory: BotMemory | undefined

/**
 * The bots' memory: LoopMem when `LOOPMEM_URL` is set, otherwise none. A half set configuration
 * throws on first use, so a deploy that forgot the key fails loudly instead of forgetting quietly.
 */
export function botMemory(): BotMemory {
  if (memory) return memory
  const settings = memorySettings()
  memory = settings
    ? loopmemBotMemory(settings, {
        enqueue: async (message) => {
          await jobBackend().enqueue({ name: REMEMBER_OWNER_MESSAGE_JOB, input: message })
        },
      })
    : NO_MEMORY
  return memory
}
