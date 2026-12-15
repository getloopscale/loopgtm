import { Button } from '@getloopscale/ui'
import { useEffect, useRef, useState } from 'react'

import type { ProjectView, TelegramGroupsView, TelegramInviteView } from '../../shared/panel'
import { PlatformMark } from '../components/ui/PlatformMark'
import { Quiet, Surface, TABLE } from '../components/ui/Surface'
import { del, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime, timeOfDay } from '../lib/format'
import { useResource } from '../lib/live'

/** The address of a project's block, which the Bots page links to so the owner lands on it. */
export const telegramAnchor = (projectId: string) => `telegram-${projectId}`

/**
 * The Telegram groups one project is linked to, a one-time link that adds the bot to another
 * group, and a way to unlink each group.
 */
export function TelegramGroups({ project }: { project: ProjectView }) {
  const { t, language } = useCopy()
  const c = t.telegram
  const base = `/api/projects/${project.id}/telegram`
  const view = useResource<TelegramGroupsView>(base, { everyMs: 60_000 })
  const [invite, setInvite] = useState<TelegramInviteView>()
  const [asking, setAsking] = useState<number>()
  const [copied, setCopied] = useState(false)
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)
  const block = useRef<HTMLDivElement>(null)

  const anchor = telegramAnchor(project.id)
  useEffect(() => {
    if (view.data && window.location.hash === `#${anchor}`) {
      block.current?.scrollIntoView({ block: 'start' })
    }
  }, [anchor, view.data])

  async function act(work: () => Promise<unknown>) {
    setBusy(true)
    setMessage(undefined)
    try {
      await work()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const makeInvite = () =>
    act(async () => {
      setCopied(false)
      setInvite(await post<TelegramInviteView>(`${base}/invites`))
    })

  const unlink = (chatId: number) =>
    act(async () => {
      await del(`${base}/groups/${chatId}`)
      setAsking(undefined)
      await view.reload()
    })

  const copy = (url: string) =>
    act(async () => {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    })

  const data = view.data
  const lede = data?.botUsername ? c.lede(data.botUsername) : c.ledeUnknown
  return (
    <div ref={block} id={anchor} className="scroll-mt-4">
      <Surface
        title={c.heading(project.name)}
        mark={<PlatformMark platform="telegram" size="sm" />}
        lede={lede}
        padded
      >
        {view.error ? <Quiet>{view.error}</Quiet> : null}
        {data && !data.configured ? <Quiet>{c.notConfigured}</Quiet> : null}
        {data?.configured && data.groups.length === 0 ? <Quiet>{c.empty}</Quiet> : null}
        {data && data.groups.length > 0 ? (
          <table aria-label={c.table} className={TABLE.table}>
            <thead className={TABLE.head}>
              <tr>
                <th className={TABLE.th}>{c.group}</th>
                <th className={TABLE.th}>{c.linked}</th>
                <th className={TABLE.th}>
                  <span className="sr-only">{c.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.groups.map((g) => (
                <tr key={g.chatId} aria-label={g.title} className={TABLE.row}>
                  <td className={TABLE.td}>{g.title}</td>
                  <td className={TABLE.td}>{dateTime(g.linkedAt, language)}</td>
                  <td className={`${TABLE.td} text-right`}>
                    {asking === g.chatId ? (
                      <span
                        role="group"
                        aria-label={c.confirm(g.title)}
                        className="inline-flex flex-wrap items-center justify-end gap-2"
                      >
                        <span className="text-sm">{c.confirm(g.title)}</span>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={busy}
                          onClick={() => void unlink(g.chatId)}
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
                        aria-label={c.unlinkGroup(g.title)}
                        onClick={() => setAsking(g.chatId)}
                      >
                        {c.unlink}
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
            <Button size="sm" disabled={busy} onClick={() => void makeInvite()}>
              {busy && !invite ? c.making : invite ? c.addAgain : c.add}
            </Button>
            {invite ? (
              <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <code aria-label={c.link} className="min-w-0 flex-1 break-all text-xs">
                    {invite.url}
                  </code>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void copy(invite.url)}
                  >
                    {copied ? c.copied : c.copy}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <Button asChild size="sm">
                    <a href={invite.url} target="_blank" rel="noreferrer">
                      {c.open}
                    </a>
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    {c.until(timeOfDay(new Date(invite.expiresAt), language))}
                  </span>
                </div>
              </div>
            ) : null}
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
