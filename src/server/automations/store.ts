import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm'

import type { Database } from '../db'
import { automationRules, automationRuns } from '../db/schema'
import { AGENTS, checkAgentChannel } from './agents'
import { dueFire, validateSchedule } from './schedule'
import type { AgentTask, TaskContext } from './tasks'

/** Runs listed per automation in the interface. */
const RUNS_SHOWN = 20

/** Thrown for an automation the owner cannot save as asked. */
export class AutomationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AutomationError'
  }
}

export type AutomationInput = {
  projectId: string
  agent: string
  channel: string
  schedule: string | null
  timezone: string
  publishWithoutApproval?: boolean
  enabled?: boolean
}

/**
 * Creates or changes the automation of one agent and channel. A new schedule starts counting from
 * now, so saving never runs a fire time that passed before it existed.
 */
export async function saveAutomation(db: Database, input: AutomationInput, now = new Date()) {
  const problem =
    checkAgentChannel(input.agent, input.channel) ??
    (input.schedule ? validateSchedule(input.schedule, input.timezone) : null)
  if (problem) throw new AutomationError(problem)
  const values = {
    ...input,
    publishWithoutApproval: input.publishWithoutApproval ?? false,
    enabled: input.enabled ?? true,
    lastFiredAt: now,
  }
  const [row] = await db
    .insert(automationRules)
    .values(values)
    .onConflictDoUpdate({
      target: [automationRules.projectId, automationRules.agent, automationRules.channel],
      set: values,
    })
    .returning()
  return row!
}

/** The project's automations, each with its latest runs. */
export async function listAutomations(db: Database, projectId: string) {
  const rules = await db
    .select()
    .from(automationRules)
    .where(eq(automationRules.projectId, projectId))
    .orderBy(automationRules.agent, automationRules.channel)
  if (rules.length === 0) return []
  const runs = await db
    .select()
    .from(automationRuns)
    .where(
      inArray(
        automationRuns.ruleId,
        rules.map((r) => r.id),
      ),
    )
    .orderBy(desc(automationRuns.scheduledFor))
  return rules.map((rule) => ({
    ...rule,
    label: AGENTS[rule.agent]?.label ?? rule.agent,
    runs: runs.filter((r) => r.ruleId === rule.id).slice(0, RUNS_SHOWN),
  }))
}

/**
 * Creates a run for every enabled automation whose schedule fired since its last dispatch, and
 * queues it. The run is unique per automation and fire time, so two ticks never run it twice.
 */
export async function dispatchDue(
  db: Database,
  enqueue: (runId: string) => Promise<void> | void,
  now = new Date(),
) {
  const rules = await db
    .select()
    .from(automationRules)
    .where(and(eq(automationRules.enabled, true), isNotNull(automationRules.schedule)))
  for (const rule of rules) {
    const fire = dueFire(rule.schedule!, rule.timezone, rule.lastFiredAt ?? rule.createdAt, now)
    if (!fire) continue
    const [run] = await db
      .insert(automationRuns)
      .values({ ruleId: rule.id, scheduledFor: fire })
      .onConflictDoNothing()
      .returning()
    await db
      .update(automationRules)
      .set({ lastFiredAt: fire })
      .where(eq(automationRules.id, rule.id))
    if (run) await enqueue(run.id)
  }
}

/**
 * Runs one queued run and records its result. A failure is recorded, not thrown: an agent run calls
 * a model, and running it again is the owner's call.
 */
export async function runAutomation(
  db: Database,
  runId: string,
  ctx: Omit<TaskContext, 'db'>,
  tasks: Record<string, AgentTask> = Object.fromEntries(
    Object.entries(AGENTS).map(([name, spec]) => [name, spec.run]),
  ),
) {
  const [claimed] = await db
    .update(automationRuns)
    .set({ state: 'running', startedAt: new Date() })
    .where(and(eq(automationRuns.id, runId), eq(automationRuns.state, 'queued')))
    .returning()
  if (!claimed) return
  const [rule] = await db
    .select()
    .from(automationRules)
    .where(eq(automationRules.id, claimed.ruleId))
  const task = rule && tasks[rule.agent]
  try {
    if (!rule) throw new Error('The automation was deleted')
    if (!task) throw new Error(`There is no agent called "${rule.agent}"`)
    const result = await task(rule.projectId, { ...ctx, db })
    await db
      .update(automationRuns)
      .set({ state: 'done', result, finishedAt: new Date() })
      .where(eq(automationRuns.id, runId))
  } catch (error) {
    await db
      .update(automationRuns)
      .set({
        state: 'failed',
        error: error instanceof Error ? error.message : String(error),
        finishedAt: new Date(),
      })
      .where(eq(automationRuns.id, runId))
  }
}
