import { Alert, Badge, Button } from '@getloopscale/ui'
import {
  Ban,
  History,
  Image,
  Images,
  Palette,
  RotateCcw,
  Shapes,
  Sparkles,
  Type,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'

import {
  CONTRAST_PAIRS,
  contrast,
  formatRatio,
  type BrandKit,
  type BrandPalette,
  type BrandVersionState,
  type BrandVersionView,
  type BrandView,
} from '../../shared/brand'
import type { ProjectView } from '../../shared/panel'
import { ProjectScope } from '../components/ProjectScope'
import { PageHeader, Pane, Quiet, Surface, Workbench } from '../components/ui/Surface'
import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { dateTime } from '../lib/format'
import { useResource } from '../lib/live'

type Mode = 'light' | 'dark'
type FontRole = 'sans' | 'mono'
type Font = BrandKit['fonts']['sans']

const MODES: Mode[] = ['light', 'dark']

const ROLES: (keyof BrandPalette)[] = [
  'background',
  'surface',
  'line',
  'text',
  'textMuted',
  'accent',
  'accentFill',
  'onAccent',
  'accentMark',
]

const BADGE: Record<
  BrandVersionState,
  'success' | 'primary' | 'outline' | 'destructive' | 'warning'
> = {
  active: 'success',
  proposed: 'primary',
  superseded: 'outline',
  rejected: 'destructive',
  stale: 'warning',
}

const FORMAT = { woff2: 'woff2', ttf: 'truetype', otf: 'opentype' } as const

const assetUrl = (id: string) => `/api/brand-assets/${id}`

/** The family a kit font is declared under on this page, apart from LoopGTM's own fonts. */
const pageFamily = (role: FontRole) => `brand-kit-${role}`

/** Whether the kit font may be drawn: a font whose licence nobody confirmed shows its fallback. */
const usable = (font: Font) => font.licence !== 'unknown' && font.files.length > 0

/**
 * The `@font-face` rules of the kit's usable fonts, each file from the asset route. Every value
 * here passed the kit schema: ids are UUIDs and weights are digits, so nothing can close the rule.
 */
function fontFaces(kit: BrandKit): string {
  const fonts: [FontRole, Font | undefined][] = [
    ['sans', kit.fonts.sans],
    ['mono', kit.fonts.mono],
  ]
  return fonts
    .flatMap(([role, font]) =>
      font && usable(font)
        ? font.files.map(
            (f) =>
              `@font-face { font-family: '${pageFamily(role)}'; src: url('${assetUrl(f.assetId)}') format('${FORMAT[f.format]}'); font-weight: ${f.weight}; font-style: ${f.style}; font-display: swap; }`,
          )
        : [],
    )
    .join('\n')
}

function Colours({ kit }: { kit: BrandKit }) {
  const { t } = useCopy()
  return (
    <Surface title={t.brand.colors} icon={Palette}>
      <div className="grid gap-4 p-4 md:grid-cols-2">
        {MODES.map((mode) => {
          const colors = kit.colors[mode]
          return (
            <div key={mode} className="space-y-3">
              <h3 className="text-sm font-semibold">{t.brand.modes[mode]}</h3>
              <ul aria-label={t.brand.modes[mode]} className="grid grid-cols-1 gap-1.5">
                {ROLES.map((role) => (
                  <li key={role} className="flex items-center gap-2 text-sm">
                    <span
                      aria-hidden
                      className="size-6 shrink-0 rounded-md border border-border"
                      style={{ background: colors[role] }}
                    />
                    <span className="min-w-0 flex-1 truncate">{t.brand.roles[role]}</span>
                    <span className="font-mono text-xs text-muted-foreground">{colors[role]}</span>
                  </li>
                ))}
              </ul>
              <div>
                <h4 className="mb-1 text-xs font-medium text-muted-foreground">
                  {t.brand.contrastTitle}
                </h4>
                <ul className="space-y-1">
                  {CONTRAST_PAIRS.map(({ fg, bg, min }) => (
                    <li key={`${fg}-${bg}`} className="flex items-center gap-2 text-xs">
                      <span
                        aria-hidden
                        className="grid h-6 w-9 shrink-0 place-items-center rounded border border-border font-semibold"
                        style={{ background: colors[bg], color: colors[fg] }}
                      >
                        Aa
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {t.brand.contrastPair(t.brand.roles[fg], t.brand.roles[bg])}
                      </span>
                      <span className="font-mono tabular-nums">
                        {`${formatRatio(contrast(colors[fg], colors[bg]))}:1`}
                      </span>
                      <span className="text-muted-foreground">{t.brand.needs(min)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )
        })}
      </div>
    </Surface>
  )
}

function Specimen({ role, font }: { role: FontRole; font: Font }) {
  const { t } = useCopy()
  const drawn = usable(font)
  return (
    <li className="space-y-1 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{t.brand.fontRoles[role]}</span>
        <span className="text-sm text-foreground">{font.family}</span>
        <span>
          {t.brand.licence}: {font.licence}
        </span>
        <span>
          {t.brand.fallback}: <span className="font-mono">{font.fallback}</span>
        </span>
      </div>
      <p
        className="text-2xl"
        style={{
          fontFamily: drawn ? `'${pageFamily(role)}', ${font.fallback}` : font.fallback,
        }}
      >
        {t.brand.specimen}
      </p>
      {font.licence === 'unknown' ? (
        <p className="text-xs text-warning">{t.brand.licenceUnknown}</p>
      ) : null}
    </li>
  )
}

function Fonts({ kit }: { kit: BrandKit }) {
  const { t } = useCopy()
  return (
    <Surface title={t.brand.fonts} icon={Type}>
      <style>{fontFaces(kit)}</style>
      <ul className="divide-y divide-border">
        <Specimen role="sans" font={kit.fonts.sans} />
        {kit.fonts.mono ? <Specimen role="mono" font={kit.fonts.mono} /> : null}
      </ul>
    </Surface>
  )
}

function Logos({ kit }: { kit: BrandKit }) {
  const { t } = useCopy()
  const ids: Record<Mode, string | undefined> = { light: kit.logos.onLight, dark: kit.logos.onDark }
  return (
    <Surface title={t.brand.logos} icon={Image}>
      <div className="grid gap-3 p-4 sm:grid-cols-2">
        {MODES.map((mode) => {
          const id = ids[mode]
          return (
            <div
              key={mode}
              className="grid h-28 place-items-center rounded-lg border border-border p-4"
              style={{ background: kit.colors[mode].background, color: kit.colors[mode].text }}
            >
              {id ? (
                <img
                  src={assetUrl(id)}
                  alt={t.brand.logoOn[mode]}
                  className="max-h-12 max-w-full"
                />
              ) : (
                <span className="text-xs">{t.brand.noLogo}</span>
              )}
            </div>
          )
        })}
      </div>
    </Surface>
  )
}

function Symbols({ kit, projectId }: { kit: BrandKit; projectId: string }) {
  const { t } = useCopy()
  return (
    <Surface title={t.brand.symbols} icon={Shapes} count={kit.symbols.length}>
      {kit.symbols.length === 0 ? (
        <Quiet>{t.brand.noSymbols}</Quiet>
      ) : (
        <ul className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 lg:grid-cols-4">
          {kit.symbols.map((symbol) => (
            <li key={symbol.name} className="space-y-1">
              <div
                className="overflow-hidden rounded-lg border border-border"
                style={{ background: kit.cover.background }}
              >
                <img
                  src={`/api/projects/${projectId}/brand/symbols/${symbol.name}.svg`}
                  alt={symbol.alt}
                  loading="lazy"
                  className="aspect-square w-full"
                />
              </div>
              <p className="font-mono text-xs">{symbol.name}</p>
              <p className="text-xs text-muted-foreground">{symbol.meaning}</p>
            </li>
          ))}
        </ul>
      )}
    </Surface>
  )
}

function RuleList({ title, rules }: { title: string; rules: string[] }) {
  const { t } = useCopy()
  return (
    <div className="space-y-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.brand.noRules}</p>
      ) : (
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Imagery({ kit }: { kit: BrandKit }) {
  const { t } = useCopy()
  return (
    <Surface title={t.brand.imagery} icon={Ban} padded>
      <div className="space-y-1">
        <h3 className="text-xs font-medium text-muted-foreground">{t.brand.banned}</h3>
        {kit.imagery.banned.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.brand.noRules}</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {kit.imagery.banned.map((item) => (
              <li key={item}>
                <Badge variant="outline">{item}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
      <RuleList title={t.brand.imageryRules} rules={kit.imagery.rules} />
      <RuleList title={t.brand.motionRules} rules={kit.motion.rules} />
      <div className="space-y-1">
        <h3 className="text-xs font-medium text-muted-foreground">{t.brand.videoMode}</h3>
        <p className="text-sm">
          {kit.video?.mode === 'dark' ? t.brand.videoDark : t.brand.videoLight}
        </p>
      </div>
    </Surface>
  )
}

function VersionRow({
  version,
  canRestore,
  onRestore,
}: {
  version: BrandVersionView
  canRestore: boolean
  onRestore: () => void
}) {
  const { t, language } = useCopy()
  return (
    <li className="space-y-1 px-4 py-2.5">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">{t.brand.version(version.number)}</span>
        <Badge variant={BADGE[version.state]}>{t.brand.state[version.state]}</Badge>
        {canRestore && version.state === 'superseded' ? (
          <Button size="sm" variant="secondary" className="ml-auto" onClick={onRestore}>
            <RotateCcw aria-hidden className="size-3.5" />
            {t.brand.restore}
          </Button>
        ) : null}
      </div>
      <p className="text-sm">{version.summary}</p>
      <p className="font-mono text-[11px] text-muted-foreground">
        {[
          t.brand.origin[version.origin],
          version.author,
          dateTime(version.createdAt, language),
        ].join(' · ')}
      </p>
    </li>
  )
}

function ProjectBrand({ project, choice }: { project: ProjectView; choice: ReactNode }) {
  const { t } = useCopy()
  const path = `/api/projects/${project.id}/brand`
  const brand = useResource<BrandView>(path, { everyMs: 30_000 })
  const [message, setMessage] = useState<string>()
  const [generation, setGeneration] = useState<'idle' | 'starting' | 'queued'>('idle')
  const canEdit = project.role === 'owner' || project.role === 'editor'

  async function restore(version: BrandVersionView) {
    if (!window.confirm(t.brand.restoreConfirm(version.number))) return
    setMessage(undefined)
    try {
      await post(`${path}/versions/${version.id}/restore`)
      await brand.refresh()
    } catch (e) {
      setMessage(`${t.brand.restoreError}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  async function generate() {
    setMessage(undefined)
    setGeneration('starting')
    try {
      await post(`${path}/generate`)
      setGeneration('queued')
    } catch (e) {
      setGeneration('idle')
      setMessage(`${t.brand.generateError}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const view = brand.data
  const active = view?.active
  return (
    <>
      <Pane>
        {brand.error ? (
          <Alert intent="destructive" title={t.brand.loadError} description={brand.error} />
        ) : null}
        {!view ? (
          <Surface label={t.brand.summary}>
            <Quiet role="status">{t.brand.loading}</Quiet>
          </Surface>
        ) : !active ? (
          <Surface label={t.brand.summary} padded>
            <p className="text-sm text-muted-foreground">{t.brand.empty}</p>
          </Surface>
        ) : (
          <>
            <Colours kit={active.kit} />
            <Fonts kit={active.kit} />
            <Logos kit={active.kit} />
            <Symbols kit={active.kit} projectId={project.id} />
            <Imagery kit={active.kit} />
            <Surface title={t.brand.previews} icon={Images}>
              <Quiet>{t.brand.previewsLater}</Quiet>
            </Surface>
          </>
        )}
      </Pane>
      <Pane>
        <Surface
          title={t.brand.history}
          icon={History}
          lede={active ? t.brand.active(active.number) : undefined}
          action={choice}
        >
          {canEdit ? (
            <div className="space-y-2 border-b border-border p-3">
              <Button
                size="sm"
                variant="secondary"
                disabled={generation === 'starting'}
                onClick={() => void generate()}
              >
                <Sparkles aria-hidden className="size-3.5" />
                {generation === 'starting' ? t.brand.generating : t.brand.generate}
              </Button>
              {generation === 'queued' ? (
                <p role="status" className="text-xs text-muted-foreground">
                  {t.brand.generateQueued}
                </p>
              ) : null}
            </div>
          ) : null}
          {message ? (
            <div className="p-3">
              <Alert intent="destructive" title={message} />
            </div>
          ) : null}
          {view && view.versions.length > 0 ? (
            <ul className="divide-y divide-border">
              {view.versions.map((version) => (
                <VersionRow
                  key={version.id}
                  version={version}
                  canRestore={canEdit}
                  onRestore={() => void restore(version)}
                />
              ))}
            </ul>
          ) : (
            <Quiet>{view ? t.brand.noVersions : t.brand.loading}</Quiet>
          )}
        </Surface>
      </Pane>
    </>
  )
}

/**
 * The project's brand kit: colours, type, logos, symbols and rules, its history, and a button that
 * generates a new version from the site.
 */
export default function BrandPage() {
  const { t } = useCopy()
  return (
    <Workbench
      columns="grid-cols-[minmax(0,1fr)_340px]"
      header={<PageHeader title={t.brand.heading} lede={t.brand.lede} />}
    >
      <ProjectScope label={t.brand.summary} empty={t.brand.noProject}>
        {({ project, choice }) => (
          <ProjectBrand key={project.id} project={project} choice={choice} />
        )}
      </ProjectScope>
    </Workbench>
  )
}
