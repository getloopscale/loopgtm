import type { ChatgptConnection, ProjectView, SetupReport } from '../../shared/panel'

import { useResource } from './live'

/**
 * What LoopGTM still needs, read from what the server already answers: the ChatGPT connection and the
 * list of projects. Undefined until both are known, so nothing is called missing before it was read.
 */
export function setupReport(
  connection: ChatgptConnection | undefined,
  projects: ProjectView[] | undefined,
): SetupReport | undefined {
  if (!connection || !projects) return undefined
  const items: SetupReport['items'] = [
    { id: 'chatgpt', status: connection.connected ? 'ok' : 'missing' },
    { id: 'project', status: projects.length > 0 ? 'ok' : 'missing' },
  ]
  return { ready: items.every((item) => item.status === 'ok'), items }
}

/** The setup report, kept fresh, with the two reads it is made of. */
export function useSetup({ enabled = true }: { enabled?: boolean } = {}) {
  const connection = useResource<ChatgptConnection>('/api/panel/chatgpt', {
    everyMs: 30_000,
    enabled,
  })
  const projects = useResource<ProjectView[]>('/api/projects', { everyMs: 60_000, enabled })
  return {
    report: setupReport(connection.data, projects.data),
    projects: projects.data,
    error: connection.error ?? projects.error,
    signedOut: connection.signedOut || projects.signedOut,
    reload: () => Promise.all([connection.reload(), projects.reload()]).then(() => undefined),
  }
}
