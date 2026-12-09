import type { HumanInTheLoopOptions } from 'loopzero-agents'
import { compileAgentDefinition, streamAgentUIMessages } from 'loopzero-agents'

/** The compiled bot a turn runs, as `compileAgentDefinition` gives it. */
export type CompiledBot = ReturnType<typeof compileAgentDefinition>

/** A gated call the run stopped at, to be answered by a person. */
export type DeferredCall = {
  approvalId: string
  toolUseId: string
  toolName: string
  input: Record<string, unknown>
  question: string
}

/** What one turn on the runtime gave: the answer's text, its usage, and a call left to approve. */
export type RuntimeTurn = {
  text: string
  /** How many tools the model called, deferred calls included. */
  toolCalls: number
  usage: {
    tokensInput: number
    tokensOutput: number
    tokens: number
    cost: number
    costUnknown?: true
  }
  deferred: DeferredCall | null
}

/** The run ended on an error chunk: the model or a tool failed the turn. */
export class RuntimeTurnError extends Error {
  constructor(
    readonly sessionId: string,
    message: string,
  ) {
    super(`bot turn ${sessionId} failed: ${message}`)
    this.name = 'RuntimeTurnError'
  }
}

/** The answer to a deferred call, given when the turn resumes. */
export type ToolDecision = { toolUseId: string; behavior: 'allow' | 'deny'; message?: string }

type Stream = typeof streamAgentUIMessages

type Chunk = { type: string; [key: string]: unknown }

const isChunk = (value: unknown): value is Chunk =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'type') === 'string'

/**
 * Runs one bot turn on LoopZero's agent runtime, the path the served agents take, and collects it.
 * A gated tool does not run: `onDefer` keeps the call where it can be answered later, the run ends,
 * and the turn reports it as `deferred`. A later call with `decisions` on the same session resumes
 * it: an allowed call runs with the input the model gave, a denied one answers the model with the
 * reason, and the model goes on to its answer. The session lives under `baseDir`, so a resume works
 * after a restart.
 */
export async function runOnRuntime(
  compiled: CompiledBot,
  apiKey: string,
  input: {
    sessionId: string
    message: string
    baseDir: string
    signal?: AbortSignal
    /** Called with each gated call before the run ends, to keep it; a throw blocks the call. */
    onDefer?: (call: DeferredCall) => Promise<void>
    decisions?: readonly ToolDecision[]
  },
  stream: Stream = streamAgentUIMessages,
): Promise<RuntimeTurn> {
  let deferred: DeferredCall | null = null
  const gated = compiled.hitl
  const hitl =
    gated && gated.size > 0
      ? {
          gated,
          onDefer: async (a: {
            approvalId: string
            toolUseId: string
            toolName: string
            input: Record<string, unknown>
            question?: string
          }) => {
            const call: DeferredCall = {
              approvalId: a.approvalId,
              toolUseId: a.toolUseId,
              toolName: a.toolName,
              input: a.input,
              question: a.question ?? questionOf(gated.get(a.toolName)),
            }
            await input.onDefer?.(call)
            deferred = call
          },
          // Every gated call is deferred; nobody waits in the process for an answer.
          awaitApproval: async () => false,
        }
      : undefined
  let text = ''
  let toolCalls = 0
  let metadata: Record<string, unknown> | undefined
  for await (const chunk of stream(compiled, apiKey, {
    sessionId: input.sessionId,
    message: input.message,
    baseDir: input.baseDir,
    ...(hitl ? { hitl } : {}),
    ...(input.decisions ? { toolDecisions: [...input.decisions] } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
    onError: describeError,
  })) {
    if (!isChunk(chunk)) continue
    if (chunk.type === 'text-delta' && typeof chunk.delta === 'string') text += chunk.delta
    else if (chunk.type === 'tool-input-available') toolCalls++
    else if (chunk.type === 'error') {
      throw new RuntimeTurnError(input.sessionId, describeError(chunk.errorText))
    } else if (chunk.type === 'finish' && typeof chunk.messageMetadata === 'object') {
      metadata = chunk.messageMetadata as Record<string, unknown>
    }
  }
  return { text: text.trim(), toolCalls, usage: usageOf(metadata), deferred }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return JSON.stringify(error) ?? 'unknown error'
}

function questionOf(options: HumanInTheLoopOptions | undefined): string {
  return options?.question ?? 'Allow this action?'
}

function usageOf(metadata: Record<string, unknown> | undefined): RuntimeTurn['usage'] {
  const usage = (metadata?.usage ?? {}) as Partial<Record<string, number>>
  const tokensInput = usage.inputTokens ?? 0
  const tokensOutput = usage.outputTokens ?? 0
  const cost = metadata?.cost
  return {
    tokensInput,
    tokensOutput,
    tokens: usage.totalTokens ?? tokensInput + tokensOutput,
    ...(typeof cost === 'number' ? { cost } : { cost: 0, costUnknown: true as const }),
  }
}
