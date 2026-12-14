import { Megaphone } from 'lucide-react'

import type { PostMetricsView } from '../../shared/panel'
import { Quiet, Surface, TABLE } from '../components/ui/Surface'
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
          <table aria-label={m.table} className={TABLE.table}>
            <thead>
              <tr>
                <th className={TABLE.th}>{m.post}</th>
                <th className={TABLE.th}>{m.channel}</th>
                <th className={`${TABLE.th} text-right`}>{m.impressions}</th>
                <th className={`${TABLE.th} text-right`}>{m.engagements}</th>
                <th className={`${TABLE.th} text-right`}>{m.followers}</th>
                <th className={TABLE.th}>{m.day}</th>
              </tr>
            </thead>
            <tbody>
              {posts.map((post) => {
                const text = post.body.replace(/\s+/g, ' ').slice(0, 120)
                return (
                  <tr key={post.draftId} aria-label={text} className={TABLE.row}>
                    <td className={`${TABLE.td} min-w-48`}>
                      <a
                        href={post.url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2"
                      >
                        {text}
                      </a>
                    </td>
                    <td className={TABLE.td}>{post.channel === 'x' ? 'X' : post.channel}</td>
                    <td className={`${TABLE.td} text-right`}>{count(post.impressions)}</td>
                    <td className={`${TABLE.td} text-right`}>{count(post.engagements)}</td>
                    <td className={`${TABLE.td} text-right`}>{count(post.followers)}</td>
                    <td className={TABLE.td}>{post.day}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </Surface>
  )
}
