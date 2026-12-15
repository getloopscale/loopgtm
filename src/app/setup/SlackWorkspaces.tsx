import { Button } from '@getloopscale/ui'
import { useEffect, useRef, useState } from 'react'

import type { ProjectView, SlackWorkspacesView } from '../../shared/panel'
import { PlatformMark } from '../components/ui/PlatformMark'
import { Quiet, Surface, TABLE } from '../components/ui/Surface'
import { del, patch } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'

import { AnswerChannel } from './AnswerChannel'

/** The address of a project's block, which the Slack install comes back to. */
export const slackAnchor = (projectId: string) => `slack-${projectId}`

const OUTCOMES = ['connected', 'denied', 'failed', 'state', 'not_configured'] as const
type Outcome = (typeof OUTCOMES)[number]

const isOutcome = (value: string | null): value is Outcome =>
  OUTCOMES.some((outcome) => outcome === value)

/** What the Slack install came back with, when it came back to this block. */
function installOutcome(anchor: string): Outcome | null {
  if (window.location.hash !== `#${anchor}`) return null
  const outcome = new URLSearchParams(window.location.search).get('slack')
  return isOutcome(outcome) ? outcome : null
}

/**
 * The Slack workspaces one project is connected to, the "Add to Slack" button that connects
 * another, and a way to disconnect each one.
 */
export function SlackWorkspaces({ project }: { project: ProjectView }) {
  const { t, language } = useCopy()
  const c = t.slack
  const base = `/api/projects/${project.id}/slack`
  const view = useResource<SlackWorkspacesView>(base, { everyMs: 60_000 })
  const [asking, setAsking] = useState<string>()
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const block = useRef<HTMLDivElement>(null)

  const anchor = slackAnchor(project.id)
  useEffect(() => {
    setOutcome(installOutcome(anchor))
  }, [anchor])
  useEffect(() => {
    if (view.data && window.location.hash === `#${anchor}`) {
      block.current?.scrollIntoView({ block: 'start' })
    }
  }, [anchor, view.data])

  const disconnect = async (teamId: string) => {
    setBusy(true)
    setMessage(undefined)
    try {
      await del(`${base}/workspaces/${teamId}`)
      setAsking(undefined)
      await view.reload()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const data = view.data
  return (
    <div ref={block} id={anchor} className="scroll-mt-4">
      <Surface
        title={c.heading(project.name)}
        mark={<PlatformMark platform="slack" size="sm" />}
        lede={c.lede}
        padded
      >
        {outcome ? (
          <p
            role={outcome === 'connected' ? 'status' : 'alert'}
            className={`text-sm ${outcome === 'connected' ? '' : 'text-destructive'}`}
          >
            {c.outcome[outcome]}
          </p>
        ) : null}
        {view.error ? <Quiet>{view.error}</Quiet> : null}
        {data && !data.configured ? <Quiet>{c.notConfigured}</Quiet> : null}
        {data?.configured && data.workspaces.length === 0 ? <Quiet>{c.empty}</Quiet> : null}
        {data && data.workspaces.length > 0 ? (
          <table aria-label={c.table} className={TABLE.table}>
            <thead className={TABLE.head}>
              <tr>
                <th className={TABLE.th}>{c.workspace}</th>
                <th className={TABLE.th}>{c.answersIn}</th>
                <th className={TABLE.th}>{c.publishesIn}</th>
                <th className={TABLE.th}>{c.connected}</th>
                <th className={TABLE.th}>
                  <span className="sr-only">{c.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.workspaces.map((w) => (
                <tr key={w.teamId} aria-label={w.name} className={TABLE.row}>
                  <td className={TABLE.td}>{w.name}</td>
                  <td className={TABLE.td}>
                    <AnswerChannel
                      value={w.answerChannelId}
                      place={w.name}
                      pattern={/^[CG][A-Z0-9]+$/}
                      hint={c.channelHint}
                      save={async (answerChannelId) => {
                        await patch(`${base}/workspaces/${w.teamId}`, { answerChannelId })
                        await view.reload()
                      }}
                    />
                  </td>
                  <td className={TABLE.td}>
                    <AnswerChannel
                      value={w.publishChannelId}
                      place={w.name}
                      pattern={/^[CG][A-Z0-9]+$/}
                      hint={c.publishHint}
                      words={t.publishChannel}
                      save={async (publishChannelId) => {
                        await patch(`${base}/workspaces/${w.teamId}`, { publishChannelId })
                        await view.reload()
                      }}
                    />
                  </td>
                  <td className={TABLE.td}>{dateTime(w.installedAt, language)}</td>
                  <td className={`${TABLE.td} text-right`}>
                    {asking === w.teamId ? (
                      <span
                        role="group"
                        aria-label={c.confirm(w.name)}
                        className="inline-flex flex-wrap items-center justify-end gap-2"
                      >
                        <span className="text-sm">{c.confirm(w.name)}</span>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={busy}
                          onClick={() => void disconnect(w.teamId)}
                        >
                          {c.confirmYes}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setAsking(undefined)}
                        >
                          {c.confirmNo}
                        </Button>
                      </span>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        aria-label={c.disconnectWorkspace(w.name)}
                        onClick={() => setAsking(w.teamId)}
                      >
                        {c.disconnect}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {data?.configured ? (
          <div className="space-y-3">
            <Button asChild size="sm">
              <a href={data.connectPath}>{c.add}</a>
            </Button>
            <p className="text-xs text-muted-foreground">{c.how}</p>
          </div>
        ) : null}
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
      </Surface>
    </div>
  )
}
