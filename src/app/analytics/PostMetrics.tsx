import { Table } from '@getloopscale/ui'
import { Megaphone } from 'lucide-react'

import type { PostMetricsView } from '../../shared/panel'
import { Quiet, Surface } from '../components/ui/Surface'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

/** Each published post with its latest metrics, most engaging first. */
export function PostMetrics({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const m = t.postMetrics
  const view = useResource<PostMetricsView>(`/api/projects/${projectId}/post-metrics`, {
    everyMs: 300_000,
  })
  const posts = view.data?.posts ?? []
  const count = (value: number | null) =>
    value === null ? <span className="text-muted-foreground">{m.notSent}</span> : value
  return (
    <Surface title={m.heading} icon={Megaphone} lede={m.lede} count={posts.length}>
      {view.error ? <Quiet>{view.error}</Quiet> : null}
      {view.data && posts.length === 0 ? <Quiet>{m.empty}</Quiet> : null}
      {posts.length > 0 ? (
        <div className="overflow-x-auto">
          <Table aria-label={m.table}>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>{m.post}</Table.HeaderCell>
                <Table.HeaderCell>{m.channel}</Table.HeaderCell>
                <Table.HeaderCell align="right">{m.impressions}</Table.HeaderCell>
                <Table.HeaderCell align="right">{m.engagements}</Table.HeaderCell>
                <Table.HeaderCell align="right">{m.followers}</Table.HeaderCell>
                <Table.HeaderCell>{m.day}</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {posts.map((post) => {
                const text = post.body.replace(/\s+/g, ' ').slice(0, 120)
                return (
                  <Table.Row key={post.draftId} aria-label={text}>
                    <Table.Cell className="min-w-48">
                      <a
                        href={post.url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2"
                      >
                        {text}
                      </a>
                    </Table.Cell>
                    <Table.Cell>{post.channel === 'x' ? 'X' : post.channel}</Table.Cell>
                    <Table.Cell align="right">{count(post.impressions)}</Table.Cell>
                    <Table.Cell align="right">{count(post.engagements)}</Table.Cell>
                    <Table.Cell align="right">{count(post.followers)}</Table.Cell>
                    <Table.Cell>{post.day}</Table.Cell>
                  </Table.Row>
                )
              })}
            </Table.Body>
          </Table>
        </div>
      ) : null}
    </Surface>
  )
}
