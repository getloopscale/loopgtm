import { Button, Input } from '@getloopscale/ui'
import { Download, Film, Image as ImageIcon, Mic, MonitorSmartphone } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import type { VideoView } from '../../shared/panel'
import type { VideoApp } from '../../shared/video-app'
import { SCREEN_LANGUAGES, type VideoScreenView } from '../../shared/video-screens'
import type { VideoVoice } from '../../shared/video-voice'
import { ProjectScope } from '../components/ProjectScope'
import { PageHeader, Quiet, STACK, Surface } from '../components/ui/Surface'
import { del, post, put } from '../lib/api'
import { useCopy } from '../lib/copy'
import { readBase64 } from '../lib/files'
import { useResource } from '../lib/live'

const fileUrl = (base: string, id: string, ratio: string, download = false) =>
  `${base}/videos/${id}?ratio=${encodeURIComponent(ratio)}${download ? '&download=1' : ''}`

function VideoCard({ video, base }: { video: VideoView; base: string }) {
  const { t } = useCopy()
  const c = t.videos
  const title = video.title ?? video.topic ?? c.untitled
  return (
    <article aria-label={title} className="space-y-2 rounded-lg border border-border p-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {video.language ? (
        <p className="text-xs text-muted-foreground">{c.languages[video.language]}</p>
      ) : null}
      {video.persona ? (
        <p className="text-xs text-muted-foreground">
          {c.persona} {video.persona}
        </p>
      ) : null}
      {video.brief ? <p className="text-sm">{video.brief}</p> : null}
      {video.state === 'making' ? <Quiet>{c.making}</Quiet> : null}
      {video.state === 'failed' ? (
        <p role="alert" className="text-sm text-destructive">
          {c.failed}: {video.error}
        </p>
      ) : null}
      {video.state === 'ready' ? (
        <>
          <video
            src={fileUrl(base, video.id, video.ratios[0] ?? '9:16')}
            controls
            preload="metadata"
            className="max-h-[480px] rounded-md bg-black"
          />
          <span className="flex flex-wrap gap-2">
            {video.ratios.map((ratio) => (
              <a
                key={ratio}
                href={fileUrl(base, video.id, ratio, true)}
                className="inline-flex items-center gap-1 text-sm underline underline-offset-2"
              >
                <Download aria-hidden className="size-3" />
                {c.download(ratio)}
              </a>
            ))}
          </span>
        </>
      ) : null}
    </article>
  )
}

type VideoAppState = { app: VideoApp; browser: boolean }

/** The signed-in app the video agent films besides the site, and the owner's one sign-in to it. */
function AppToFilm({ base }: { base: string }) {
  const { t } = useCopy()
  const c = t.videos
  const state = useResource<VideoAppState>(`${base}/video-app`)
  const [appUrl, setAppUrl] = useState<string>()
  const [profile, setProfile] = useState<string>()
  const [viewer, setViewer] = useState<string>()
  const [note, setNote] = useState<string>()
  const [busy, setBusy] = useState(false)

  if (!state.data) return state.error ? <Quiet>{state.error}</Quiet> : null
  if (!state.data.browser) {
    return (
      <Surface title={c.appHeading} icon={MonitorSmartphone} padded>
        <Quiet>{c.appNoBrowser}</Quiet>
      </Surface>
    )
  }
  const saved = state.data.app
  const urlValue = appUrl ?? saved?.appUrl ?? ''
  const profileValue = profile ?? saved?.profile ?? ''

  function act(run: () => Promise<void>) {
    setBusy(true)
    setNote(undefined)
    void (async () => {
      try {
        await run()
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    })()
  }

  function save(event: FormEvent) {
    event.preventDefault()
    act(async () => {
      await put(`${base}/video-app`, {
        app: { appUrl: urlValue.trim(), profile: profileValue.trim() },
      })
      await state.reload()
      setNote(c.appSaved)
    })
  }

  return (
    <Surface title={c.appHeading} icon={MonitorSmartphone} lede={c.appLede} padded>
      <form onSubmit={save} className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="block">{c.appUrl}</span>
          <Input
            aria-label={c.appUrl}
            type="url"
            value={urlValue}
            onChange={(e) => setAppUrl(e.target.value)}
            className="mt-1 w-72"
          />
        </label>
        <label className="text-sm">
          <span className="block">{c.appProfile}</span>
          <Input
            aria-label={c.appProfile}
            value={profileValue}
            onChange={(e) => setProfile(e.target.value)}
            className="mt-1 w-48"
          />
        </label>
        <Button type="submit" size="sm" disabled={busy}>
          {c.appSave}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">{c.appProfileHint}</p>
      {saved ? (
        <div className="flex flex-wrap items-center gap-2">
          {viewer ? (
            <>
              <a href={viewer} target="_blank" rel="noreferrer" className="text-sm underline">
                {c.appWatch}
              </a>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    await post(`${base}/video-app`, { action: 'done' })
                    setViewer(undefined)
                  })
                }
              >
                {c.appDone}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  const answer = await post<{ viewerUrl: string }>(`${base}/video-app`, {
                    action: 'sign-in',
                  })
                  setViewer(answer.viewerUrl)
                })
              }
            >
              {c.appSignIn}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() =>
              act(async () => {
                await put(`${base}/video-app`, { app: null })
                setAppUrl(undefined)
                setProfile(undefined)
                await state.reload()
              })
            }
          >
            {c.appOff}
          </Button>
        </div>
      ) : null}
      {note ? <p className="text-sm">{note}</p> : null}
    </Surface>
  )
}

const SELECT =
  'h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground disabled:opacity-50'

type VideoVoiceState = {
  voice: VideoVoice
  voices: { id: string; name: string; note: string }[]
  budget: { available: false } | { available: true; spentUsd: number; capUsd: number }
}

const usd = (n: number) => `$${n.toFixed(2)}`

/** Whether the project's videos are narrated, in which voice, and with a score under it. */
function Narration({ base }: { base: string }) {
  const { t } = useCopy()
  const c = t.videos
  const state = useResource<VideoVoiceState>(`${base}/video-voice`)
  const [voiceId, setVoiceId] = useState<string>()
  const [music, setMusic] = useState<boolean>()
  const [note, setNote] = useState<string>()
  const [busy, setBusy] = useState(false)

  if (!state.data) return state.error ? <Quiet>{state.error}</Quiet> : null
  const { voice: saved, voices, budget } = state.data
  if (!budget.available) {
    return (
      <Surface title={c.voiceHeading} icon={Mic} padded>
        <Quiet>{c.voiceNoKey}</Quiet>
      </Surface>
    )
  }
  const chosen = voiceId ?? saved?.voiceId ?? voices[0]?.id ?? ''
  const withMusic = music ?? saved?.music ?? false

  function store(voice: VideoVoice, done?: string) {
    setBusy(true)
    setNote(undefined)
    void (async () => {
      try {
        await put(`${base}/video-voice`, { voice })
        await state.reload()
        setNote(done)
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    })()
  }

  function save(event: FormEvent) {
    event.preventDefault()
    store({ voiceId: chosen, music: withMusic }, c.voiceSaved)
  }

  const savedName = voices.find((v) => v.id === saved?.voiceId)?.name
  return (
    <Surface title={c.voiceHeading} icon={Mic} lede={c.voiceLede} padded>
      {saved && savedName ? <p className="text-sm">{c.voiceIsOn(savedName)}</p> : null}
      <form onSubmit={save} className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          <span className="block">{c.voicePick}</span>
          <select
            aria-label={c.voicePick}
            value={chosen}
            onChange={(e) => setVoiceId(e.target.value)}
            className={`${SELECT} mt-1`}
          >
            {voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} ({v.note})
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={withMusic}
            onChange={(e) => setMusic(e.target.checked)}
            className="size-4 accent-primary"
          />
          {c.voiceMusic}
        </label>
        <Button type="submit" size="sm" disabled={busy}>
          {saved ? c.voiceSave : c.voiceOn}
        </Button>
        {saved ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setVoiceId(undefined)
              setMusic(undefined)
              store(null)
            }}
          >
            {c.voiceOff}
          </Button>
        ) : null}
      </form>
      <p className="text-xs text-muted-foreground">
        {c.voiceSpent(usd(budget.spentUsd), usd(budget.capUsd))}
      </p>
      {note ? <p className="text-sm">{note}</p> : null}
    </Surface>
  )
}

function CallToAction({ base }: { base: string }) {
  const { t } = useCopy()
  const c = t.videos
  const saved = useResource<{ ctaUrl: string | null }>(`${base}/video-cta`)
  const [url, setUrl] = useState<string>()
  const [note, setNote] = useState<string>()
  const value = url ?? saved.data?.ctaUrl ?? ''

  function save(event: FormEvent) {
    event.preventDefault()
    setNote(undefined)
    void (async () => {
      try {
        await put(`${base}/video-cta`, { ctaUrl: value.trim() || null })
        setNote(c.ctaSaved)
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e))
      }
    })()
  }

  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-2">
      <label className="text-sm">
        <span className="block">{c.ctaLabel}</span>
        <Input
          aria-label={c.ctaLabel}
          type="url"
          value={value}
          placeholder="https://"
          onChange={(e) => setUrl(e.target.value)}
          className="mt-1 w-72"
        />
        <span className="mt-1 block text-xs text-muted-foreground">{c.ctaHint}</span>
      </label>
      <Button type="submit" size="sm" variant="secondary">
        {c.ctaSave}
      </Button>
      {note ? <p className="text-sm">{note}</p> : null}
    </form>
  )
}

function ProjectVideos({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const c = t.videos
  const base = `/api/projects/${projectId}`
  const videos = useResource<VideoView[]>(`${base}/videos`, { everyMs: 15_000 })
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  function make(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage(undefined)
    void (async () => {
      try {
        await post(`${base}/videos`, topic.trim() ? { topic: topic.trim() } : {})
        setTopic('')
        await videos.reload()
      } catch (e) {
        setMessage(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    })()
  }

  const list = videos.data ?? []
  return (
    <Surface title={c.heading} icon={Film} lede={c.nothingPosted} padded>
      {videos.error ? <Quiet>{videos.error}</Quiet> : null}
      {videos.data && list.length === 0 ? <Quiet>{c.noVideos}</Quiet> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {list.map((video) => (
          <VideoCard key={video.id} video={video} base={base} />
        ))}
      </div>
      <form onSubmit={make} className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="block">{c.topic}</span>
          <Input
            aria-label={c.topic}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            className="mt-1 w-72"
          />
        </label>
        <Button type="submit" size="sm" disabled={busy}>
          {c.make}
        </Button>
      </form>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <CallToAction base={base} />
    </Surface>
  )
}

/** The real screens the films must use, with what each one shows. */
function FilmScreens({ base }: { base: string }) {
  const { t } = useCopy()
  const c = t.videos
  const screens = useResource<VideoScreenView[]>(`${base}/video-screens`)
  const [file, setFile] = useState<File>()
  const [name, setName] = useState('')
  const [caption, setCaption] = useState('')
  const [language, setLanguage] = useState('')
  const [note, setNote] = useState<string>()

  function add(event: FormEvent) {
    event.preventDefault()
    if (!file) return
    setNote(undefined)
    void (async () => {
      try {
        await post(`${base}/video-screens`, {
          name: name.trim(),
          caption: caption.trim(),
          language: SCREEN_LANGUAGES.find((l) => l === language) ?? null,
          data: await readBase64(file),
        })
        setName('')
        setCaption('')
        setFile(undefined)
        await screens.reload()
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e))
      }
    })()
  }

  function remove(id: string) {
    void (async () => {
      try {
        await del(`${base}/video-screens/${id}`)
        await screens.reload()
      } catch (e) {
        setNote(e instanceof Error ? e.message : String(e))
      }
    })()
  }

  const list = screens.data ?? []
  return (
    <Surface title={c.screensHeading} icon={ImageIcon} lede={c.screensLede} padded>
      {screens.data && list.length === 0 ? <Quiet>{c.noScreens}</Quiet> : null}
      <ul className="grid gap-3 md:grid-cols-3">
        {list.map((s) => (
          <li key={s.id} className="space-y-1 text-sm">
            <img
              src={`${base}/video-screens/${s.id}`}
              alt={s.caption}
              className="w-full rounded border"
            />
            <p className="font-medium">
              {s.name}
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                {s.language ? c.languages[s.language] : c.anyLanguage}
              </span>
            </p>
            <p className="text-muted-foreground">{s.caption}</p>
            <Button size="sm" variant="ghost" onClick={() => remove(s.id)}>
              {c.removeScreen(s.name)}
            </Button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="block">{c.screenFile}</span>
          <input
            aria-label={c.screenFile}
            type="file"
            accept="image/png,image/jpeg"
            onChange={(e) => setFile(e.target.files?.[0])}
            className="mt-1 text-sm"
          />
        </label>
        <label className="text-sm">
          <span className="block">{c.screenName}</span>
          <Input
            aria-label={c.screenName}
            value={name}
            placeholder="slack-approval-card"
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-56"
          />
        </label>
        <label className="text-sm">
          <span className="block">{c.screenCaption}</span>
          <Input
            aria-label={c.screenCaption}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            className="mt-1 w-96"
          />
        </label>
        <label className="text-sm">
          <span className="block">{c.screenLanguage}</span>
          <select
            aria-label={c.screenLanguage}
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="mt-1 h-9 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">{c.anyLanguage}</option>
            {SCREEN_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {c.languages[l]}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" size="sm" disabled={!file}>
          {c.addScreen}
        </Button>
      </form>
      {note ? (
        <p role="alert" className="text-sm text-destructive">
          {note}
        </p>
      ) : null}
    </Surface>
  )
}

export default function VideosPage() {
  const { t } = useCopy()
  return (
    <div className={STACK}>
      <PageHeader title={t.videos.heading} lede={t.videos.lede} />
      <ProjectScope label={t.videos.summary} empty={t.videos.noProject}>
        {({ project }) => (
          <div key={project.id} className={STACK}>
            <ProjectVideos projectId={project.id} />
            <FilmScreens base={`/api/projects/${project.id}`} />
            <Narration base={`/api/projects/${project.id}`} />
            <AppToFilm base={`/api/projects/${project.id}`} />
          </div>
        )}
      </ProjectScope>
    </div>
  )
}
