import { Badge } from '@getloopscale/ui'
import { Megaphone } from 'lucide-react'
import { useState } from 'react'

import type {
  BotsView,
  ProjectView,
  PublishingAccount,
  PublishingAccountsView,
} from '../../shared/panel'
import { Mascot } from '../bots/Mascot'
import { PlatformMark } from '../components/ui/PlatformMark'
import { Quiet, Surface, TABLE } from '../components/ui/Surface'
import { patch } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'

const TONE = {
  ready: 'success',
  signed_out: 'destructive',
  not_connected: 'destructive',
  blocked: 'outline',
  unknown: 'warning',
} as const

const LINK = 'underline underline-offset-2'
const SELECT =
  'h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground disabled:opacity-50'

/** Every account a project posts from, who uses it, and whether its sign-in still works. */
export function PublishingAccounts({ project }: { project: ProjectView }) {
  const { t, language } = useCopy()
  const c = t.publishingAccounts
  const base = `/api/projects/${project.id}`
  const view = useResource<PublishingAccountsView>(`${base}/publishing-accounts`, {
    everyMs: 60_000,
  })
  const team = useResource<BotsView>(`${base}/bots`, { everyMs: 60_000 })
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  /** The face of a bot, once the team is read; its name is always written beside it. */
  const faceOf = (name: string) => {
    const bot = team.data?.bots.find((b) => b.name === name)
    return bot ? <Mascot bot={bot} size={24} still className="shrink-0" /> : null
  }

  const nameOf = (a: PublishingAccount) => {
    if (a.platform === 'x') return a.name ?? c.xUnnamed
    if (a.platform === 'blog') return a.name ?? ''
    if (!a.name) return c.linkedinPersonal
    return a.url ? c.linkedinPage(a.name) : a.name
  }

  async function postAs(handle: string, withConnection: boolean) {
    setBusy(true)
    setMessage(undefined)
    try {
      await patch(`${base}/bots/${handle}`, { postsWithXConnection: withConnection })
      await view.reload()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Surface title={c.heading(project.name)} icon={Megaphone} lede={c.lede} padded>
      {view.error ? <Quiet>{view.error}</Quiet> : null}
      {view.data ? (
        <div className="overflow-x-auto">
          <table aria-label={c.heading(project.name)} className={TABLE.table}>
            <thead className={TABLE.head}>
              <tr>
                <th className={TABLE.th}>{c.place}</th>
                <th className={TABLE.th}>{c.account}</th>
                <th className={TABLE.th}>{c.bots}</th>
                <th className={TABLE.th}>{c.state}</th>
                <th className={TABLE.th}>{c.lastPost}</th>
              </tr>
            </thead>
            <tbody>
              {view.data.accounts.map((a) => {
                const name = nameOf(a)
                return (
                  <tr
                    key={`${a.platform}:${a.via}:${a.profile ?? ''}`}
                    aria-label={`${c.platforms[a.platform]} ${name}`}
                    className={TABLE.row}
                  >
                    <td className={TABLE.td}>
                      <span className="flex items-center gap-3">
                        <PlatformMark platform={a.platform} />
                        <span className="font-medium">{c.platforms[a.platform]}</span>
                      </span>
                    </td>
                    <td className={TABLE.td}>
                      {a.url ? (
                        <a href={a.url} target="_blank" rel="noreferrer" className={LINK}>
                          {name}
                        </a>
                      ) : (
                        name
                      )}
                      <span className="block text-xs text-muted-foreground">
                        {a.via === 'browser' ? c.via.browser(a.profile ?? '') : c.via[a.via]}
                      </span>
                    </td>
                    <td className={TABLE.td}>
                      {a.bots.length > 0
                        ? a.bots.map((b) => (
                            <span key={b.name} className="flex items-center gap-2 py-0.5">
                              {faceOf(b.name)}
                              <span>
                                {b.name}{' '}
                                <span className="text-muted-foreground">({c.use[b.use]})</span>
                              </span>
                            </span>
                          ))
                        : c.nobody}
                    </td>
                    <td className={TABLE.td}>
                      <Badge variant={TONE[a.status]} className="whitespace-nowrap">
                        {c.status[a.status]}
                      </Badge>
                      {a.status === 'blocked' ? (
                        <span className="block text-xs text-muted-foreground">{c.blockedHint}</span>
                      ) : null}
                      {a.fixPath ? (
                        <a href={a.fixPath} className={`block text-sm ${LINK}`}>
                          {a.status === 'not_connected' ? c.connect : c.fix}
                        </a>
                      ) : null}
                    </td>
                    <td className={TABLE.td}>
                      {a.lastPost ? (
                        a.lastPost.url ? (
                          <a
                            href={a.lastPost.url}
                            target="_blank"
                            rel="noreferrer"
                            className={LINK}
                          >
                            {dateTime(a.lastPost.at, language)}
                          </a>
                        ) : (
                          dateTime(a.lastPost.at, language)
                        )
                      ) : (
                        c.never
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {view.data?.choices.map((choice) => (
        <label key={choice.handle} className="flex flex-wrap items-center gap-2 text-sm">
          {faceOf(choice.name)}
          <span>{c.postsAs(choice.name)}</span>
          <select
            aria-label={c.postsAs(choice.name)}
            value={choice.withConnection ? 'connection' : 'browser'}
            disabled={busy}
            onChange={(e) => void postAs(choice.handle, e.target.value === 'connection')}
            className={SELECT}
          >
            <option value="connection">
              {view.data?.xConnection ? `@${view.data.xConnection}` : c.connectedAccount}
            </option>
            <option value="browser">{`@${choice.browserAccount}`}</option>
          </select>
        </label>
      ))}
      {message ? <p className="text-sm text-destructive">{message}</p> : null}
    </Surface>
  )
}
