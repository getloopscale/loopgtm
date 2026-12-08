import { Alert } from '@getloopscale/ui'
import { useSearchParams } from 'react-router'

import type { AnswerView } from '../../shared/panel'
import { AnalyzedAnswerView } from '../components/AnalyzedAnswer'
import { ProjectScope } from '../components/ProjectScope'
import { PageHeader, Quiet, READABLE, Surface } from '../components/ui/Surface'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'

function StoredAnswer({ projectId, messageId }: { projectId: string; messageId: string }) {
  const { t, language } = useCopy()
  const c = t.answer
  const stored = useResource<{ answer: AnswerView }>(
    `/api/projects/${projectId}/answers/${messageId}`,
    { everyMs: 600_000 },
  )
  if (stored.error)
    return <Alert intent="destructive" title={c.notFound} description={stored.error} />
  if (!stored.data) return <Quiet role="status">{c.loading}</Quiet>
  const { answer } = stored.data
  return (
    <Surface label={c.title} padded>
      <p className="mb-3 text-sm text-muted-foreground">
        {c.from(`${answer.bot.name} (@${answer.bot.handle})`, dateTime(answer.createdAt, language))}
      </p>
      <AnalyzedAnswerView answer={answer} />
    </Surface>
  )
}

/**
 * `/answers?project=<id>&message=<id>`: one analyst answer with where each number came from. The
 * chat apps link here under every answer that cites numbers.
 */
export default function AnswersPage() {
  const { t } = useCopy()
  const [params] = useSearchParams()
  const messageId = params.get('message')
  return (
    <div className={`flex flex-col gap-4 ${READABLE}`}>
      <PageHeader title={t.answer.title} />
      <ProjectScope label={t.answer.title} empty={t.answer.notFound}>
        {({ project }) =>
          messageId ? (
            <StoredAnswer key={messageId} projectId={project.id} messageId={messageId} />
          ) : (
            <Quiet>{t.answer.notFound}</Quiet>
          )
        }
      </ProjectScope>
    </div>
  )
}
