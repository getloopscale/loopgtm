import { NewBotDialog as KitDialog } from 'loopzero-ui/new-bot-dialog'

import { botFace } from '../../shared/bot-look'
import type { BotTemplateView, BotView } from '../../shared/panel'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'

const MIN_DESCRIPTION = 10

/**
 * The window that adds a bot to the team. The owner starts from a suggested teammate, whose job is
 * written already, or names a bot and says what it should do; either way the owner picks its name
 * and face and watches the face change while picking.
 */
export function NewBotDialog({
  base,
  templates,
  onClose,
  onCreated,
}: {
  base: string
  templates: readonly BotTemplateView[]
  onClose: () => void
  onCreated: (handle: string) => Promise<void>
}) {
  const { t } = useCopy()
  const c = t.bots
  return (
    <KitDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      templates={templates.map(({ id, name, role, look }) => ({
        id,
        name,
        role,
        face: botFace({ handle: id, stage: '', preset: false, look }),
      }))}
      minDescriptionLength={MIN_DESCRIPTION}
      onCreate={async (request) => {
        const job =
          request.kind === 'template'
            ? { template: request.templateId }
            : { description: request.description }
        const bot = await post<BotView>(`${base}/bots`, {
          ...job,
          name: request.name,
          look: request.face,
        })
        await onCreated(bot.handle)
      }}
      labels={{
        title: c.newBot,
        description: c.newBotLede,
        name: c.name,
        start: c.suggested,
        job: c.whatItDoes,
        jobHint: c.describeHint,
        create: c.addToTeam,
        creating: c.designing,
        error: c.createError,
      }}
    />
  )
}
