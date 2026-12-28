// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/TopBar.tsx. See NOTICE.
import { Button } from '@getloopscale/ui'
import { useTheme } from 'loopzero-ui'
import { ChevronRight, Languages, Menu, Moon, Search, Sun } from 'lucide-react'
import { NavLink, useLocation } from 'react-router'

import { useCopy } from '../../lib/copy'
import { useWidth } from '../../lib/media'
import { CHAT_PATH } from '../../lib/paths'

import { crumbs } from './crumbs'

/** Where in the app a path is: the conversation, or LoopGTM's own pages. */
export const inWork = (path: string) => path !== CHAT_PATH

const tab = (active: boolean) =>
  `rounded-md px-3 py-1 text-[13px] font-medium transition-colors ${active ? 'bg-background text-foreground shadow-sm' : 'text-foreground/60 hover:text-foreground'}`

const tool =
  'flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-foreground/75 transition-colors hover:bg-muted/60 hover:text-foreground'

/**
 * The bar over the page: the two halves of the app and where the owner is on the left; the search, the
 * language and the theme on the right.
 */
export function TopBar({
  onMenu,
  onSearch,
}: {
  onMenu?: () => void
  /** Opens the palette. The button says the key that does the same. */
  onSearch?: () => void
}) {
  const compact = useWidth() === 'compact'
  const { mode, toggleMode } = useTheme()
  const { t, language, setLanguage } = useCopy()
  const { pathname } = useLocation()
  const work = inWork(pathname)
  const trail = crumbs(pathname, t)
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-card px-4">
      {compact && onMenu ? (
        <Button
          variant="ghost"
          size="icon"
          type="button"
          aria-label={t.topBar.openMenu}
          onClick={onMenu}
        >
          <Menu className="size-[18px]" />
        </Button>
      ) : null}
      <div
        role="tablist"
        aria-label={t.topBar.part}
        className="flex shrink-0 rounded-lg bg-muted p-0.5"
      >
        <NavLink to={CHAT_PATH} role="tab" aria-selected={!work} className={tab(!work)}>
          {t.topBar.chat}
        </NavLink>
        <NavLink to="/" end role="tab" aria-selected={work} className={tab(work)}>
          {t.topBar.work}
        </NavLink>
      </div>
      {work && trail.length > 0 && !compact ? (
        <nav aria-label={t.topBar.where} className="min-w-0 border-l border-border pl-3">
          <ol className="flex min-w-0 items-center gap-1 text-[13px]">
            {trail.map((name, index) => (
              <li key={`${index}-${name}`} className="flex min-w-0 items-center gap-1">
                {index > 0 ? (
                  <ChevronRight aria-hidden className="size-3.5 shrink-0 text-foreground/30" />
                ) : null}
                <span
                  aria-current={index === trail.length - 1 ? 'page' : undefined}
                  className={`truncate ${index === trail.length - 1 ? 'font-medium text-foreground' : 'text-foreground/55'}`}
                >
                  {name}
                </span>
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {onSearch ? (
          <button
            type="button"
            aria-label={t.palette.open}
            title={t.palette.open}
            aria-keyshortcuts="Control+K Meta+K"
            onClick={onSearch}
            className={`mr-1 border border-border ${tool}`}
          >
            <Search className="size-4" />
            {compact ? null : (
              <>
                {t.palette.search}
                <kbd className="rounded border border-border px-1 font-mono text-[11px] text-foreground/60">
                  {t.palette.key}
                </kbd>
              </>
            )}
          </button>
        ) : null}
        <button
          type="button"
          aria-label={t.topBar.switchLanguage}
          title={t.topBar.switchLanguage}
          onClick={() => setLanguage(language === 'en' ? 'pt-BR' : 'en')}
          className={tool}
        >
          <Languages className="size-4" />
          {compact ? null : t.topBar.languageName}
        </button>
        <button
          type="button"
          aria-label={mode === 'dark' ? t.topBar.lightTheme : t.topBar.darkTheme}
          onClick={toggleMode}
          className={tool}
        >
          {mode === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </button>
      </div>
    </header>
  )
}
