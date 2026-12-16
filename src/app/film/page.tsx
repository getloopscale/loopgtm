import { ThemeProvider } from 'loopzero-ui'
import { useEffect } from 'react'
import { useSearchParams } from 'react-router'

import { TeamMember } from '../bots/page'
import { Surface } from '../components/ui/Surface'
import { CopyProvider, type Language, useCopy } from '../lib/copy'
import { MeetingRoom } from '../meetings/MeetingChat'
import { WaitingCard } from '../queue/page'
import { loopscale, THEMES } from '../theme'

import { acmeMeeting, acmeQueueEntry, acmeTeam } from './acme'

/** The screens a film can record, each drawn by the panel's own components. */
export const FILM_SCENES = ['team', 'meeting', 'queue'] as const
export type FilmScene = (typeof FILM_SCENES)[number]

function sceneOf(value: string | null): FilmScene | null {
  return FILM_SCENES.find((scene) => scene === value) ?? null
}

function languageOf(value: string | null): Language {
  return value === 'pt-BR' ? 'pt-BR' : 'en'
}

/** A count from the address, or undefined to show everything. */
function stepOf(value: string | null): number | undefined {
  if (value === null || !/^\d{1,3}$/.test(value)) return undefined
  return Number(value)
}

const NOTHING = () => {}
const DECIDED = () => Promise.resolve()

function Scene({ scene, step }: { scene: FilmScene; step: number | undefined }) {
  const { t, language } = useCopy()
  if (scene === 'team') {
    const team = acmeTeam(language)
    return (
      <Surface title={t.bots.team}>
        <ul aria-label={t.bots.team} className="flex flex-col gap-0.5 p-2">
          {team.slice(0, step ?? team.length).map((bot) => (
            <TeamMember
              key={bot.handle}
              bot={bot}
              open={false}
              working={bot.handle === 'quill'}
              onOpen={NOTHING}
            />
          ))}
        </ul>
      </Surface>
    )
  }
  if (scene === 'meeting') {
    return (
      <MeetingRoom view={acmeMeeting(language, step)} base="" onChanged={NOTHING} only="thread" />
    )
  }
  return (
    <ul>
      <WaitingCard entry={acmeQueueEntry(language)} onDecide={DECIDED} />
    </ul>
  )
}

/**
 * A screen of the panel drawn with the demo company's data, for the studio to record. It reads
 * `scene`, `lang` (`en` or `pt-BR`), `mode` (`dark` or `light`) and `step` (how many entries to show) from the address, asks
 * the server for nothing, and needs no sign in.
 */
export default function FilmPage() {
  const [params] = useSearchParams()
  const scene = sceneOf(params.get('scene'))
  const language = languageOf(params.get('lang'))
  const step = stepOf(params.get('step'))
  const mode = params.get('mode') === 'light' ? 'light' : 'dark'
  // The newest entry is what a film shows, so the scene keeps its end in view.
  useEffect(() => {
    window.scrollTo({ top: document.body.scrollHeight })
  }, [scene, step])
  return (
    // Each mode keeps its own storage, so a scene never takes the mode of the one recorded before
    // it, nor of the owner's panel in the same browser, and ignores the computer's preference.
    <ThemeProvider
      themes={THEMES}
      defaultTheme={loopscale.name}
      defaultMode={mode}
      respectSystemMode={false}
      storageKey={`loopgtm-film-${mode}`}
    >
      <CopyProvider fixed={language}>
        <main data-film-scene={scene ?? ''} className="mx-auto max-w-3xl p-4">
          {scene ? (
            <Scene scene={scene} step={step} />
          ) : (
            <p role="alert" className="text-sm text-muted-foreground">
              {`Unknown scene. Use one of: ${FILM_SCENES.join(', ')}.`}
            </p>
          )}
        </main>
      </CopyProvider>
    </ThemeProvider>
  )
}
