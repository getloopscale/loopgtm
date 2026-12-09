import { z } from 'zod'

import type { Bot } from '../bots/store'
import { runForResult } from '../models/run'
import { CHAT_PLATFORMS, type ChatPlatform } from './request'

/** A teammate the router can pick: its handle and what it does. */
export type Teammate = Pick<Bot, 'handle' | 'name' | 'role'>

/** The router's instructions: pick the one teammate whose job the request is. */
export function routerPrompt(platform: ChatPlatform, team: readonly Teammate[]): string {
  return [
    `You route a request from a ${CHAT_PLATFORMS[platform]} group to one teammate of a marketing team.`,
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
  constructor(projectId: string, platform: ChatPlatform) {
    super(`Project ${projectId} has no teammate turned on to answer in ${CHAT_PLATFORMS[platform]}`)
    this.name = 'NoTeammateError'
  }
}

/**
 * Picks the teammate a request is for, with one short model call booked to the project under
 * `<platform>-router`. A team of one needs no call.
 */
export async function chooseTeammate(
  input: {
    platform: ChatPlatform
    projectId: string
    text: string
    team: readonly Teammate[]
    signal?: AbortSignal
  },
  run: typeof runForResult = runForResult,
): Promise<string> {
  if (input.team.length === 0) throw new NoTeammateError(input.projectId, input.platform)
  if (input.team.length === 1) return input.team[0]!.handle
  const { result } = await run({
    name: `${input.platform}-router`,
    system: routerPrompt(input.platform, input.team),
    message: input.text,
    schema: routerSchema(input.team),
    ledger: { agent: `${input.platform}-router`, projectId: input.projectId },
    budgetUsd: 0.2,
    maxIterations: 3,
    signal: input.signal,
  })
  return result.handle
}
