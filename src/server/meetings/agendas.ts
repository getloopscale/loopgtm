/**
 * What each meeting is about: who leads it and who sits in, by stage, which numbers it reads in
 * which order, which of them each bot reads first, and the questions it answers. Stages, not
 * handles, so a renamed bot is still found.
 */
import type { MeetingAgenda } from '../../shared/meetings'
import type { BotStage } from '../bots/presets'
import type { PackOrigin } from './pack/sources'

export type AgendaTemplate = {
  key: MeetingAgenda
  /** What the meeting is about, as the bots read it. */
  title: string
  convener: BotStage
  invite: readonly BotStage[]
  /** The pack, in ref order: the first source is `q1`. */
  sources: readonly PackOrigin[]
  /** The refs, by number, each stage reads first in round 1. */
  domains: Partial<Record<BotStage, readonly number[]>>
  /** In English; the meeting answers them in the project's language. */
  questions: readonly string[]
  /** Past this many days, a source's numbers are stale and cannot be a baseline. */
  maxAgeDays: Partial<Record<string, number>>
}

export const AGENDAS: Record<MeetingAgenda, AgendaTemplate> = {
  'weekly-diagnosis': {
    key: 'weekly-diagnosis',
    title:
      'Weekly diagnosis: what moved, what is blind, and the one action that fixes the worst number',
    convener: 'measurement',
    invite: ['research', 'publishing'],
    sources: [
      { kind: 'overview' },
      { kind: 'metric', query: { metric: 'traffic', weeks: 4 } },
      { kind: 'metric', query: { metric: 'search', weeks: 4 } },
      { kind: 'metric', query: { metric: 'published', weeks: 4 } },
      { kind: 'metric', query: { metric: 'ai_citations' } },
      { kind: 'metric', query: { metric: 'audit_findings' } },
      { kind: 'queue' },
    ],
    domains: { measurement: [1, 2, 4], research: [3, 5, 6], publishing: [7, 4] },
    questions: [
      'Which number moved most in the last 7 days against the 7 before, and what explains it from the pack?',
      'Which area is blind (a missing source), and does it change the reading?',
      'What one action moves the worst number by its deadline?',
    ],
    maxAgeDays: { ai_citations: 14, audit_findings: 30 },
  },
  'search-and-ai': {
    key: 'search-and-ai',
    title:
      'Search and AI answers: where the site shows up in Google and in AI assistants, and how to climb',
    convener: 'research',
    invite: ['strategy', 'content'],
    sources: [
      { kind: 'overview' },
      { kind: 'metric', query: { metric: 'search', weeks: 8 } },
      { kind: 'metric', query: { metric: 'keyword_ranks', days: 28 } },
      { kind: 'metric', query: { metric: 'ai_citations' } },
      { kind: 'metric', query: { metric: 'ai_citations', by: 'prompt' } },
      { kind: 'metric', query: { metric: 'audit_findings' } },
    ],
    domains: { research: [2, 3, 6], strategy: [4, 5], content: [1, 3] },
    questions: [
      'Where does the site win and lose in Google: clicks, impressions, position and click rate?',
      'Which AI assistants cite the site, and for which prompts does it not appear?',
      'Which pages or topics would move the position or the citations most by the deadline?',
    ],
    maxAgeDays: { ai_citations: 14, audit_findings: 30 },
  },
}
