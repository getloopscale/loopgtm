import { Alert, Button, Table, Textarea } from '@getloopscale/ui'
import { LineChart, RefreshCw } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import type { KeywordRankView } from '../../shared/panel'
import { Quiet, Surface } from '../components/ui/Surface'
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
          <Table aria-label={r.table}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{r.keyword}</Table.HeaderCell>
                <Table.HeaderCell align="right">{r.position}</Table.HeaderCell>
                <Table.HeaderCell align="right">{r.clicks}</Table.HeaderCell>
                <Table.HeaderCell align="right">{r.impressions}</Table.HeaderCell>
                <Table.HeaderCell>{r.day}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {keywords.map((k) => {
                const last = k.days.at(-1)
                return (
                  <Table.Row key={k.id} aria-label={k.keyword}>
                    <Table.Cell>{k.keyword}</Table.Cell>
                    {last ? (
                      <>
                        <Table.Cell align="right">{position(last.position)}</Table.Cell>
                        <Table.Cell align="right">{last.clicks}</Table.Cell>
                        <Table.Cell align="right">{last.impressions}</Table.Cell>
                        <Table.Cell>{last.day}</Table.Cell>
                      </>
                    ) : (
                      <Table.Cell className="text-muted-foreground" colSpan={4}>
                        {r.noData}
                      </Table.Cell>
                    )}
                  </Table.Row>
                )
              })}
            </Table.Body>
          </Table>
        ) : null}
        {keywords
          .filter((k) => k.days.length > 0)
          .map((k) => (
            <details key={k.id} className="text-sm">
              <summary className="cursor-pointer">{r.history(k.keyword)}</summary>
              <Table aria-label={r.history(k.keyword)}>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>{r.day}</Table.HeaderCell>
                    <Table.HeaderCell align="right">{r.position}</Table.HeaderCell>
                    <Table.HeaderCell align="right">{r.clicks}</Table.HeaderCell>
                    <Table.HeaderCell align="right">{r.impressions}</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {[...k.days].reverse().map((d) => (
                    <Table.Row key={d.day}>
                      <Table.Cell>{d.day}</Table.Cell>
                      <Table.Cell align="right">{position(d.position)}</Table.Cell>
                      <Table.Cell align="right">{d.clicks}</Table.Cell>
                      <Table.Cell align="right">{d.impressions}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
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
