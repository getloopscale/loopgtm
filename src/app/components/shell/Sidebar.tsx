// Adapted from getloopscale/aifactory (Apache-2.0), src/app/components/shell/Sidebar.tsx. See NOTICE.
import { Avatar, DropdownMenu, ScrollArea } from '@getloopscale/ui'
import {
  ChevronsUpDown,
  BookOpenText,
  SwatchBook,
  CalendarDays,
  FolderKanban,
  Inbox,
  ChartLine,
  Film,
  Megaphone,
  MessageSquareQuote,
  SearchCheck,
  Workflow,
  UsersRound,
  MoreHorizontal,
  PanelLeft,
  Search,
  Settings2,
  SquarePen,
  Trash2,
  Bot as BotIcon,
  LayoutDashboard,
} from 'lucide-react'
import { useState, type ComponentType, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'

import { useConversations } from '../../hooks/use-conversations'
import { useWeek } from '../../hooks/use-week'
import { useCopy } from '../../lib/copy'
import type { Conversation } from '../../lib/conversations'

import { BrandMark } from './BrandMark'
import { ACTIVE, useOnChat, useOnNewChat, usePlace, type Place as PlaceId } from './active'
import { SetupCount, type SetupAttention } from './SetupCount'
import { CHAT_PATH } from '../../lib/paths'

type Icon = ComponentType<{ className?: string }>

const row =
  'relative flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-foreground/80 transition-colors hover:bg-muted/60 hover:text-foreground'
/** The mark of the item the owner is in: the lighter row of `ACTIVE`, and a bar in the accent on its left. */
const HERE = `${ACTIVE} before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-[3px] before:rounded-full before:bg-primary`

/** One place of LoopGTM, in the menu: an icon, a name, and a count when something needs the owner. */
function Place({
  id,
  to,
  icon: Icon,
  label,
  attention,
}: {
  id: PlaceId
  to: string
  icon: Icon
  label: string
  attention?: SetupAttention
}) {
  const { t } = useCopy()
  const active = usePlace() === id
  const working = useWeek().workingIn === id
  return (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      aria-label={
        attention ? `${label}, ${t.menu.setupNeedsAttention(attention.count)}` : undefined
      }
      className={`${row} ${active ? HERE : ''}`}
    >
      <Icon className={`size-4 shrink-0 ${active ? '' : 'opacity-80'}`} />
      <span className="truncate">{label}</span>
      {working ? (
        <span
          role="status"
          aria-label={t.week.workingHere}
          data-week-working=""
          className="relative ml-auto flex size-2"
        >
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:animate-none" />
          <span className="relative inline-flex size-2 rounded-full bg-primary" />
        </span>
      ) : null}
      {attention ? (
        <SetupCount attention={attention} className={working ? 'ml-1.5' : 'ml-auto'} />
      ) : null}
    </Link>
  )
}

/** A saved conversation in the list, with the menu to delete it. */
function ChatRow({ chat, onOpen }: { chat: Conversation; onOpen: () => void }) {
  const { activeId, deleteConversation } = useConversations()
  const { t } = useCopy()
  const active = useOnChat() && chat.id === activeId
  const title = chat.title || t.palette.untitledChat

  return (
    <div className={`group relative rounded-md ${active ? HERE : 'hover:bg-muted/60'}`}>
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        onClick={onOpen}
        className="block h-8 w-full truncate px-2.5 pr-9 text-left text-[13px] leading-8 text-foreground/80"
      >
        {title}
      </button>
      <DropdownMenu>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label={t.chatRow.options(title)}
            className="absolute right-1.5 top-1/2 hidden -translate-y-1/2 rounded-md p-1 text-foreground/70 hover:bg-muted/60 group-hover:block data-[state=open]:block"
          >
            <MoreHorizontal className="size-4" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" className="min-w-40">
          <DropdownMenu.Item
            className="text-destructive"
            onSelect={() => {
              if (window.confirm(t.chatRow.confirmRemove(title))) deleteConversation(chat.id)
            }}
          >
            <Trash2 className="mr-2 size-4" />
            {t.chatRow.remove}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
    </div>
  )
}

const groupTitle =
  'px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-foreground/45'

/** A group of the menu under its name: places of LoopGTM, or conversations. */
function Section({
  title,
  empty,
  action,
  children,
}: {
  title: string
  empty?: string
  action?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="mt-4">
      <div className="flex items-center justify-between">
        <h2 className={groupTitle}>{title}</h2>
        {action}
      </div>
      <div className="space-y-px">
        {children ??
          (empty ? <p className="px-2.5 py-1.5 text-[13px] text-foreground/35">{empty}</p> : null)}
      </div>
    </div>
  )
}

/** The conversations whose title holds the words typed in the search box, newest first as they are kept. */
export function filterChats(chats: Conversation[], filter: string): Conversation[] {
  const words = filter.trim().toLowerCase()
  return words === '' ? chats : chats.filter((c) => c.title.toLowerCase().includes(words))
}

/** Up to two initials of a name: "Ada Lovelace" is AL, "owner" is OW. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters =
    words.length > 1
      ? `${words[0]![0]}${words[words.length - 1]![0]}`
      : (words[0] ?? '').slice(0, 2)
  return letters.toUpperCase()
}

/** The menu on the left: each part of LoopGTM, the way to a new conversation, and the saved chats. */
export function Sidebar({
  onToggle,
  name,
  picture = null,
  plan,
  onSignOut,
  startSearching = false,
  setup,
}: {
  onToggle: () => void
  name: string
  /** The photo from the sign in, served by `/api/panel/avatar`; the initials show without it. */
  picture?: string | null
  plan: string
  onSignOut: () => void
  /** Open with the search box showing, when the owner came from the folded menu's search. */
  startSearching?: boolean
  /** The setup items that are not ok, when the report is known. */
  setup?: SetupAttention
}) {
  const { conversations, historyIsKept, startNewChat, openConversation } = useConversations()
  const { t } = useCopy()
  const navigate = useNavigate()
  const onNewChat = useOnNewChat()
  const [searching, setSearching] = useState(startSearching)
  const [filter, setFilter] = useState('')
  const recent = filterChats(conversations, filter)

  return (
    <aside
      aria-label={t.menu.label}
      className="flex h-full w-64 max-w-[40vw] shrink-0 flex-col border-r border-border bg-card"
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border pl-3 pr-2">
        <Link to="/" className="flex min-w-0 items-center gap-2.5">
          <BrandMark />
          <span className="truncate text-[15px] font-semibold tracking-tight">LoopGTM</span>
        </Link>
        <button
          type="button"
          aria-label={t.menu.hide}
          title={t.menu.hide}
          onClick={onToggle}
          className="rounded-md p-1.5 text-foreground/60 hover:bg-muted/60 hover:text-foreground"
        >
          <PanelLeft className="size-4" />
        </button>
      </div>

      <ScrollArea className="min-h-0 flex-1 px-2 pb-3">
        <nav aria-label={t.menu.main}>
          <Section title={t.menu.groups.workspace}>
            <Place id="overview" to="/" icon={LayoutDashboard} label={t.places.overview} />
            <Place id="projects" to="/projects" icon={FolderKanban} label={t.places.projects} />
            <Place id="bots" to="/bots" icon={BotIcon} label={t.places.bots} />
            <Place id="meetings" to="/meetings" icon={UsersRound} label={t.places.meetings} />
            <Place id="strategy" to="/strategy" icon={BookOpenText} label={t.places.strategy} />
            <Place id="brand" to="/brand" icon={SwatchBook} label={t.places.brand} />
            <Place id="queue" to="/queue" icon={Inbox} label={t.places.queue} />
            <Place id="calendar" to="/calendar" icon={CalendarDays} label={t.places.calendar} />
            <Place id="seo" to="/seo" icon={SearchCheck} label={t.places.seo} />
            <Place id="geo" to="/geo" icon={MessageSquareQuote} label={t.places.geo} />
            <Place id="analytics" to="/analytics" icon={ChartLine} label={t.places.analytics} />
            <Place
              id="influencers"
              to="/influencers"
              icon={Megaphone}
              label={t.places.influencers}
            />
            <Place id="videos" to="/videos" icon={Film} label={t.places.videos} />
            <Place
              id="automations"
              to="/automations"
              icon={Workflow}
              label={t.places.automations}
            />
            <Place
              id="setup"
              to="/setup"
              icon={Settings2}
              label={t.places.setup}
              attention={setup}
            />
          </Section>
        </nav>

        <Section
          title={t.menu.chats}
          action={
            <button
              type="button"
              aria-label={t.menu.searchChats}
              title={t.menu.searchChats}
              aria-pressed={searching}
              onClick={() => setSearching((on) => !on)}
              className="mb-1 rounded-md p-1 text-foreground/50 hover:bg-muted/60 hover:text-foreground"
            >
              <Search className="size-3.5" />
            </button>
          }
        >
          <button
            type="button"
            aria-current={onNewChat ? 'page' : undefined}
            onClick={() => {
              startNewChat()
              void navigate(CHAT_PATH)
            }}
            className={`${row} ${onNewChat ? HERE : ''}`}
          >
            <SquarePen className={`size-4 shrink-0 ${onNewChat ? '' : 'opacity-80'}`} />
            {t.menu.newChat}
          </button>
          {searching ? (
            <input
              autoFocus
              aria-label={t.menu.searchInChats}
              placeholder={t.menu.searchInChats}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2.5 text-[13px] outline-none placeholder:text-foreground/40 focus:border-primary"
            />
          ) : null}
        </Section>
        <Section title={t.menu.recent} empty={filter ? t.menu.noneFound : t.menu.noneYet}>
          {recent.length > 0
            ? recent.map((c) => (
                <ChatRow
                  key={c.id}
                  chat={c}
                  onOpen={() => {
                    openConversation(c.id)
                    void navigate(CHAT_PATH)
                  }}
                />
              ))
            : undefined}
        </Section>
        {historyIsKept ? null : (
          <p role="status" className="mt-3 px-2.5 text-[11px] text-foreground/60">
            {t.menu.notKept}
          </p>
        )}
      </ScrollArea>

      <div className="border-t border-border p-2">
        <DropdownMenu>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label={t.menu.account}
              className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted/60"
            >
              <Avatar className="size-7 text-[11px]">
                {picture ? <Avatar.Image src={picture} alt="" /> : null}
                <Avatar.Fallback>{initials(name)}</Avatar.Fallback>
              </Avatar>
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium">{name}</span>
                <span className="block truncate text-[11px] text-foreground/50">{plan}</span>
              </span>
              <ChevronsUpDown
                aria-hidden
                className="ml-auto size-3.5 shrink-0 text-foreground/40"
              />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="start" side="top" className="min-w-52">
            <DropdownMenu.Item onSelect={onSignOut}>{t.menu.signOut}</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu>
      </div>
    </aside>
  )
}
