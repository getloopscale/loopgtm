/**
 * The model every agent runs on unless `LLM_MODEL` names another: the owner's ChatGPT subscription.
 * `gpt-6.2-sol` answered through it on 2026-12-03; `gpt-5.5` was refused with `model_unavailable`.
 */
export const DEFAULT_MODEL = 'openai-chatgpt/gpt-6.2-sol'

export const agentModel = (env: NodeJS.ProcessEnv = process.env) => env.LLM_MODEL ?? DEFAULT_MODEL
