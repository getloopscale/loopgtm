import { Alert, Badge, Button, Input, Textarea } from '@getloopscale/ui'
import { Markdown } from 'loopzero-ui/markdown'
import {
  Bot,
  ExternalLink,
  Lightbulb,
  MessageSquareQuote,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react'
import { useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'

import { BRAVE_SUBMIT_URL } from '../../shared/brave'
import type {
  EngineView,
  GeoAnswerView,
  GeoProfileView,
  GeoPromptView,
  GeoView,
  ProjectView,
} from '../../shared/panel'
import { FixPullRequest } from '../components/FixPullRequest'
import { ProjectScope } from '../components/ProjectScope'
import { PageHeader, Quiet, READABLE, STACK, Stats, Surface } from '../components/ui/Surface'
import { patch, post, put } from '../lib/api'
import { useCopy } from '../lib/copy'
import { ACCOUNTS_DOC } from '../lib/docs'
import { dateTime, shortDateTime } from '../lib/format'
import { useResource } from '../lib/live'

/** How often GEO is read again: often while a round runs, rarely otherwise. */
export const FAST_MS = 5_000
export const SLOW_MS = 60_000
/** The longest a round is expected to take per question and assistant, before the page stops waiting. */
export const PER_ANSWER_MS = 120_000

/** The newest answer of one assistant to one question. */
export function latestAnswer(prompt: GeoPromptView, engine: string): GeoAnswerView | undefined {
  return prompt.answers.find((a) => a.engine === engine)
}

/**
 * The share of the latest answers that cite the site, over the questions asked every round and the
 * assistants asked now. An answer that failed says nothing about the site, so it is not counted.
 */
export function citationRate(view: GeoView): { cited: number; total: number } {
  let cited = 0
  let total = 0
  for (const prompt of view.prompts) {
    if (!prompt.enabled) continue
    for (const engine of view.engines) {
      const answer = latestAnswer(prompt, engine.name)
      if (!answer || answer.error || answer.domainCited === null) continue
      total += 1
      if (answer.domainCited) cited += 1
    }
  }
  return { cited, total }
}

/** How far a round asked at `askedAt` got: answers that came after it, of the ones expected. */
export function roundProgress(view: GeoView, askedAt: number) {
  const prompts = view.prompts.filter((p) => p.enabled)
  const expected = prompts.length * view.engines.length
  // A second of slack: the server's clock and this browser's are not the same clock.
  const answered = prompts
    .flatMap((p) => p.answers)
    .filter((a) => Date.parse(a.askedAt) >= askedAt - 1_000).length
  return { answered: Math.min(answered, expected), expected }
}

/** The most recent moment any question was answered. */
export function lastRound(view: GeoView): string | undefined {
  return view.prompts
    .flatMap((p) => p.answers.map((a) => a.askedAt))
    .sort()
    .at(-1)
}

/** A click on a link inside an answer opens it in a new tab, so reading a source does not leave the page. */
function openOutside(event: MouseEvent<HTMLElement>) {
  const anchor = (event.target as HTMLElement).closest('a')
  const href = anchor?.getAttribute('href')
  if (!href || !/^https?:\/\//i.test(href)) return
  event.preventDefault()
  window.open(href, '_blank', 'noopener,noreferrer')
}

/** A cited address without its scheme, so sources from one site still tell their pages apart. */
const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')

function Seal({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <Badge variant={ok ? 'success' : 'outline'} className="whitespace-nowrap normal-case">
      {ok ? yes : no}
    </Badge>
  )
}

/** One assistant's newest answer to a question: what it says about the site, and what to change. */
function EngineAnswer({
  engine,
  answer,
  projectId,
}: {
  engine: EngineView
  answer: GeoAnswerView | undefined
  projectId: string
}) {
  const { t, language } = useCopy()
  const g = t.geo
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-sm font-medium">
          <Bot aria-hidden className="size-3.5 text-muted-foreground" />
          {engine.label}
        </span>
        {answer ? (
          <span className="font-mono text-[11px] text-muted-foreground">
            {g.askedAt(dateTime(answer.askedAt, language))}
          </span>
        ) : null}
      </div>
      {!answer ? (
        <p className="text-sm text-muted-foreground">{g.notAsked}</p>
      ) : answer.error ? (
        <Alert intent="destructive" title={g.failedAnswer} description={answer.error} />
      ) : (
        <>
          <ul className="flex flex-wrap gap-1.5" aria-label={engine.label}>
            <li>
              <Seal ok={answer.domainCited === true} yes={g.cited} no={g.notCited} />
            </li>
            <li>
              <Seal ok={answer.brandMentioned === true} yes={g.mentioned} no={g.notMentioned} />
            </li>
            {answer.competitorsCited.length > 0 ? (
              <li>
                <Badge variant="warning" className="normal-case">
                  {g.competitorsCited(answer.competitorsCited.join(', '))}
                </Badge>
              </li>
            ) : null}
            {answer.competitorsMentioned.length > 0 ? (
              <li>
                <Badge variant="outline" className="normal-case">
                  {g.competitorsMentioned(answer.competitorsMentioned.join(', '))}
                </Badge>
              </li>
            ) : null}
            {answer.otherDomains.length > 0 ? (
              <li>
                <Badge
                  variant="outline"
                  className="normal-case"
                  title={answer.otherDomains.join(', ')}
                >
                  {g.otherDomains(answer.otherDomains.length)}
                </Badge>
              </li>
            ) : null}
          </ul>
          {answer.domainCited === false && answer.fix ? (
            <div className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
              <p className="mb-1 flex items-center gap-1.5 font-medium">
                <Lightbulb aria-hidden className="size-3.5" />
                {g.fixTitle}
              </p>
              <p className="whitespace-pre-wrap break-words">{answer.fix}</p>
              <div className="mt-2">
                <FixPullRequest
                  projectId={projectId}
                  source="geo"
                  sourceId={answer.id}
                  pullRequestUrl={answer.pullRequestUrl}
                />
              </div>
            </div>
          ) : null}
          <details className="group rounded-md border border-border">
            <summary className="cursor-pointer px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">
              {g.showAnswer}
            </summary>
            <div className="space-y-3 border-t border-border px-3 py-2">
              {answer.answer ? (
                <Markdown source={answer.answer} onClick={openOutside} className="text-sm" />
              ) : null}
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  {g.sources}
                </p>
                {answer.citations.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{g.noSources}</p>
                ) : (
                  <ol className="list-decimal space-y-0.5 pl-5 text-sm">
                    {answer.citations.map((url) => (
                      <li key={url} className="break-all">
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          className="underline-offset-2 hover:underline"
                        >
                          {shortUrl(url)}
                        </a>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </details>
        </>
      )}
    </div>
  )
}

/** The rounds of one assistant on one question, oldest first: cited, not cited, or failed. */
function Timeline({ engine, answers }: { engine: EngineView; answers: GeoAnswerView[] }) {
  const { t, language } = useCopy()
  const g = t.geo
  const rounds = answers.filter((a) => a.engine === engine.name).reverse()
  if (rounds.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-[11px] text-muted-foreground">
        {g.history} · {engine.label}
      </span>
      <ol
        className="flex flex-wrap items-center gap-1"
        aria-label={`${g.history}: ${engine.label}`}
      >
        {rounds.map((a) => {
          const state = a.error ? g.failedAnswer : a.domainCited ? g.cited : g.notCited
          const label = g.historyPoint(dateTime(a.askedAt, language), state)
          return (
            <li
              key={a.id}
              title={label}
              aria-label={label}
              className={`size-3 rounded-full border ${a.error ? 'border-destructive bg-transparent' : a.domainCited ? 'border-success bg-success' : 'border-muted-foreground/60 bg-muted'}`}
            />
          )
        })}
      </ol>
    </div>
  )
}

function PromptCard({
  prompt,
  engines,
  onChange,
  projectId,
}: {
  prompt: GeoPromptView
  engines: EngineView[]
  projectId: string
  onChange: (id: string, change: { enabled: boolean } | { delete: true }) => Promise<void>
}) {
  const { t } = useCopy()
  const g = t.geo
  const [error, setError] = useState<string | null>(null)
  async function change(body: { enabled: boolean } | { delete: true }) {
    setError(null)
    try {
      await onChange(prompt.id, body)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <li aria-label={prompt.prompt} className="space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className={`min-w-0 flex-1 text-sm font-medium ${READABLE}`}>{prompt.prompt}</p>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          <Badge variant={prompt.enabled ? 'primary' : 'outline'} className="normal-case">
            {prompt.enabled ? g.on : g.off}
          </Badge>
          <Button size="sm" variant="ghost" onClick={() => change({ enabled: !prompt.enabled })}>
            {prompt.enabled ? g.pause : g.resume}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={g.remove}
            title={g.remove}
            onClick={() => {
              if (window.confirm(g.removeConfirm)) void change({ delete: true })
            }}
          >
            <Trash2 aria-hidden className="size-4" />
          </Button>
        </div>
      </div>
      {error ? <Alert intent="destructive" title={g.changeError} description={error} /> : null}
      {engines.map((engine) => (
        <div key={engine.name} className="space-y-2">
          <EngineAnswer
            engine={engine}
            answer={latestAnswer(prompt, engine.name)}
            projectId={projectId}
          />
          <Timeline engine={engine} answers={prompt.answers} />
        </div>
      ))}
    </li>
  )
}

function AddPrompts({
  onAdd,
  onSuggest,
}: {
  onAdd: (prompts: string[]) => Promise<void>
  onSuggest: () => Promise<string[]>
}) {
  const { t } = useCopy()
  const g = t.geo
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const [suggestError, setSuggestError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  async function add(prompts: string[], after: () => void) {
    setBusy(true)
    setError(null)
    try {
      await onAdd(prompts)
      after()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function suggest() {
    setSuggesting(true)
    setSuggestError(null)
    try {
      setSuggestions(await onSuggest())
      setChosen(new Set())
    } catch (e) {
      setSuggestError(e instanceof Error ? e.message : String(e))
    } finally {
      setSuggesting(false)
    }
  }

  return (
    <Surface title={g.add} icon={Plus} padded>
      <form
        className="space-y-2"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void add(lines, () => setText(''))
        }}
      >
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">{g.addLabel}</span>
          <Textarea
            rows={3}
            value={text}
            placeholder={g.addPlaceholder}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={busy || lines.length === 0}>
            {g.addButton}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={suggesting}
            onClick={suggest}
          >
            <Sparkles aria-hidden className="size-4" />
            {g.suggest}
          </Button>
        </div>
      </form>
      {error ? <Alert intent="destructive" title={g.addError} description={error} /> : null}
      {suggesting ? (
        <p role="status" className="text-sm text-muted-foreground">
          {g.suggesting}
        </p>
      ) : null}
      {suggestError ? (
        <Alert intent="warning" title={g.suggestError} description={suggestError} />
      ) : null}
      {suggestions.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{g.suggestions}</legend>
          {suggestions.map((s) => (
            <label key={s} className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={chosen.has(s)}
                onChange={(e) => {
                  const next = new Set(chosen)
                  if (e.target.checked) next.add(s)
                  else next.delete(s)
                  setChosen(next)
                }}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span>{s}</span>
            </label>
          ))}
          <Button
            size="sm"
            disabled={busy || chosen.size === 0}
            onClick={() =>
              void add([...chosen], () => {
                setSuggestions(suggestions.filter((s) => !chosen.has(s)))
                setChosen(new Set())
              })
            }
          >
            {g.addChosen(chosen.size)}
          </Button>
        </fieldset>
      ) : null}
    </Surface>
  )
}

type Competitor = { name: string; domain: string }

function Brand({
  profile,
  onSave,
}: {
  profile: GeoProfileView | null
  onSave: (profile: { brandTerms: string[]; competitors: Competitor[] }) => Promise<void>
}) {
  const { t } = useCopy()
  const g = t.geo
  const [editing, setEditing] = useState(false)
  const [terms, setTerms] = useState('')
  const [competitors, setCompetitors] = useState<Competitor[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function open() {
    setTerms((profile?.brandTerms ?? []).join('\n'))
    setCompetitors(profile?.competitors.map((c) => ({ ...c })) ?? [])
    setError(null)
    setEditing(true)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await onSave({
        brandTerms: terms
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        competitors: competitors
          .map((c) => ({ name: c.name.trim(), domain: c.domain.trim() }))
          .filter((c) => c.name || c.domain),
      })
      setEditing(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Surface
      title={g.profile}
      icon={Tag}
      action={
        editing ? null : (
          <Button size="sm" variant="ghost" onClick={open}>
            {g.editProfile}
          </Button>
        )
      }
      padded
    >
      {editing ? (
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1">
            <label className="block space-y-1 text-sm">
              <span className="text-muted-foreground">{g.brandTerms}</span>
              <Textarea
                rows={3}
                value={terms}
                onChange={(e) => setTerms(e.target.value)}
                aria-describedby="geo-brand-terms-hint"
              />
            </label>
            <p id="geo-brand-terms-hint" className="text-xs text-muted-foreground">
              {g.brandTermsHint}
            </p>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm text-muted-foreground">{g.competitors}</legend>
            {competitors.map((c, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input
                  aria-label={g.competitorName}
                  placeholder={g.competitorName}
                  value={c.name}
                  onChange={(e) =>
                    setCompetitors(
                      competitors.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                    )
                  }
                />
                <Input
                  aria-label={g.competitorDomain}
                  placeholder={g.competitorDomain}
                  value={c.domain}
                  onChange={(e) =>
                    setCompetitors(
                      competitors.map((x, j) => (j === i ? { ...x, domain: e.target.value } : x)),
                    )
                  }
                  className="font-mono"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={g.removeCompetitor(c.name)}
                  onClick={() => setCompetitors(competitors.filter((_, j) => j !== i))}
                >
                  <Trash2 aria-hidden className="size-4" />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setCompetitors([...competitors, { name: '', domain: '' }])}
            >
              <Plus aria-hidden className="size-4" />
              {g.addCompetitor}
            </Button>
          </fieldset>
          {error ? <Alert intent="destructive" title={g.saveError} description={error} /> : null}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {g.save}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
              {g.cancel}
            </Button>
          </div>
        </form>
      ) : !profile ? (
        <p className="text-sm text-muted-foreground">{g.profileNone}</p>
      ) : (
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="text-muted-foreground">{g.brandTerms}</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {profile.brandTerms.map((term) => (
                <Badge key={term} variant="outline" className="normal-case">
                  {term}
                </Badge>
              ))}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{g.competitors}</dt>
            <dd>
              <ul className="mt-1 divide-y divide-border">
                {profile.competitors.map((c) => (
                  <li key={`${c.name}:${c.domain}`} className="flex justify-between gap-3 py-1">
                    <span className="truncate">{c.name}</span>
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {c.domain}
                    </span>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>
      )}
    </Surface>
  )
}

function ProjectGeo({ project, choice }: { project: ProjectView; choice: ReactNode }) {
  const { t, language } = useCopy()
  const g = t.geo
  const path = `/api/projects/${project.id}/geo`
  const [askedAt, setAskedAt] = useState<number | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const view = useResource<GeoView>(path, { everyMs: askedAt !== null ? FAST_MS : SLOW_MS })
  const data = view.data
  const progress = data && askedAt !== null ? roundProgress(data, askedAt) : null
  const waiting =
    progress !== null &&
    askedAt !== null &&
    progress.answered < progress.expected &&
    now - askedAt < Math.max(1, progress.expected) * PER_ANSWER_MS

  useEffect(() => {
    if (askedAt === null) return
    const timer = setInterval(() => setNow(Date.now()), FAST_MS)
    return () => clearInterval(timer)
  }, [askedAt])
  useEffect(() => {
    if (askedAt !== null && progress && !waiting) setAskedAt(null)
  }, [askedAt, progress, waiting])

  async function run() {
    setRunError(null)
    try {
      await post(`${path}/run`)
      const at = Date.now()
      setAskedAt(at)
      setNow(at)
    } catch (e) {
      setRunError(e instanceof Error ? e.message : String(e))
    }
  }

  async function changePrompt(id: string, change: { enabled: boolean } | { delete: true }) {
    try {
      await patch(`${path}/${id}`, change)
    } finally {
      await view.refresh()
    }
  }

  if (!data) {
    return view.error ? (
      <Alert intent="destructive" title={g.loadError} description={view.error} />
    ) : (
      <Surface label={g.prompts}>
        <Quiet role="status">{g.loading}</Quiet>
      </Surface>
    )
  }

  const rate = citationRate(data)
  const tracked = data.prompts.filter((p) => p.enabled).length
  const last = lastRound(data)
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>{choice}</div>
        <Button size="sm" onClick={run} disabled={waiting || tracked === 0}>
          <MessageSquareQuote aria-hidden className="size-4" />
          {g.run}
        </Button>
      </div>
      {runError ? <Alert intent="destructive" title={g.runError} description={runError} /> : null}
      {waiting && progress ? (
        <Alert
          intent="info"
          title={g.queued}
          description={g.progress(progress.answered, progress.expected)}
        />
      ) : null}
      {view.error ? (
        <Alert intent="destructive" title={g.loadError} description={view.error} />
      ) : null}
      <Surface label={g.rate}>
        <Stats
          label={g.rate}
          items={[
            {
              label: g.rate,
              value: rate.total === 0 ? '·' : `${Math.round((rate.cited / rate.total) * 100)}%`,
              note: rate.total === 0 ? g.noRate : g.rateNote(rate.cited, rate.total),
            },
            { label: g.tracked, value: tracked },
            {
              label: g.assistants,
              value: data.engines.length,
              note: data.engines.map((e) => e.label).join(', '),
            },
            { label: g.lastRound, value: last ? shortDateTime(last, language) : '·' },
          ]}
        />
      </Surface>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className={STACK}>
          <Surface title={g.prompts} icon={MessageSquareQuote} count={data.prompts.length}>
            {data.prompts.length === 0 ? (
              <Quiet>{g.noPrompts}</Quiet>
            ) : (
              <ul className="divide-y divide-border">
                {data.prompts.map((prompt) => (
                  <PromptCard
                    key={prompt.id}
                    prompt={prompt}
                    engines={data.engines}
                    onChange={changePrompt}
                    projectId={project.id}
                  />
                ))}
              </ul>
            )}
          </Surface>
          <AddPrompts
            onAdd={async (prompts) => {
              try {
                await post(path, { prompts })
              } finally {
                await view.refresh()
              }
            }}
            onSuggest={async () => (await post<{ prompts: string[] }>(`${path}/suggest`)).prompts}
          />
        </div>
        <div className={STACK}>
          <Surface title={g.enginesTitle} icon={Bot} count={data.engines.length} padded>
            <ul className="flex flex-wrap gap-1.5">
              {data.engines.map((engine) => (
                <li key={engine.name}>
                  <Badge variant="success" className="normal-case">
                    {engine.label}
                  </Badge>
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">{g.enginesMore}</p>
            <a
              href={ACCOUNTS_DOC.geoAssistants}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm underline underline-offset-2"
            >
              {g.enginesHowTo} ({t.docs.accounts})
              <ExternalLink aria-hidden className="size-3" />
            </a>
          </Surface>
          <Surface title={g.braveTitle} icon={Search} padded>
            <p className="text-sm text-muted-foreground">{g.braveNote}</p>
            <a
              href={BRAVE_SUBMIT_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm underline underline-offset-2"
            >
              {g.braveOpen}
              <ExternalLink aria-hidden className="size-3" />
            </a>
          </Surface>
          <Brand
            profile={data.profile}
            onSave={async (profile) => {
              try {
                await put(path, profile)
              } finally {
                await view.refresh()
              }
            }}
          />
        </div>
      </div>
    </>
  )
}

/** Whether AI assistants cite the site when buyers ask them, question by question and round by round. */
export default function GeoPage() {
  const { t } = useCopy()
  return (
    <div className={STACK}>
      <PageHeader title={t.geo.heading} lede={t.geo.lede} />
      <ProjectScope label={t.geo.prompts} empty={t.geo.noProject}>
        {({ project, choice }) => <ProjectGeo key={project.id} project={project} choice={choice} />}
      </ProjectScope>
    </div>
  )
}
