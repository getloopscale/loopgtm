import { Button, Table } from '@getloopscale/ui'
import { useEffect, useRef, useState } from 'react'

import type { DiscordGuildsView, ProjectView } from '../../shared/panel'
import { PlatformMark } from '../components/ui/PlatformMark'
import { Quiet, Surface } from '../components/ui/Surface'
import { del, patch } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'

import { AnswerChannel } from './AnswerChannel'

/** The address of a project's block, which the Discord install comes back to. */
export const discordAnchor = (projectId: string) => `discord-${projectId}`

const OUTCOMES = ['connected', 'denied', 'failed', 'state', 'not_configured'] as const
type Outcome = (typeof OUTCOMES)[number]

const isOutcome = (value: string | null): value is Outcome =>
  OUTCOMES.some((outcome) => outcome === value)

/** What the Discord install came back with, when it came back to this block. */
function installOutcome(anchor: string): Outcome | null {
  if (window.location.hash !== `#${anchor}`) return null
  const outcome = new URLSearchParams(window.location.search).get('discord')
  return isOutcome(outcome) ? outcome : null
}

/**
 * The Discord servers one project is connected to, the "Add to Discord" button that connects
 * another, and a way to disconnect each one.
 */
export function DiscordGuilds({ project }: { project: ProjectView }) {
  const { t, language } = useCopy()
  const c = t.discord
  const base = `/api/projects/${project.id}/discord`
  const view = useResource<DiscordGuildsView>(base, { everyMs: 60_000 })
  const [asking, setAsking] = useState<string>()
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const block = useRef<HTMLDivElement>(null)

  const anchor = discordAnchor(project.id)
  useEffect(() => {
    setOutcome(installOutcome(anchor))
  }, [anchor])
  useEffect(() => {
    if (view.data && window.location.hash === `#${anchor}`) {
      block.current?.scrollIntoView({ block: 'start' })
    }
  }, [anchor, view.data])

  const disconnect = async (guildId: string) => {
    setBusy(true)
    setMessage(undefined)
    try {
      await del(`${base}/guilds/${guildId}`)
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
        mark={<PlatformMark platform="discord" size="sm" />}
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
        {data?.configured && data.guilds.length === 0 ? <Quiet>{c.empty}</Quiet> : null}
        {data && data.guilds.length > 0 ? (
          <Table aria-label={c.table}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{c.server}</Table.HeaderCell>
                <Table.HeaderCell>{c.answersIn}</Table.HeaderCell>
                <Table.HeaderCell>{c.connected}</Table.HeaderCell>
                <Table.HeaderCell>
                  <span className="sr-only">{c.actions}</span>
                </Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {data.guilds.map((g) => (
                <Table.Row key={g.guildId} aria-label={g.name}>
                  <Table.Cell>{g.name}</Table.Cell>
                  <Table.Cell>
                    <AnswerChannel
                      value={g.answerChannelId}
                      place={g.name}
                      pattern={/^\d{15,22}$/}
                      hint={c.channelHint}
                      save={async (answerChannelId) => {
                        await patch(`${base}/guilds/${g.guildId}`, { answerChannelId })
                        await view.reload()
                      }}
                    />
                  </Table.Cell>
                  <Table.Cell>{dateTime(g.installedAt, language)}</Table.Cell>
                  <Table.Cell align="right">
                    {asking === g.guildId ? (
                      <span
                        role="group"
                        aria-label={c.confirm(g.name)}
                        className="inline-flex flex-wrap items-center justify-end gap-2"
                      >
                        <span className="text-sm">{c.confirm(g.name)}</span>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={busy}
                          onClick={() => void disconnect(g.guildId)}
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
                        aria-label={c.disconnectServer(g.name)}
                        onClick={() => setAsking(g.guildId)}
                      >
                        {c.disconnect}
                      </Button>
                    )}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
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
