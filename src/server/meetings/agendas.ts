/**
 * What each meeting is about: who leads it and who sits in, by stage, which numbers it reads in
 * which order, which of them each bot reads first, and the questions it answers. Stages, not
 * handles, so a renamed bot is still found.
 */
import type { MeetingAgenda } from '../../shared/meetings'
import type { BotStage } from '../bots/presets'
import type { DocumentKind } from '../strategy/kinds'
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
  /** Strategy documents every bot reads as context; they are never cited. */
  documents?: readonly DocumentKind[]
  /** List what was published in this many days with no metrics, under the pack's missing. */
  unmeasuredDays?: number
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
  'content-brainstorm': {
    key: 'content-brainstorm',
    title:
      'Content brainstorm: what to publish next, from what worked, what the market talks about and the content plan',
    convener: 'strategy',
    invite: ['trends', 'content', 'visual'],
    sources: [
      { kind: 'metric', query: { metric: 'published', weeks: 8 } },
      { kind: 'metric', query: { metric: 'post_performance' } },
      { kind: 'metric', query: { metric: 'traffic', weeks: 8 } },
      { kind: 'news' },
    ],
    // Pixel has no number of its own: videos and the brand kit are not measured.
    domains: { strategy: [1, 3], trends: [4], content: [2, 1], visual: [2, 1] },
    questions: [
      'Which published pieces and channels brought the most, and which brought nothing?',
      'Which story of the week is worth a piece of ours, and in what format?',
      'What should the team publish next, how often, and which number should it move?',
    ],
    maxAgeDays: {},
    documents: ['content-strategy'],
  },
  'published-review': {
    key: 'published-review',
    title: 'Published review: what went out in the last 4 weeks and what it brought',
    convener: 'measurement',
    // Compass fills the table: the brief names only Gauge and Quill.
    invite: ['content', 'strategy'],
    sources: [
      { kind: 'metric', query: { metric: 'published', weeks: 4 } },
      { kind: 'metric', query: { metric: 'post_performance' } },
      { kind: 'metric', query: { metric: 'signups_by_source', weeks: 4 } },
      { kind: 'metric', query: { metric: 'clicks_by_channel', weeks: 4 } },
      { kind: 'metric', query: { metric: 'traffic', weeks: 4 } },
    ],
    domains: { measurement: [4, 3], content: [2, 1], strategy: [1, 3] },
    questions: [
      'What went out in the last 4 weeks, on which channels, and what did each bring?',
      'Which pieces cannot be judged because they have no metrics, and does that change the reading?',
      'What should the team repeat, and what should it stop?',
    ],
    maxAgeDays: {},
    unmeasuredDays: 28,
  },
  launch: {
    key: 'launch',
    title: 'Launch: how the team announces what the owner launches, and what it should bring',
    convener: 'strategy',
    invite: ['content', 'visual', 'publishing'],
    sources: [
      { kind: 'metric', query: { metric: 'traffic', weeks: 4 } },
      { kind: 'metric', query: { metric: 'signups_by_source', weeks: 4 } },
      { kind: 'metric', query: { metric: 'clicks_by_channel', weeks: 4 } },
      { kind: 'metric', query: { metric: 'published', weeks: 4 } },
      { kind: 'metric', query: { metric: 'post_performance' } },
      { kind: 'metric', query: { metric: 'ai_citations' } },
      { kind: 'queue' },
    ],
    domains: { strategy: [1, 2], content: [4, 3], visual: [4, 3], publishing: [6, 3] },
    questions: [
      'What do visits and sign ups look like before the launch, the baseline the launch is judged against?',
      'Which channels and formats carried the most so far, and what goes out on launch day?',
      'What is already scheduled, and what is missing before the launch?',
    ],
    maxAgeDays: { ai_citations: 14 },
  },
  competition: {
    key: 'competition',
    title: 'Competition: who the AI assistants cite instead of the site, and how to take the place',
    convener: 'strategy',
    // Atlas fills the table: the brief names only Compass and Scout.
    invite: ['trends', 'research'],
    sources: [
      { kind: 'competitors' },
      { kind: 'metric', query: { metric: 'ai_citations' } },
      { kind: 'news', aboutCompetitors: true },
    ],
    domains: { strategy: [1, 2], trends: [3, 1], research: [2, 1] },
    questions: [
      'Which competitors do the AI assistants cite or name, and how often against the site?',
      'What did the competitors do this week that the news shows?',
      'What one thing would make the assistants cite the site where they cite a competitor now?',
    ],
    maxAgeDays: { competitors: 14, ai_citations: 14 },
    documents: ['competitors'],
  },
}
