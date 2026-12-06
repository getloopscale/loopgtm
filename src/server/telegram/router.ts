import { z } from 'zod'

import type { Bot } from '../bots/store'
import { runForResult } from '../models/run'

/** A teammate the router can pick: its handle and what it does. */
export type Teammate = Pick<Bot, 'handle' | 'name' | 'role'>

/** The router's instructions: pick the one teammate whose job the request is. */
export function routerPrompt(team: readonly Teammate[]): string {
  return [
    'You route a request from a Telegram group to one teammate of a marketing team.',
    'Pick the teammate whose job the request is. When two fit, pick the one who would do the work, not the one who would talk about it.',
    'The team:',
    ...team.map((t) => `- @${t.handle} (${t.name}): ${t.role}`),
  ].join('\n')
}

/** The answer the router must submit: one handle of the team. */
export function routerSchema(team: readonly Teammate[]) {
  const handles = team.map((t) => t.handle)
  return z.object({
    handle: z
      .string()
      .refine((h) => handles.includes(h), { message: `must be one of: ${handles.join(', ')}` }),
  })
}

/** Raised when there is nobody to route a request to. */
export class NoTeammateError extends Error {
  constructor(projectId: string) {
    super(`Project ${projectId} has no teammate turned on to answer in Telegram`)
    this.name = 'NoTeammateError'
  }
}

/**
 * Picks the teammate a request is for, with one short model call booked to the project. A team of
 * one needs no call.
 */
export async function chooseTeammate(
  input: { projectId: string; text: string; team: readonly Teammate[]; signal?: AbortSignal },
  run: typeof runForResult = runForResult,
): Promise<string> {
  if (input.team.length === 0) throw new NoTeammateError(input.projectId)
  if (input.team.length === 1) return input.team[0]!.handle
  const { result } = await run({
    name: 'telegram-router',
    system: routerPrompt(input.team),
    message: input.text,
    schema: routerSchema(input.team),
    ledger: { agent: 'telegram-router', projectId: input.projectId },
    budgetUsd: 0.2,
    maxIterations: 3,
    signal: input.signal,
  })
  return result.handle
}
