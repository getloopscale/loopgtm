import { Alert, Badge, Button, Input } from '@getloopscale/ui'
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
  Upload,
} from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'

import {
  CONTRAST_PAIRS,
  contrast,
  formatRatio,
  type BrandKit,
  type BrandPalette,
  type BrandUpload,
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

const SELECT =
  'h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground disabled:opacity-50'

const LICENCES: Font['licence'][] = ['OFL-1.1', 'Apache-2.0', 'owner-confirmed', 'unknown']

/** The declared format of a font file, from its extension, or null for any other file. */
function fontFormat(name: string): keyof typeof FORMAT | null {
  const extension = name.split('.').pop()?.toLowerCase()
  return extension === 'woff2' || extension === 'ttf' || extension === 'otf' ? extension : null
}

/** A file's bytes as base64, without the `data:` prefix the reader puts in front. */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const url = String(reader.result)
      resolve(url.slice(url.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error(`Could not read ${file.name}`))
    reader.readAsDataURL(file)
  })
}

/** Where an upload goes, and what to do once the new version exists. */
type UploadTarget = { path: string; onUploaded: () => Promise<unknown> }

/** Sends one upload, with its busy state and the error to show beside the form. */
function useUpload({ path, onUploaded }: UploadTarget) {
  const { t } = useCopy()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  async function send(build: () => Promise<BrandUpload>): Promise<boolean> {
    setBusy(true)
    setError(undefined)
    try {
      await post(`${path}/uploads`, await build())
      await onUploaded()
      return true
    } catch (e) {
      setError(`${t.brand.uploadError}: ${e instanceof Error ? e.message : String(e)}`)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, send }
}

function FileField({ accept, onFile }: { accept: string; onFile: (file: File | null) => void }) {
  const { t } = useCopy()
  return (
    <label className="text-sm">
      <span className="block">{t.brand.file}</span>
      <input
        type="file"
        aria-label={t.brand.file}
        accept={accept}
        onChange={(e) => onFile(e.target.files?.[0] ?? null)}
        className="mt-1 block max-w-full text-sm"
      />
    </label>
  )
}

function UploadFooter({ busy, error, help }: { busy: boolean; error?: string; help: string }) {
  const { t } = useCopy()
  return (
    <>
      <div className="flex w-full flex-wrap items-center gap-2">
        <Button type="submit" size="sm" variant="secondary" disabled={busy}>
          <Upload aria-hidden className="size-3.5" />
          {busy ? t.brand.uploading : t.brand.upload}
        </Button>
        <p className="text-xs text-muted-foreground">{help}</p>
      </div>
      {error ? (
        <p role="alert" className="w-full text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
}

/** A font file for the sans family: same family adds or replaces a weight, another replaces it. */
function FontUpload({ kit, target }: { kit: BrandKit; target: UploadTarget }) {
  const { t } = useCopy()
  const upload = useUpload(target)
  const [file, setFile] = useState<File | null>(null)
  const [inputKey, setInputKey] = useState(0)
  const [family, setFamily] = useState(kit.fonts.sans.family)
  const [weight, setWeight] = useState('400')
  const [style, setStyle] = useState<'normal' | 'italic'>('normal')
  const [licence, setLicence] = useState<Font['licence']>(kit.fonts.sans.licence)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!file) return upload.setError(t.brand.noFile)
    const format = fontFormat(file.name)
    if (!format) return upload.setError(t.brand.fontFormat)
    const sent = await upload.send(async () => ({
      kind: 'font',
      family: family.trim(),
      weight: weight.trim(),
      style,
      licence,
      format,
      data: await readBase64(file),
    }))
    if (sent) {
      setFile(null)
      setInputKey((k) => k + 1)
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="flex flex-wrap items-end gap-2 border-t border-border p-4"
    >
      <FileField key={inputKey} accept=".woff2,.ttf,.otf" onFile={setFile} />
      <label className="text-sm">
        <span className="block">{t.brand.family}</span>
        <Input
          aria-label={t.brand.family}
          value={family}
          onChange={(e) => setFamily(e.target.value)}
          className="mt-1 w-44"
        />
      </label>
      <label className="text-sm">
        <span className="block">{t.brand.weight}</span>
        <Input
          aria-label={t.brand.weight}
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
          placeholder="400"
          className="mt-1 w-24"
        />
      </label>
      <label className="text-sm">
        <span className="block">{t.brand.fontStyle}</span>
        <select
          aria-label={t.brand.fontStyle}
          value={style}
          onChange={(e) => setStyle(e.target.value === 'italic' ? 'italic' : 'normal')}
          className={`${SELECT} mt-1`}
        >
          <option value="normal">{t.brand.fontStyles.normal}</option>
          <option value="italic">{t.brand.fontStyles.italic}</option>
        </select>
      </label>
      <label className="text-sm">
        <span className="block">{t.brand.licence}</span>
        <select
          aria-label={t.brand.licence}
          value={licence}
          onChange={(e) => setLicence(LICENCES.find((l) => l === e.target.value) ?? 'unknown')}
          className={`${SELECT} mt-1`}
        >
          {LICENCES.map((l) => (
            <option key={l} value={l}>
              {t.brand.licences[l]}
            </option>
          ))}
        </select>
      </label>
      <UploadFooter busy={upload.busy} error={upload.error} help={t.brand.fontUploadHelp} />
    </form>
  )
}

/** A logo for one background; the other background keeps its logo. */
function LogoUpload({ target }: { target: UploadTarget }) {
  const { t } = useCopy()
  const upload = useUpload(target)
  const [file, setFile] = useState<File | null>(null)
  const [inputKey, setInputKey] = useState(0)
  const [mode, setMode] = useState<'onLight' | 'onDark'>('onLight')

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!file) return upload.setError(t.brand.noFile)
    const sent = await upload.send(async () => ({
      kind: 'logo',
      mode,
      data: await readBase64(file),
    }))
    if (sent) {
      setFile(null)
      setInputKey((k) => k + 1)
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="flex flex-wrap items-end gap-2 border-t border-border p-4"
    >
      <FileField key={inputKey} accept=".svg,.png,.webp" onFile={setFile} />
      <label className="text-sm">
        <span className="block">{t.brand.logoMode}</span>
        <select
          aria-label={t.brand.logoMode}
          value={mode}
          onChange={(e) => setMode(e.target.value === 'onDark' ? 'onDark' : 'onLight')}
          className={`${SELECT} mt-1`}
        >
          <option value="onLight">{t.brand.logoModes.onLight}</option>
          <option value="onDark">{t.brand.logoModes.onDark}</option>
        </select>
      </label>
      <UploadFooter busy={upload.busy} error={upload.error} help={t.brand.logoUploadHelp} />
    </form>
  )
}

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

function Fonts({ kit, upload }: { kit: BrandKit; upload?: UploadTarget }) {
  const { t } = useCopy()
  return (
    <Surface title={t.brand.fonts} icon={Type}>
      <style>{fontFaces(kit)}</style>
      <ul className="divide-y divide-border">
        <Specimen role="sans" font={kit.fonts.sans} />
        {kit.fonts.mono ? <Specimen role="mono" font={kit.fonts.mono} /> : null}
      </ul>
      {upload ? <FontUpload kit={kit} target={upload} /> : null}
    </Surface>
  )
}

function Logos({ kit, upload }: { kit: BrandKit; upload?: UploadTarget }) {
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
      {upload ? <LogoUpload target={upload} /> : null}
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
  const upload: UploadTarget | undefined = canEdit
    ? { path, onUploaded: () => brand.refresh() }
    : undefined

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
            <Fonts kit={active.kit} upload={upload} />
            <Logos kit={active.kit} upload={upload} />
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
