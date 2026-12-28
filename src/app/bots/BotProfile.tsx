import { Checkbox } from '@getloopscale/ui'
import { BotProfileForm } from 'loopzero-ui/bot-profile-form'
import { useState } from 'react'

import { botFace } from '../../shared/bot-look'
import type { BotView } from '../../shared/panel'
import { START_TASKS } from '../../shared/tasks'
import { patch } from '../lib/api'
import { useCopy } from '../lib/copy'

/** Where the owner changes a bot's name, face, role, voice, what it does and whether it is on. */
export function BotProfile({
  base,
  bot,
  onSaved,
}: {
  base: string
  bot: BotView
  onSaved: () => Promise<void>
}) {
  const { t } = useCopy()
  const c = t.bots
  const [tasks, setTasks] = useState<string[]>(bot.tasks)
  return (
    <BotProfileForm
      className="p-4"
      defaultValue={{
        name: bot.name,
        role: bot.role,
        voice: bot.voice,
        instructions: bot.instructions,
        // A bot with no face picked yet shows the one it is drawn with, so the picker starts from it.
        face: botFace(bot),
        enabled: bot.enabled,
      }}
      maxLengths={{ name: 60, role: 200, voice: 4000, instructions: 4000 }}
      onSave={async ({ face, ...profile }) => {
        await patch(`${base}/bots/${bot.handle}`, { ...profile, look: face, tasks })
        await onSaved()
      }}
      labels={{ role: c.role, instructions: c.instructions, error: c.saveError }}
    >
      <fieldset className="min-w-0">
        <legend className="mb-2 text-body-sm font-medium">{c.tasks}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {START_TASKS.map((task) => (
            <label key={task} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={tasks.includes(task)}
                onCheckedChange={(on) =>
                  setTasks(on === true ? [...tasks, task] : tasks.filter((x) => x !== task))
                }
              />
              {task}
            </label>
          ))}
        </div>
      </fieldset>
    </BotProfileForm>
  )
}
