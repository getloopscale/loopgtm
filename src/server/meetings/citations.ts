/**
 * The checks every meeting turn passes before it is stored, run inside the round schemas so the
 * model reads each refusal and fixes its own submission. They reuse the analyst's token grammar,
 * lookup and typed number check; what meetings add is that every statement cites at least one
 * fact, and that a baseline is a trackable fact with its own value.
 */
import { formatValue } from '../../shared/analysis'
import {
  resolveAnswer,
  unsupportedNumbers,
  type CitationBench,
  type Citation,
} from '../analysis/citations'
import { packBench } from './pack/build'
import type { PackEntry, PackFact } from './pack/facts'

/** Fact ids a refusal lists, so the message stays readable. */
const IDS_LISTED = 15

/** The largest target, as a multiple of a baseline above 0: past it, a target is not a plan. */
export const MAX_TARGET_RATIO = 3

/** How far a typed baseline may be from its fact, as a share of the fact: rounding, not a guess. */
const BASELINE_TOLERANCE = 0.005

export class MeetingValidator {
  readonly bench: CitationBench
  readonly language: string
  private readonly facts: Map<string, PackFact>
  private readonly entries: readonly PackEntry[]
  private readonly known: string
  private readonly factValues: string
  private readonly input: ConstructorParameters<typeof MeetingValidator>[0]

  constructor(input: {
    entries: readonly PackEntry[]
    facts: readonly PackFact[]
    /** Text whose numbers have a source: the agenda's questions and the owner's context. */
    known: string
    language: string
  }) {
    this.input = input
    this.bench = packBench(input.entries)
    this.entries = input.entries
    this.language = input.language
    this.facts = new Map(input.facts.map((f) => [f.id, f]))
    this.known = input.known
    // A number typed as a fact holds it passes, as in the analyst, in either way of writing it.
    this.factValues = input.facts
      .map((f) =>
        [
          f.value,
          formatValue(f.value, f.unit, 'en', f.signed),
          formatValue(f.value, f.unit, 'pt-BR', f.signed),
        ].join(' '),
      )
      .join('\n')
  }

  /**
   * The same checks, where the numbers of `text` may also be written: what the owner said in the
   * meeting. They are never facts, so they never become a citation or a baseline.
   */
  withKnown(text: string): MeetingValidator {
    if (!text) return this
    return new MeetingValidator({ ...this.input, known: `${this.input.known}\n${text}` })
  }

  /** How the result behind a ref is read again. */
  originOf(ref: string) {
    return this.entries.find((e) => e.ref === ref)?.origin
  }

  fact(id: string): PackFact | undefined {
    return this.facts.get(id)
  }

  /** The ids a baseline may name, trackable ones only. */
  trackableIds(): string[] {
    return [...this.facts.values()].filter((f) => f.trackable).map((f) => f.id)
  }

  private listed(ids: readonly string[]): string {
    const shown = ids.slice(0, IDS_LISTED).join(', ')
    return ids.length > IDS_LISTED ? `${shown}, ...` : shown || 'none'
  }

  private example(): string {
    return `[[${this.trackableIds()[0] ?? this.facts.keys().next().value ?? 'q1.last.visits'}]]`
  }

  /** The values a text cites, in order. */
  citations(template: string): Citation[] {
    return resolveAnswer(template, this.bench, this.language).citations
  }

  /**
   * What is wrong with one prose field: a token the pack does not hold, a number typed that no fact
   * holds, or fewer than `minCites` facts cited.
   */
  proseIssues(template: string, minCites = 1): string[] {
    const issues: string[] = []
    const resolved = resolveAnswer(template, this.bench, this.language)
    const all = [...this.facts.keys()]
    const preferred = [
      ...this.trackableIds(),
      ...all.filter((id) => !this.facts.get(id)?.trackable),
    ]
    for (const token of resolved.unknownTokens) {
      issues.push(`${token} is not in the pack. Facts: ${this.listed(preferred)}.`)
    }
    const typed = unsupportedNumbers(template, {
      question: this.known,
      toolOutputs: [this.factValues],
    })
    for (const n of typed) {
      issues.push(
        `types ${n}, which no fact holds: write the fact's token, such as ${this.example()}.`,
      )
    }
    if (resolved.citations.length < minCites) {
      issues.push(`cites no fact: cite at least one, such as ${this.example()}.`)
    }
    return issues
  }

  /** What is wrong with a baseline: an unknown or untrackable fact, or a value that is not its own. */
  baselineIssues(baseline: { fact: string; value: number }): string[] {
    const fact = this.facts.get(baseline.fact)
    const trackable = `Trackable facts: ${this.listed(this.trackableIds())}.`
    if (!fact) return [`${baseline.fact} is not in the pack. ${trackable}`]
    if (!fact.trackable) {
      const why = fact.stale
        ? 'its source is stale'
        : /^\d+$/.test(fact.at)
          ? 'it is a single row, a period that has passed'
          : 'it is not a latest value that can be read again'
      return [`${fact.id} cannot be a baseline: ${why}. ${trackable}`]
    }
    const written = (v: number) => formatValue(v, fact.unit, this.language, fact.signed)
    const close =
      written(baseline.value) === written(fact.value) ||
      (fact.value !== 0 &&
        Math.abs(baseline.value - fact.value) <= Math.abs(fact.value) * BASELINE_TOLERANCE)
    if (!close) {
      return [`baseline ${fact.id} is ${fact.value}, not ${baseline.value}.`]
    }
    return []
  }

  /** What is wrong with a target for a baseline fact: none, the same, the wrong way or too far. */
  targetIssues(target: number, factId: string): string[] {
    const fact = this.facts.get(factId)
    if (!fact) return []
    if (!Number.isFinite(target)) return ['the target must be a number.']
    if (target === fact.value) {
      return [`the target equals the baseline ${fact.value}: name the value to reach.`]
    }
    if (fact.lowerIsBetter ? target > fact.value : target < fact.value) {
      return [
        `the target ${target} is worse than the baseline ${fact.value}: for ${fact.label} ${
          fact.lowerIsBetter ? 'lower is better' : 'higher is better'
        }.`,
      ]
    }
    if (!fact.lowerIsBetter && fact.value > 0 && target > MAX_TARGET_RATIO * fact.value) {
      return [
        `the target ${target} is more than ${MAX_TARGET_RATIO} times the baseline ${fact.value}: name a value that can be reached by the deadline.`,
      ]
    }
    return []
  }
}
