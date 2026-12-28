// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/layout.tsx. See NOTICE.
import 'loopzero-ui/styles.css'
import './globals.css'

import { I18nProvider, ThemeProvider, loopscale } from 'loopzero-ui'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router'

import { Palette } from './components/shell/Palette'
import { Rail } from './components/shell/Rail'
import { setupAttention } from './components/shell/SetupCount'
import { Sidebar } from './components/shell/Sidebar'
import { StatusBar } from './components/shell/StatusBar'
import { inWork, TopBar } from './components/shell/TopBar'
import { ConversationsProvider } from './hooks/use-conversations'
import { WeekProvider } from './hooks/use-week'
import { post } from './lib/api'
import { GO_KEYS } from './lib/commands'
import { CopyProvider, useCopy } from './lib/copy'
import { useEscape, useShortcuts } from './lib/keys'
import { useResource } from './lib/live'
import { useWidthClass, WidthContext, type WidthClass } from './lib/media'
import { QUEUE_CHANGED, waitingCards } from './lib/queue'
import { useSetup } from './lib/setup'
import type { QueueEntry } from '../shared/panel'

/** The title and the favicon say how many items wait, for a tab the owner is not looking at. */
function useTabSigns(count: number) {
  useEffect(() => {
    document.title = count > 0 ? `(${count}) LoopGTM` : 'LoopGTM'
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (!link) {
      link = document.createElement('link')
      link.rel = 'icon'
      document.head.appendChild(link)
    }
    link.href = count > 0 ? '/favicon-attention.svg' : '/favicon.svg'
  }, [count])
}

/** Where the film scenes live, outside the signed in panel. */
export const FILM_PATH = '/film'

export const HIDDEN_KEY = 'loopgtm.menu.hidden'

/** Whether the owner hid the menu last time, kept in the browser. */
function useMenuHidden(): [boolean, (hidden: boolean) => void] {
  const [hidden, set] = useState(() => {
    try {
      return window.localStorage.getItem(HIDDEN_KEY) === '1'
    } catch {
      return false
    }
  })
  return [
    hidden,
    (next) => {
      set(next)
      try {
        window.localStorage.setItem(HIDDEN_KEY, next ? '1' : '0')
      } catch {
        // A browser that keeps nothing still has a menu that works for this visit.
      }
    },
  ]
}

/**
 * The menu that stays beside the page: none on a phone, the rail on a tablet or when the owner hid the
 * menu, the whole menu otherwise.
 */
function Docked({
  width,
  hidden,
  rail,
  menu,
}: {
  width: WidthClass
  hidden: boolean
  rail: ReactNode
  menu: ReactNode
}) {
  if (width === 'compact') return null
  return hidden || width === 'medium' ? rail : menu
}

/** What the page shows: a work page inside its margins, the chat as it is, and a wait before the owner is known. */
function Page({
  signedIn,
  onLogin,
  compact,
  pathname,
}: {
  signedIn: boolean
  onLogin: boolean
  compact: boolean
  pathname: string
}) {
  const { t } = useCopy()
  if (signedIn && inWork(pathname)) {
    return (
      <div className={`mx-auto max-w-[1800px] pb-10 pt-5 ${compact ? 'px-4' : 'px-6'}`}>
        <Outlet />
      </div>
    )
  }
  if (signedIn || onLogin) return <Outlet />
  return <p className="p-6 text-sm text-muted-foreground">{t.layout.loading}</p>
}

/** The frame of every page: the menu on the left, the bar on top, and the way to the login. */
export default function RootLayout() {
  const location = useLocation()
  // A film scene is drawn with demo data for a recording: no menu, no sign in, no request.
  if (location.pathname === FILM_PATH) return <Outlet />
  return (
    <CopyProvider>
      <Shell />
    </CopyProvider>
  )
}

const NOTHING = () => {}
const NO_KEYS: Record<string, string> = {}

function Shell() {
  const { t, language } = useCopy()
  const location = useLocation()
  const navigate = useNavigate()
  const onLogin = location.pathname === '/login'
  const me = useResource<{ owner: boolean; name?: string | null; picture?: string | null }>(
    '/api/panel/me',
    { everyMs: 60_000 },
  )
  // Only the owner may read the setup and the queue: asking before the sign in is known, or for a
  // visitor, would only collect refusals in the browser console.
  const signedIn = me.data?.owner === true
  const setupNow = useSetup({ enabled: signedIn })
  // The cards that wait for the owner's decision, which is what the status bar and the tab title count.
  const queue = useResource<QueueEntry[]>('/api/queue', { everyMs: 30_000, enabled: signedIn })
  const reloadQueue = queue.reload
  useEffect(() => {
    const again = () => void reloadQueue()
    window.addEventListener(QUEUE_CHANGED, again)
    return () => window.removeEventListener(QUEUE_CHANGED, again)
  }, [reloadQueue])
  const setup = setupNow.error || setupNow.signedOut ? undefined : setupAttention(setupNow.report)
  const [menuHidden, setMenuHidden] = useMenuHidden()
  const [searchOnOpen, setSearchOnOpen] = useState(false)
  const width = useWidthClass()
  const compact = width === 'compact'
  // The menu over the page: on a phone, and on a tablet when the rail asks to be opened.
  const [overlay, setOverlay] = useState(false)
  const closeOverlay = useCallback(() => setOverlay(false), [])
  useEscape(closeOverlay)
  // A choice in the menu is a navigation, and a navigation closes it.
  useEffect(() => setOverlay(false), [location.pathname, location.search])
  useEffect(() => {
    if (width === 'expanded') setOverlay(false)
  }, [width])

  useEffect(() => {
    if (me.data && !me.data.owner && !onLogin) void navigate('/login', { replace: true })
    // Someone already signed in has nothing to do on the login, which would show inside the shell.
    if (me.data?.owner && onLogin) void navigate('/', { replace: true })
  }, [me.data, onLogin, navigate])

  const [palette, setPalette] = useState(false)
  const openPalette = useCallback(() => setPalette(true), [])
  const goTo = useCallback((path: string) => void navigate(path), [navigate])
  useShortcuts({
    onPalette: signedIn ? openPalette : NOTHING,
    go: signedIn ? GO_KEYS : NO_KEYS,
    onGo: goTo,
  })

  const waiting = signedIn ? waitingCards(queue.data) : 0
  useTabSigns(waiting)
  const name = me.data?.name || t.layout.ownerName
  const signOut = () =>
    void post('/api/panel/logout').then(() => {
      void me.reload()
      void navigate('/login')
    })

  const menu = (
    <Sidebar
      onToggle={() => {
        setSearchOnOpen(false)
        if (width === 'expanded') setMenuHidden(true)
        else setOverlay(false)
      }}
      startSearching={searchOnOpen}
      name={name}
      picture={me.data?.picture ?? null}
      plan={t.layout.ownerRole}
      onSignOut={signOut}
      setup={setup}
    />
  )

  return (
    <WidthContext.Provider value={width}>
      <ThemeProvider themes={[loopscale]} defaultTheme={loopscale.name} defaultMode="dark">
        <I18nProvider locale={language}>
          <ConversationsProvider>
            <WeekProvider enabled={signedIn}>
              <div
                data-width={width}
                className="flex h-screen overflow-x-hidden bg-background text-foreground"
              >
                {signedIn ? (
                  <Docked
                    width={width}
                    hidden={menuHidden}
                    menu={menu}
                    rail={
                      <Rail
                        onExpand={(search = false) => {
                          setSearchOnOpen(search)
                          if (width === 'medium') setOverlay(true)
                          else setMenuHidden(false)
                        }}
                        name={name}
                        onSignOut={signOut}
                        setup={setup}
                      />
                    }
                  />
                ) : null}
                {signedIn && width !== 'expanded' && overlay ? (
                  <div className="fixed inset-0 z-50 flex">
                    <div className="relative z-10 h-full w-[min(338px,100vw)] [&>aside]:w-full [&>aside]:max-w-none">
                      {menu}
                    </div>
                    <button
                      type="button"
                      aria-label={t.topBar.closeMenu}
                      onClick={closeOverlay}
                      className="flex-1 bg-background/80"
                    />
                  </div>
                ) : null}
                <div className="flex min-w-0 flex-1 flex-col">
                  {signedIn ? (
                    <TopBar onMenu={() => setOverlay(true)} onSearch={openPalette} />
                  ) : null}
                  <main data-loopzero-scroll="main" className="min-h-0 flex-1 overflow-y-auto">
                    <Page
                      signedIn={signedIn}
                      onLogin={onLogin}
                      compact={compact}
                      pathname={location.pathname}
                    />
                  </main>
                  {signedIn && !compact ? (
                    <StatusBar waiting={waiting} projects={setupNow.projects?.length} />
                  ) : null}
                </div>
                {signedIn ? <Palette open={palette} onOpenChange={setPalette} /> : null}
              </div>
            </WeekProvider>
          </ConversationsProvider>
        </I18nProvider>
      </ThemeProvider>
    </WidthContext.Provider>
  )
}
