import { Alert, Button, Textarea } from '@getloopscale/ui'
import { LineChart, RefreshCw } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import type { KeywordRankView } from '../../shared/panel'
import { Quiet, Surface, TABLE } from '../components/ui/Surface'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

const position = (value: number) => value.toFixed(1)

/** The Google position of each tracked keyword, from Search Console, with its history per day. */
export function Rankings({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const r = t.ranks
  const path = `/api/projects/${projectId}/keywords`
  const view = useResource<{ keywords: KeywordRankView[] }>(path, { everyMs: 60_000 })
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const keywords = view.data?.keywords ?? []

  async function act(work: () => Promise<unknown>, done: string | null) {
    setBusy(true)
    setError(null)
    setNote(null)
    try {
      await work()
      setNote(done)
      await view.reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function add(e: FormEvent) {
    e.preventDefault()
    void act(async () => {
      await post(path, { keywords: lines })
      setText('')
    }, null)
  }

  return (
    <Surface
      title={r.heading}
      icon={LineChart}
      lede={r.lede}
      count={keywords.length}
      action={
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || keywords.length === 0}
          onClick={() => void act(() => post(`${path}/track`), r.started)}
        >
          <RefreshCw aria-hidden className="size-4" />
          {r.track}
        </Button>
      }
    >
      <div className="space-y-3 px-4 py-3">
        {error ? <Alert intent="destructive" title={r.error} description={error} /> : null}
        {note ? <Alert intent="info" title={note} /> : null}
        {view.error ? <Quiet>{view.error}</Quiet> : null}
        {keywords.length === 0 && view.data ? (
          <p className="text-sm text-muted-foreground">{r.empty}</p>
        ) : null}
        {keywords.length > 0 ? (
          <table aria-label={r.table} className={TABLE.table}>
            <thead>
              <tr>
                <th className={TABLE.th}>{r.keyword}</th>
                <th className={`${TABLE.th} text-right`}>{r.position}</th>
                <th className={`${TABLE.th} text-right`}>{r.clicks}</th>
                <th className={`${TABLE.th} text-right`}>{r.impressions}</th>
                <th className={TABLE.th}>{r.day}</th>
              </tr>
            </thead>
            <tbody>
              {keywords.map((k) => {
                const last = k.days.at(-1)
                return (
                  <tr key={k.id} aria-label={k.keyword}>
                    <td className={TABLE.td}>{k.keyword}</td>
                    {last ? (
                      <>
                        <td className={`${TABLE.td} text-right`}>{position(last.position)}</td>
                        <td className={`${TABLE.td} text-right`}>{last.clicks}</td>
                        <td className={`${TABLE.td} text-right`}>{last.impressions}</td>
                        <td className={TABLE.td}>{last.day}</td>
                      </>
                    ) : (
                      <td className={`${TABLE.td} text-muted-foreground`} colSpan={4}>
                        {r.noData}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : null}
        {keywords
          .filter((k) => k.days.length > 0)
          .map((k) => (
            <details key={k.id} className="text-sm">
              <summary className="cursor-pointer">{r.history(k.keyword)}</summary>
              <table aria-label={r.history(k.keyword)} className={TABLE.table}>
                <thead>
                  <tr>
                    <th className={TABLE.th}>{r.day}</th>
                    <th className={`${TABLE.th} text-right`}>{r.position}</th>
                    <th className={`${TABLE.th} text-right`}>{r.clicks}</th>
                    <th className={`${TABLE.th} text-right`}>{r.impressions}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...k.days].reverse().map((d) => (
                    <tr key={d.day}>
                      <td className={TABLE.td}>{d.day}</td>
                      <td className={`${TABLE.td} text-right`}>{position(d.position)}</td>
                      <td className={`${TABLE.td} text-right`}>{d.clicks}</td>
                      <td className={`${TABLE.td} text-right`}>{d.impressions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        <form onSubmit={add} className="space-y-2">
          <label className="block space-y-1 text-sm">
            <span className="text-muted-foreground">{r.addLabel}</span>
            <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <Button type="submit" size="sm" disabled={busy || lines.length === 0}>
            {r.add}
          </Button>
        </form>
      </div>
    </Surface>
  )
}
