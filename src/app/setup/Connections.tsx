import { Badge } from '@getloopscale/ui'
import { Share2 } from 'lucide-react'

import { PlatformMark } from '../components/ui/PlatformMark'
import { Quiet, Surface, TABLE } from '../components/ui/Surface'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

type Connection = {
  platform: 'linkedin' | 'x'
  configured: boolean
  connected: boolean
  connectPath: string
}

const NAMES: Record<Connection['platform'], string> = { linkedin: 'LinkedIn', x: 'X' }

/** The social accounts approved cards publish to, and a way to connect each one. */
export function Connections() {
  const { t } = useCopy()
  const c = t.connections
  const list = useResource<Connection[]>('/api/connections', { everyMs: 60_000 })
  return (
    <Surface title={c.heading} icon={Share2} lede={c.lede} padded>
      {list.error ? <Quiet>{list.error}</Quiet> : null}
      {list.data ? (
        <table aria-label={c.heading} className={TABLE.table}>
          <tbody>
            {list.data.map((row) => {
              const name = NAMES[row.platform]
              return (
                <tr key={row.platform} aria-label={name} className={TABLE.row}>
                  <td className={TABLE.td}>
                    <span className="flex items-center gap-3">
                      <PlatformMark platform={row.platform} />
                      <span className="font-medium">{name}</span>
                    </span>
                  </td>
                  <td className={TABLE.td}>
                    <Badge
                      variant={
                        !row.configured ? 'outline' : row.connected ? 'success' : 'destructive'
                      }
                      className="whitespace-nowrap"
                    >
                      {!row.configured
                        ? c.notConfigured
                        : row.connected
                          ? c.connected
                          : c.notConnected}
                    </Badge>
                  </td>
                  <td className={`${TABLE.td} text-right`}>
                    {row.configured ? (
                      <a href={row.connectPath} className="text-sm underline underline-offset-2">
                        {row.connected ? c.reconnect(name) : c.connect(name)}
                      </a>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : null}
    </Surface>
  )
}
