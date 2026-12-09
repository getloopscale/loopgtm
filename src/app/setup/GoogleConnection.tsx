import { Alert, Button } from '@getloopscale/ui'
import { KeyRound } from 'lucide-react'

import type { GoogleStatus } from '../../shared/panel'
import { Quiet, Surface, TABLE } from '../components/ui/Surface'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

const PERMISSIONS = ['searchConsole', 'analytics', 'ads'] as const

/**
 * The owner's Google account: whether it is connected, which permissions it grants, and a way to
 * connect it again at any time, since a permission LoopGTM adds later needs a new sign in.
 */
export function GoogleConnection() {
  const { t } = useCopy()
  const g = t.googleConnection
  const status = useResource<GoogleStatus>('/api/google/status', { everyMs: 60_000 })
  const data = status.data
  const connectPath = data && 'connectPath' in data ? data.connectPath : null
  const again = data?.state === 'connected' || data?.state === 'failed'
  const missing = data?.state === 'connected' ? PERMISSIONS.filter((p) => !data.permissions[p]) : []
  return (
    <Surface
      title={g.heading}
      icon={KeyRound}
      lede={g.lede}
      action={
        connectPath ? (
          <Button
            asChild
            size="sm"
            variant={again && missing.length === 0 ? 'secondary' : 'primary'}
          >
            <a href={connectPath}>{again ? g.reconnect : g.connect}</a>
          </Button>
        ) : undefined
      }
      padded
    >
      {status.error ? <Quiet>{status.error}</Quiet> : null}
      {data?.state === 'not_configured' ? (
        <Quiet>{g.notConfigured(data.missing.join(', '))}</Quiet>
      ) : null}
      {data?.state === 'not_connected' ? <Quiet>{g.notConnected}</Quiet> : null}
      {data?.state === 'failed' ? <Quiet>{g.failed(data.error)}</Quiet> : null}
      {missing.length > 0 ? (
        <Alert
          intent="warning"
          title={g.missingTitle}
          description={g.missingDescription(missing.map((p) => g.permissions[p]).join(', '))}
        />
      ) : null}
      {data?.state === 'connected' ? (
        <table aria-label={g.heading} className={TABLE.table}>
          <tbody>
            {PERMISSIONS.map((p) => (
              <tr key={p} aria-label={g.permissions[p]} className={TABLE.row}>
                <td className={TABLE.td}>{g.permissions[p]}</td>
                <td className={`${TABLE.td} text-right`}>
                  {data.permissions[p] ? g.granted : g.missing}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Surface>
  )
}
