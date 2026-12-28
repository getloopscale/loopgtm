import { cardVideo } from '../../shared/card-media'
import { Alert, Button, Input, Table, Textarea } from '@getloopscale/ui'
import { MetaLine } from 'loopzero-ui/meta-line'
import { Markdown } from 'loopzero-ui/markdown'
import { CheckCheck, ExternalLink, Inbox, TriangleAlert } from 'lucide-react'
import { Fragment, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'

import { BRAND_CHANNEL, type BrandChange, type BrandPreviewView } from '../../shared/brand'
import { BRAVE_SUBMIT_URL } from '../../shared/brave'
import { postIssues } from '../../shared/limits'
import { MEETING_CHANNEL } from '../../shared/meetings'
import type { DraftView, QueueDecision, QueueEntry } from '../../shared/panel'
import type { Story } from '../../shared/story'
import { ChannelTag, StatusBadge } from '../components/drafts'
import { PageHeader, Quiet, READABLE, STACK, Surface } from '../components/ui/Surface'
import { ApiError, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { openOutside } from '../lib/links'
import { useResource } from '../lib/live'
import { announceQueueChange } from '../lib/queue'

/** How often the queue is read again: an approved card turns published or failed on its own. */
export const QUEUE_EVERY_MS = 15_000

/** The three parts of the queue, by what each card asks of the owner. */
export function groupQueue(entries: QueueEntry[]) {
  const waiting: QueueEntry[] = []
  const attention: QueueEntry[] = []
  const decided: QueueEntry[] = []
  for (const entry of entries) {
    const status = entry.draft.status
    if (status === 'draft') waiting.push(entry)
    else if (status === 'needs_check' || status === 'failed') attention.push(entry)
    else decided.push(entry)
  }
  // A card that may have been published comes first: it is the one where acting blindly costs most.
  attention.sort(
    (a, b) => Number(b.draft.status === 'needs_check') - Number(a.draft.status === 'needs_check'),
  )
  return { waiting, attention, decided }
}

/** The line that says who approved a card: the owner, or the automation rule that did it alone. */
function ApprovedBy({ by }: { by: string | null }) {
  const { t } = useCopy()
  if (!by) return null
  const rule = by.startsWith('automation:') ? by.slice('automation:'.length) : undefined
  return <span>{rule ? t.queue.byAutomation(rule) : t.queue.byOwner}</span>
}

/** The facts of a card in one small line: its project, agent, when it was written and when it goes out. */
function Meta({ entry }: { entry: QueueEntry }) {
  const { t, language } = useCopy()
  const { draft } = entry
  const parts = [
    entry.projectName,
    draft.agent,
    `${t.queue.written} ${dateTime(draft.createdAt, language)}`,
    draft.scheduledFor ? `${t.queue.scheduledFor} ${dateTime(draft.scheduledFor, language)}` : '',
  ]
  return (
    <p className="font-mono text-[11px] text-muted-foreground">
      <MetaLine items={parts} />
    </p>
  )
}

/**
 * The text of a card. A blog article is Markdown and is read as the page it will become; a post for
 * X or LinkedIn goes out as plain text, so it is shown exactly as it will be published.
 */
function Body({ draft }: { draft: DraftView }) {
  if (draft.channel === 'blog') {
    return <Markdown source={draft.body} onClick={openOutside} className={`text-sm ${READABLE}`} />
  }
  return <p className={`whitespace-pre-wrap text-sm ${READABLE}`}>{draft.body}</p>
}

const STORY_FIELDS = ['reader', 'pain', 'turn', 'proof', 'source', 'offer'] as const

/** The story the text tells, as its writer stated it: what the owner checks the text against. */
function StoryFacts({ story }: { story: Story }) {
  const { t } = useCopy()
  const c = t.queue.story
  return (
    <dl
      aria-label={c.label}
      className={`grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md bg-muted/40 px-3 py-2 text-[13px] ${READABLE}`}
    >
      {STORY_FIELDS.map((field) => (
        <Fragment key={field}>
          <dt className="font-medium text-foreground/80">{c[field]}</dt>
          <dd className="min-w-0 break-words text-muted-foreground">
            {field === 'offer' && story.offer.toLowerCase() === 'none' ? c.noOffer : story[field]}
          </dd>
        </Fragment>
      ))}
    </dl>
  )
}

/** The post on X a reply or a repost acts on, as a link. */
function TargetLine({ label, url }: { label: string; url: string }) {
  return (
    <p className={`text-[13px] text-muted-foreground ${READABLE}`}>
      <span className="font-medium text-foreground/80">{label}: </span>
      <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
        {url}
      </a>
    </p>
  )
}

/**
 * What the card says: its title, its text (or the box to edit it), its images, the first comment a
 * LinkedIn post gets and why it was written.
 */
function Content({
  draft,
  editor,
  firstComment,
  replyTo,
  repostOf,
  afterCard,
  story,
}: {
  draft: DraftView
  editor?: ReactNode
  firstComment?: string
  replyTo?: string
  repostOf?: string
  afterCard?: string
  story?: Story
}) {
  const { t } = useCopy()
  return (
    <div className="space-y-2">
      {draft.title ? <h3 className="text-sm font-semibold">{draft.title}</h3> : null}
      {replyTo ? <TargetLine label={t.queue.replyTo} url={replyTo} /> : null}
      {repostOf ? <TargetLine label={t.queue.repostOf} url={repostOf} /> : null}
      {afterCard ? (
        <p className={`text-[13px] text-muted-foreground ${READABLE}`}>
          <span className="font-medium text-foreground/80">{t.queue.afterCard}: </span>
          {afterCard}
        </p>
      ) : null}
      {editor ?? <Body draft={draft} />}
      {draft.media.length > 0 ? (
        <ul aria-label={t.queue.media} className="flex flex-wrap gap-2">
          {draft.media.map((m) => (
            <li key={m.url}>
              {cardVideo(m.url) ? (
                <video
                  src={m.url}
                  aria-label={m.alt}
                  controls
                  preload="metadata"
                  className="h-48 max-w-80 rounded-md border border-border bg-black"
                />
              ) : (
                <img
                  src={m.url}
                  alt={m.alt}
                  loading="lazy"
                  className="h-24 max-w-48 rounded-md border border-border object-cover"
                />
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {firstComment ? (
        <p className={`text-[13px] text-muted-foreground ${READABLE}`}>
          <span className="font-medium text-foreground/80">{t.queue.firstComment}: </span>
          {firstComment}
        </p>
      ) : null}
      {story ? <StoryFacts story={story} /> : null}
      {draft.rationale ? (
        <p className={`text-[13px] text-muted-foreground ${READABLE}`}>
          <span className="font-medium text-foreground/80">{t.queue.rationale}: </span>
          {draft.rationale}
        </p>
      ) : null}
    </div>
  )
}

/** One colour of a brand change: a swatch and its hex value. */
function Swatch({ value }: { value: string | null }) {
  const { t } = useCopy()
  if (!value) return <span className="text-muted-foreground">{t.queue.brand.notDrawn}</span>
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs">
      <span
        aria-hidden
        className="inline-block size-4 rounded border border-border"
        style={{ backgroundColor: value }}
      />
      {value}
    </span>
  )
}

/** The changes of a proposal, colours as swatch pairs and everything else as text. */
function BrandChanges({ changes }: { changes: BrandChange[] }) {
  const { t } = useCopy()
  return (
    <ul aria-label={t.queue.brand.changes} className="space-y-1 text-sm">
      {changes.map((c) => (
        <li key={c.label} className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{c.label}</span>
          {c.color ? <Swatch value={c.before} /> : <span>{c.before ?? '–'}</span>}
          <span aria-hidden>→</span>
          {c.color ? <Swatch value={c.after} /> : <span>{c.after ?? '–'}</span>}
        </li>
      ))}
    </ul>
  )
}

const PREVIEW_KINDS = ['cover', 'figure', 'videoFrame'] as const

/** One sample render of one side, or what stands in its place: no symbol, or the frame's error. */
function PreviewCell({
  preview,
  kind,
  side,
}: {
  preview: BrandPreviewView | null
  kind: (typeof PREVIEW_KINDS)[number]
  side: string
}) {
  const { t } = useCopy()
  const src = preview?.[kind] ?? null
  if (src) {
    return (
      <img
        src={src}
        alt={`${side}: ${t.queue.brand[kind]}`}
        loading="lazy"
        className="w-full rounded-md border border-border object-contain"
      />
    )
  }
  if (kind === 'videoFrame' && preview?.videoFrameError) {
    return (
      <p role="note" className="text-xs text-destructive">
        <span className="block font-medium">{t.queue.brand.frameUnavailable}</span>
        <span className="block font-mono">{preview.videoFrameError}</span>
      </p>
    )
  }
  return (
    <p className="text-xs text-muted-foreground">
      {preview && kind === 'cover' ? t.queue.brand.noCover : t.queue.brand.notDrawn}
    </p>
  )
}

/**
 * A brand kit proposal: what changes, as swatch pairs, and the sample cover, diagram and video
 * frame side by side, before and after. Its text is the change list, so it has no editor.
 */
function BrandProposal({ entry }: { entry: QueueEntry }) {
  const { t } = useCopy()
  const proposal = entry.brand!
  const { draft } = entry
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">
        {t.queue.brand.version(proposal.version)}
        {proposal.baseVersion !== null ? (
          <span className="ml-3 font-normal text-muted-foreground">
            {t.queue.brand.builtOn(proposal.baseVersion)}
          </span>
        ) : null}
      </h3>
      {proposal.changes.length > 0 ? (
        <BrandChanges changes={proposal.changes} />
      ) : (
        <Body draft={draft} />
      )}
      <Table className="table-fixed">
        <Table.Header>
          <Table.Row>
            <Table.HeaderCell className="w-28" />
            <Table.HeaderCell>{t.queue.brand.before}</Table.HeaderCell>
            <Table.HeaderCell>{t.queue.brand.after}</Table.HeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {PREVIEW_KINDS.map((kind) => (
            <Table.Row key={kind} className="align-top">
              <Table.HeaderCell scope="row" className="text-xs">
                {t.queue.brand[kind]}
              </Table.HeaderCell>
              <Table.Cell>
                <PreviewCell preview={proposal.before} kind={kind} side={t.queue.brand.before} />
              </Table.Cell>
              <Table.Cell>
                <PreviewCell preview={proposal.after} kind={kind} side={t.queue.brand.after} />
              </Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
      {draft.rationale ? (
        <p className={`text-[13px] text-muted-foreground ${READABLE}`}>
          <span className="font-medium text-foreground/80">{t.queue.rationale}: </span>
          {draft.rationale}
        </p>
      ) : null}
      <p className={`text-xs text-muted-foreground ${READABLE}`}>{t.queue.brand.approveNote}</p>
    </div>
  )
}

/**
 * A meeting action: who does it, the number it moves and by when, and the meeting it came from.
 * Approving starts the owner bot; the card itself is never edited.
 */
function MeetingActionCard({ entry }: { entry: QueueEntry }) {
  const { t } = useCopy()
  const c = t.queue.meeting
  const action = entry.meeting!
  return (
    <div className={`space-y-2 ${READABLE}`}>
      {entry.draft.title ? <h3 className="text-sm font-semibold">{entry.draft.title}</h3> : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{c.owner}</dt>
        <dd className="font-mono text-xs leading-5">@{action.owner}</dd>
        <dt className="text-muted-foreground">{c.iceLabel}</dt>
        <dd className="font-mono text-xs leading-5">{action.ice.toFixed(1)}</dd>
        <dt className="text-muted-foreground">{c.measureLabel}</dt>
        <dd>
          {c.measure(
            action.metricLabel,
            action.baselineText,
            action.targetText,
            action.deadlineDays,
          )}
        </dd>
      </dl>
      {entry.draft.rationale ? (
        <p className="text-sm text-muted-foreground">{entry.draft.rationale}</p>
      ) : null}
      <Link
        to={`/meetings?project=${entry.draft.projectId}&meeting=${action.meetingId}`}
        className="inline-block text-sm underline underline-offset-2"
      >
        {c.open}
      </Link>
      <p className="text-xs text-muted-foreground">{c.approveNote}</p>
    </div>
  )
}

/** A card waiting for the owner: approve it, edit its text in place, or skip it with a reason. */
export function WaitingCard({
  entry,
  onDecide,
}: {
  entry: QueueEntry
  onDecide: (id: string, decision: QueueDecision) => Promise<void>
}) {
  const { t } = useCopy()
  const { draft } = entry
  // A brand proposal's text is its change list: it is approved or skipped, never edited.
  const brand = draft.channel === BRAND_CHANNEL && entry.brand !== undefined
  // A meeting action is the action the meeting agreed on: approved or skipped, never edited.
  const meeting = draft.channel === MEETING_CHANNEL && entry.meeting !== undefined
  const [mode, setMode] = useState<'read' | 'edit' | 'skip'>('read')
  const [body, setBody] = useState(draft.body)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  async function act(decision: QueueDecision) {
    setBusy(true)
    setMessage(undefined)
    try {
      await onDecide(draft.id, decision)
      setMode('read')
    } catch (e) {
      setMessage(
        e instanceof ApiError && e.status === 409
          ? `${t.queue.conflict}: ${e.message}`
          : e instanceof Error
            ? e.message
            : String(e),
      )
    } finally {
      setBusy(false)
    }
  }

  const skip = (event: FormEvent) => {
    event.preventDefault()
    void act({ action: 'skip', reason: reason.trim() })
  }

  // The same check the server runs, so the owner sees what is over before saving.
  const issues = mode === 'edit' ? postIssues(draft.channel, body) : []
  const editor =
    mode === 'edit' ? (
      <div className="space-y-1">
        <Textarea
          aria-label={t.queue.editor}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={Math.min(14, Math.max(4, body.split('\n').length + 1))}
          className="w-full"
        />
        {issues.map((issue) => (
          <p key={issue} className="text-sm text-destructive">
            {issue}
          </p>
        ))}
      </div>
    ) : undefined

  return (
    <li className="space-y-3 px-4 py-3" aria-label={draft.title ?? draft.body.slice(0, 60)}>
      <div className="flex flex-wrap items-center gap-2">
        <ChannelTag channel={draft.channel} />
        <StatusBadge status={draft.status} />
      </div>
      <Meta entry={entry} />
      {brand ? (
        <BrandProposal entry={entry} />
      ) : meeting ? (
        <MeetingActionCard entry={entry} />
      ) : (
        <Content
          draft={draft}
          editor={editor}
          firstComment={entry.firstComment}
          story={entry.story}
          replyTo={entry.replyTo}
          repostOf={entry.repostOf}
          afterCard={entry.afterCard}
        />
      )}

      {mode === 'skip' ? (
        <form onSubmit={skip} className={`flex flex-wrap items-end gap-2 ${READABLE}`}>
          <label className="min-w-56 flex-1 text-sm">
            <span>{t.queue.skipReason}</span>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t.queue.skipPlaceholder}
              className="mt-1 w-full"
            />
          </label>
          <Button type="submit" size="sm" variant="destructive" disabled={busy || !reason.trim()}>
            {t.queue.confirmSkip}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setMode('read')}>
            {t.queue.cancel}
          </Button>
        </form>
      ) : mode === 'edit' ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy || !body.trim() || body === draft.body || issues.length > 0}
            onClick={() => void act({ action: 'edit', body })}
          >
            {t.queue.save}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setBody(draft.body)
              setMode('read')
            }}
          >
            {t.queue.cancel}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => void act({ action: 'approve' })}>
            {t.queue.approve}
          </Button>
          {draft.channel === BRAND_CHANNEL || draft.channel === MEETING_CHANNEL ? null : (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setBody(draft.body)
                setMode('edit')
              }}
            >
              {t.queue.edit}
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode('skip')}>
            {t.queue.skip}
          </Button>
        </div>
      )}
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </li>
  )
}

/** A card whose publish failed or may have happened: what went wrong, said before anything else. */
function AttentionCard({
  entry,
  onDecide,
}: {
  entry: QueueEntry
  onDecide: (id: string, decision: QueueDecision) => Promise<void>
}) {
  const { t } = useCopy()
  const { draft } = entry
  const check = draft.status === 'needs_check'
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  async function act(decision: QueueDecision) {
    setBusy(true)
    setMessage(undefined)
    try {
      await onDecide(draft.id, decision)
    } catch (e) {
      setMessage(
        e instanceof ApiError && e.status === 409
          ? `${t.queue.conflict}: ${e.message}`
          : e instanceof Error
            ? e.message
            : String(e),
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className={`space-y-3 px-4 py-3 ${check ? 'bg-warning/10' : ''}`}>
      <Alert
        intent={check ? 'warning' : 'destructive'}
        title={check ? t.queue.needsCheckTitle : t.queue.failedTitle}
        description={
          <>
            {check ? <span className="block font-medium">{t.queue.needsCheckBody}</span> : null}
            {draft.error ? <span className="block font-mono text-xs">{draft.error}</span> : null}
            <span className="block text-xs">{t.queue.attempts(draft.publishAttempts)}</span>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <ChannelTag channel={draft.channel} />
        <StatusBadge status={draft.status} />
        <span className="text-xs text-muted-foreground">
          <ApprovedBy by={draft.approvedBy} />
        </span>
      </div>
      <Meta entry={entry} />
      {entry.brand ? (
        <BrandProposal entry={entry} />
      ) : (
        <Content
          draft={draft}
          firstComment={entry.firstComment}
          replyTo={entry.replyTo}
          repostOf={entry.repostOf}
          afterCard={entry.afterCard}
          story={entry.story}
        />
      )}
      {check ? (
        <div className={`flex flex-wrap items-end gap-2 ${READABLE}`}>
          <label className="min-w-56 flex-1 text-sm">
            <span>{t.queue.postAddress}</span>
            <Input
              type="url"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="https://"
              className="mt-1 w-full"
            />
          </label>
          <Button
            size="sm"
            disabled={busy || !/^https?:\/\/\S+$/.test(address.trim())}
            onClick={() => void act({ action: 'confirm-published', url: address.trim() })}
          >
            {t.queue.wentOut}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => void act({ action: 'confirm-not-published' })}
          >
            {t.queue.didNotGoOut}
          </Button>
        </div>
      ) : (
        <Button size="sm" disabled={busy} onClick={() => void act({ action: 'try-again' })}>
          {t.queue.tryAgain}
        </Button>
      )}
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </li>
  )
}

/**
 * The step a person takes after a blog article goes live: Brave Search reads no sitemap and its form
 * is behind a captcha, so the card lists the addresses to paste into it.
 */
function BraveStep({ urls }: { urls: string[] }) {
  const { t } = useCopy()
  return (
    <div className="space-y-1.5 rounded-md border border-border px-3 py-2 text-sm">
      <p className={READABLE}>{t.queue.brave.lede}</p>
      <ul className="space-y-0.5">
        {urls.map((url) => (
          <li key={url}>
            <code className="select-all break-all text-xs">{url}</code>
          </li>
        ))}
      </ul>
      <a
        href={BRAVE_SUBMIT_URL}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 underline underline-offset-2"
      >
        <ExternalLink aria-hidden className="size-3" />
        {t.queue.brave.open}
      </a>
    </div>
  )
}

/** A card decided in the last day: who approved it, why it was skipped, and where it went out. */
function DecidedCard({ entry }: { entry: QueueEntry }) {
  const { t, language } = useCopy()
  const { draft } = entry
  const when = draft.publishedAt
    ? `${t.queue.publishedAt} ${dateTime(draft.publishedAt, language)}`
    : draft.decidedAt
      ? `${t.queue.decidedAt} ${dateTime(draft.decidedAt, language)}`
      : ''
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <ChannelTag channel={draft.channel} />
        <StatusBadge status={draft.status} />
        <ApprovedBy by={draft.status === 'skipped' ? null : draft.approvedBy} />
        {when ? <span>{when}</span> : null}
        {draft.externalUrl ? (
          <a
            href={draft.externalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-foreground underline underline-offset-2"
          >
            <ExternalLink aria-hidden className="size-3" />
            {t.queue.openPost}
          </a>
        ) : null}
      </div>
      <Meta entry={entry} />
      {draft.channel === 'blog' && draft.status === 'published' && entry.articleUrls?.length ? (
        <BraveStep urls={entry.articleUrls} />
      ) : null}
      {draft.skipReason ? (
        <p className="text-sm">
          <span className="text-muted-foreground">{t.queue.skipped} </span>
          {draft.skipReason}
        </p>
      ) : null}
      {draft.channel === 'blog' ? (
        <div className="line-clamp-3 text-foreground/80">
          {draft.title ? <p className="text-sm">{draft.title}</p> : null}
          <Body draft={draft} />
        </div>
      ) : (
        <p className={`line-clamp-3 whitespace-pre-wrap text-sm text-foreground/80 ${READABLE}`}>
          {draft.title ? `${draft.title}\n` : ''}
          {draft.body}
        </p>
      )}
    </li>
  )
}

/** The approval queue: what waits for the owner, what went wrong, and what was decided in the last day. */
export default function QueuePage() {
  const { t } = useCopy()
  const queue = useResource<QueueEntry[]>('/api/queue', { everyMs: QUEUE_EVERY_MS })
  const groups = groupQueue(queue.data ?? [])

  async function decide(id: string, decision: QueueDecision) {
    try {
      await post(`/api/queue/${id}`, decision)
    } finally {
      // A refused decision still means the card changed, so the page shows what it is now.
      await queue.refresh()
      announceQueueChange()
    }
  }

  return (
    <div className={STACK}>
      <PageHeader title={t.queue.heading} lede={t.queue.lede} />
      {queue.error ? (
        <Alert intent="destructive" title={t.queue.loadError} description={queue.error} />
      ) : null}
      {!queue.data ? (
        queue.error ? null : (
          <Surface label={t.queue.heading}>
            <Quiet>{t.queue.loading}</Quiet>
          </Surface>
        )
      ) : (
        <>
          {groups.attention.length > 0 ? (
            <Surface
              title={t.queue.attention}
              icon={TriangleAlert}
              tone="destructive"
              count={groups.attention.length}
            >
              <ul className="divide-y divide-border">
                {groups.attention.map((entry) => (
                  <AttentionCard key={entry.draft.id} entry={entry} onDecide={decide} />
                ))}
              </ul>
            </Surface>
          ) : null}
          <Surface
            title={t.queue.waiting}
            icon={Inbox}
            tone={groups.waiting.length > 0 ? 'warning' : undefined}
            count={groups.waiting.length}
          >
            {groups.waiting.length === 0 ? (
              <div className="space-y-1 px-4 py-3 text-sm">
                <p>{t.queue.none}</p>
                <p className={`text-muted-foreground ${READABLE}`}>{t.queue.noAgents}</p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {groups.waiting.map((entry) => (
                  // The version in the key opens a fresh card after an edit, with the text the server kept.
                  <WaitingCard
                    key={`${entry.draft.id}:${entry.draft.version}`}
                    entry={entry}
                    onDecide={decide}
                  />
                ))}
              </ul>
            )}
          </Surface>
          <Surface title={t.queue.decided} icon={CheckCheck} count={groups.decided.length}>
            {groups.decided.length === 0 ? (
              <Quiet>{t.queue.noneDecided}</Quiet>
            ) : (
              <ul className="divide-y divide-border">
                {groups.decided.map((entry) => (
                  <DecidedCard key={entry.draft.id} entry={entry} />
                ))}
              </ul>
            )}
          </Surface>
        </>
      )}
    </div>
  )
}
