import { Button, Input } from '@getloopscale/ui'
import { ExternalLink, Megaphone } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'

import type { CampaignState, CampaignView, CreatorView } from '../../shared/panel'
import { ProjectScope } from '../components/ProjectScope'
import { PageHeader, Quiet, STACK, Surface, TABLE } from '../components/ui/Surface'
import { patch, post } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

const SELECT =
  'h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground disabled:opacity-50'

/** The step after each state; dropping is offered until a campaign is paid. */
const NEXT: Partial<Record<CampaignState, CampaignState>> = {
  brief: 'agreed',
  agreed: 'published',
  published: 'paid',
}

const at = (c: CreatorView) => `@${c.handle}`

function Link({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 underline underline-offset-2"
    >
      {children}
      <ExternalLink aria-hidden className="size-3" />
    </a>
  )
}

type Act = (work: () => Promise<unknown>) => void

function CampaignRow({
  campaign,
  creator,
  busy,
  act,
  base,
}: {
  campaign: CampaignView
  creator: CreatorView | undefined
  busy: boolean
  act: Act
  base: string
}) {
  const { t } = useCopy()
  const c = t.influencers
  const [postUrl, setPostUrl] = useState('')
  const next = NEXT[campaign.state]
  const name = creator ? at(creator) : campaign.creatorId
  const move = (state: CampaignState) =>
    act(() =>
      patch(`${base}/campaigns/${campaign.id}`, {
        state,
        ...(state === 'published' && postUrl.trim() ? { postUrl: postUrl.trim() } : {}),
      }),
    )
  return (
    <tr aria-label={c.campaignOf(name)} className={TABLE.row}>
      <td className={TABLE.td}>{name}</td>
      <td className={TABLE.td}>{campaign.brief}</td>
      <td className={TABLE.td}>{c.states[campaign.state]}</td>
      <td className={TABLE.number}>{campaign.feeUsd === null ? '' : `$${campaign.feeUsd}`}</td>
      <td className={TABLE.td}>
        {campaign.postUrl ? <Link href={campaign.postUrl}>{c.post}</Link> : null}
      </td>
      <td className={`${TABLE.td} space-y-1`}>
        {next === 'published' ? (
          <Input
            aria-label={c.postUrl}
            value={postUrl}
            onChange={(e) => setPostUrl(e.target.value)}
            placeholder="https://"
            className="w-56"
          />
        ) : null}
        {next ? (
          <span className="flex flex-wrap gap-1">
            <Button size="sm" disabled={busy} onClick={() => move(next)}>
              {c.moveTo(c.states[next])}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => move('dropped')}>
              {c.moveTo(c.states.dropped)}
            </Button>
          </span>
        ) : null}
      </td>
    </tr>
  )
}

function ProjectInfluencers({ projectId }: { projectId: string }) {
  const { t } = useCopy()
  const c = t.influencers
  const base = `/api/projects/${projectId}`
  const creators = useResource<CreatorView[]>(`${base}/creators`, { everyMs: 60_000 })
  const campaigns = useResource<CampaignView[]>(`${base}/campaigns`, { everyMs: 60_000 })
  const [creatorId, setCreatorId] = useState('')
  const [brief, setBrief] = useState('')
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  const act: Act = (work) => {
    setBusy(true)
    setMessage(undefined)
    void (async () => {
      try {
        await work()
        await campaigns.reload()
      } catch (e) {
        setMessage(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    })()
  }

  const list = creators.data ?? []
  const running = campaigns.data ?? []
  const chosen = creatorId || list[0]?.id || ''
  function start(event: FormEvent) {
    event.preventDefault()
    act(async () => {
      await post(`${base}/campaigns`, { creatorId: chosen, brief: brief.trim() })
      setBrief('')
    })
  }

  return (
    <>
      <Surface title={c.creators} icon={Megaphone} lede={c.creatorsLede} padded>
        {creators.error ? <Quiet>{creators.error}</Quiet> : null}
        {creators.data && list.length === 0 ? <Quiet>{c.noCreators}</Quiet> : null}
        {list.length > 0 ? (
          <table aria-label={c.creators} className={TABLE.table}>
            <thead className={TABLE.head}>
              <tr>
                <th className={TABLE.th}>{c.creator}</th>
                <th className={TABLE.th}>{c.platform}</th>
                <th className={TABLE.th}>{c.fit}</th>
                <th className={TABLE.th}>{c.source}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((creator) => (
                <tr key={creator.id} aria-label={at(creator)} className={TABLE.row}>
                  <td className={TABLE.td}>
                    <Link href={creator.profileUrl}>{at(creator)}</Link>
                    {creator.name ? <span className="block text-xs">{creator.name}</span> : null}
                  </td>
                  <td className={TABLE.td}>{creator.platform === 'x' ? 'X' : 'LinkedIn'}</td>
                  <td className={TABLE.td}>{creator.fit}</td>
                  <td className={TABLE.td}>
                    <Link href={creator.sourceUrl}>{c.source}</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Surface>
      <Surface title={c.campaigns} icon={Megaphone} lede={c.campaignsLede} padded>
        {campaigns.error ? <Quiet>{campaigns.error}</Quiet> : null}
        {campaigns.data && running.length === 0 ? <Quiet>{c.noCampaigns}</Quiet> : null}
        {running.length > 0 ? (
          <table aria-label={c.campaigns} className={TABLE.table}>
            <thead className={TABLE.head}>
              <tr>
                <th className={TABLE.th}>{c.creator}</th>
                <th className={TABLE.th}>{c.brief}</th>
                <th className={TABLE.th}>{c.state}</th>
                <th className={TABLE.th}>{c.fee}</th>
                <th className={TABLE.th}>{c.post}</th>
                <th className={TABLE.th}>
                  <span className="sr-only">{c.actions}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {running.map((campaign) => (
                <CampaignRow
                  key={campaign.id}
                  campaign={campaign}
                  creator={list.find((x) => x.id === campaign.creatorId)}
                  busy={busy}
                  act={act}
                  base={base}
                />
              ))}
            </tbody>
          </table>
        ) : null}
        {list.length > 0 ? (
          <form onSubmit={start} className="flex flex-wrap items-end gap-2">
            <label className="text-sm">
              <span className="block">{c.creator}</span>
              <select
                aria-label={c.creator}
                value={chosen}
                onChange={(e) => setCreatorId(e.target.value)}
                className={`${SELECT} mt-1`}
              >
                {list.map((creator) => (
                  <option key={creator.id} value={creator.id}>
                    {at(creator)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="block">{c.brief}</span>
              <Input
                aria-label={c.brief}
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                className="mt-1 w-72"
              />
            </label>
            <Button type="submit" size="sm" disabled={busy || brief.trim().length < 5}>
              {c.start}
            </Button>
          </form>
        ) : null}
        <p className="text-xs text-muted-foreground">{c.personSends}</p>
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
      </Surface>
    </>
  )
}

export default function InfluencersPage() {
  const { t } = useCopy()
  return (
    <div className={STACK}>
      <PageHeader title={t.influencers.heading} lede={t.influencers.lede} />
      <ProjectScope label={t.influencers.summary} empty={t.influencers.noProject}>
        {({ project }) => <ProjectInfluencers key={project.id} projectId={project.id} />}
      </ProjectScope>
    </div>
  )
}
