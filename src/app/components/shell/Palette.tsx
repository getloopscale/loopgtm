// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/Palette.tsx. See NOTICE.
import { CommandPalette } from '@getloopscale/ui'
import { useTheme } from 'loopzero-ui'
import { useMemo } from 'react'
import { useNavigate } from 'react-router'

import { useConversations } from '../../hooks/use-conversations'
import { commands, targetOf } from '../../lib/commands'
import { useCopy } from '../../lib/copy'
import { CHAT_PATH } from '../../lib/paths'

/**
 * The palette: every place, the actions that work from anywhere and the saved conversations, found by typing.
 * Everything it lists is already in the page, so it asks the server for nothing.
 */
export function Palette({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t, language, setLanguage } = useCopy()
  const { mode, toggleMode } = useTheme()
  const { conversations, openConversation } = useConversations()
  const navigate = useNavigate()

  const items = useMemo(
    () => commands({ t, dark: mode === 'dark', chats: conversations }),
    [t, mode, conversations],
  )

  const choose = (id: string) => {
    const target = targetOf(id)
    if (!target) return
    if ('to' in target) void navigate(target.to)
    else if ('chat' in target) {
      openConversation(target.chat)
      void navigate(CHAT_PATH)
    } else if (target.action === 'theme') toggleMode()
    else setLanguage(language === 'en' ? 'pt-BR' : 'en')
  }

  return (
    <CommandPalette
      open={open}
      onOpenChange={onOpenChange}
      items={items}
      onSelect={choose}
      placeholder={t.palette.placeholder}
      emptyMessage={t.palette.empty}
    />
  )
}
