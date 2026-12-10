import { Alert, Button, Input, Textarea } from '@getloopscale/ui'
import { Markdown } from 'loopzero-ui/markdown'
import { CheckCheck, CircleAlert, ExternalLink, Inbox } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'

import { BRAVE_SUBMIT_URL } from '../../shared/brave'
import { postIssues } from '../../shared/limits'
import type { DraftView, QueueDecision, QueueEntry } from '../../shared/panel'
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
  ].filter(Boolean)
  return <p className="font-mono text-[11px] text-muted-foreground">{parts.join(' · ')}</p>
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

/** What the card says: its title, its text (or the box to edit it), its images and why it was written. */
function Content({ draft, editor }: { draft: DraftView; editor?: ReactNode }) {
  const { t } = useCopy()
  return (
    <div className="space-y-2">
      {draft.title ? <h3 className="text-sm font-semibold">{draft.title}</h3> : null}
      {editor ?? <Body draft={draft} />}
      {draft.media.length > 0 ? (
        <ul aria-label={t.queue.media} className="flex flex-wrap gap-2">
          {draft.media.map((m) => (
            <li key={m.url}>
              <img
                src={m.url}
                alt={m.alt}
                loading="lazy"
                className="h-24 max-w-48 rounded-md border border-border object-cover"
              />
            </li>
          ))}
        </ul>
      ) : null}
      {draft.rationale ? (
        <p className={`text-[13px] text-muted-foreground ${READABLE}`}>
          <span className="font-medium text-foreground/80">{t.queue.rationale}: </span>
          {draft.rationale}
        </p>
      ) : null}
    </div>
  )
}

/** A card waiting for the owner: approve it, edit its text in place, or skip it with a reason. */
function WaitingCard({
  entry,
  onDecide,
}: {
  entry: QueueEntry
  onDecide: (id: string, decision: QueueDecision) => Promise<void>
}) {
  const { t } = useCopy()
  const { draft } = entry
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
      <Content draft={draft} editor={editor} />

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
      <Content draft={draft} />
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
      ) : null}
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
              icon={CircleAlert}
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
