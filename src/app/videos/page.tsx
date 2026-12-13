import { Button, Input } from '@getloopscale/ui'
import { Download, Film, MonitorSmartphone } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import type { VideoView } from '../../shared/panel'
import type { VideoApp } from '../../shared/video-app'
import { ProjectScope } from '../components/ProjectScope'
import { PageHeader, Quiet, STACK, Surface } from '../components/ui/Surface'
import { post, put } from '../lib/api'
import { useCopy } from '../lib/copy'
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
            <AppToFilm base={`/api/projects/${project.id}`} />
          </div>
        )}
      </ProjectScope>
    </div>
  )
}
