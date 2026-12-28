// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/setup/page.tsx. See NOTICE.
import { Alert, Badge, Button } from '@getloopscale/ui'
import { Fragment } from 'react'
import { Link } from 'react-router'

import type { ProjectView, SetupItem } from '../../shared/panel'
import { ChatgptConnect } from '../components/ChatgptConnect'
import { Connections } from './Connections'
import { DiscordGuilds } from './DiscordGuilds'
import { GoogleConnection } from './GoogleConnection'
import { Team } from './Team'
import { PublishingAccounts } from './PublishingAccounts'
import { SignupSource } from './SignupSource'
import { SiteRepository } from './SiteRepository'
import { VideoStudio } from './VideoStudio'
import { SlackWorkspaces } from './SlackWorkspaces'
import { TelegramGroups } from './TelegramGroups'
import { UsageMonth } from './UsageMonth'
import { PlatformMark } from '../components/ui/PlatformMark'
import { PageHeader, Pane, Quiet, Row, Rows, Surface, Workbench } from '../components/ui/Surface'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'
import { useSetup } from '../lib/setup'

const TONE = { ok: 'success', missing: 'destructive' } as const

function SetupRow({ item, onChanged }: { item: SetupItem; onChanged: () => void }) {
  const { t } = useCopy()
  const text = t.setup.items[item.id]
  const missing = item.status === 'missing'
  return (
    <Row
      lead={<PlatformMark platform={item.id} />}
      title={text.label}
      detail={<span className="text-muted-foreground">{missing ? text.missing : text.ok}</span>}
      trail={
        <>
          <Badge variant={TONE[item.status]} className="whitespace-nowrap">
            {t.setup.status[item.status]}
          </Badge>
          {missing && item.id === 'project' ? (
            <Button asChild size="sm">
              <Link to="/projects">{t.setup.items.project.link}</Link>
            </Button>
          ) : null}
        </>
      }
      below={
        missing && item.id === 'chatgpt' ? <ChatgptConnect onConnected={onChanged} /> : undefined
      }
    />
  )
}

/** What LoopGTM still needs before it can work, with the way to fix each part. */
/**
 * The team, language, Telegram groups, Slack workspaces, Discord servers, sign up source and GitHub
 * repository of each project the owner has.
 */
function Teams() {
  const projects = useResource<ProjectView[]>('/api/projects', { everyMs: 60_000 })
  return (
    <>
      {(projects.data ?? [])
        .filter((p) => p.role === 'owner')
        .map((p) => (
          <Fragment key={p.id}>
            <TelegramGroups project={p} />
            <SlackWorkspaces project={p} />
            <DiscordGuilds project={p} />
            <Team project={p} />
            <SignupSource project={p} />
            <SiteRepository project={p} />
          </Fragment>
        ))}
    </>
  )
}

/** Where the posts of each project the owner has go out, first on the page. */
function Accounts() {
  const projects = useResource<ProjectView[]>('/api/projects', { everyMs: 60_000 })
  return (
    <>
      {(projects.data ?? [])
        .filter((p) => p.role === 'owner')
        .map((p) => (
          <PublishingAccounts key={p.id} project={p} />
        ))}
    </>
  )
}

export default function SetupPage() {
  const { t } = useCopy()
  const setup = useSetup()
  const data = setup.report
  const reload = () => void setup.reload()
  return (
    <Workbench
      header={
        <PageHeader
          title={t.setup.title}
          lede={t.setup.lede}
          actions={
            <Button size="sm" variant="secondary" onClick={reload}>
              {t.setup.checkAgain}
            </Button>
          }
        />
      }
    >
      <Pane label={t.setup.title}>
        {setup.error ? <p className="text-sm text-destructive">{setup.error}</p> : null}
        {data ? (
          <>
            {data.ready ? (
              <Alert
                intent="success"
                title={t.setup.readyTitle}
                description={t.setup.readyDescription}
              />
            ) : (
              <Alert
                intent="warning"
                title={t.setup.notReadyTitle}
                description={t.setup.notReadyDescription}
              />
            )}
            <Surface label={t.setup.title}>
              <Rows>
                {data.items.map((item) => (
                  <SetupRow key={item.id} item={item} onChanged={reload} />
                ))}
              </Rows>
            </Surface>
            <Accounts />
            <GoogleConnection />
            <Connections />
            <VideoStudio />
            <Teams />
            <UsageMonth month={new Date().toISOString().slice(0, 7)} />
          </>
        ) : (
          <Surface label={t.setup.title}>
            <Quiet>{t.setup.loading}</Quiet>
          </Surface>
        )}
      </Pane>
    </Workbench>
  )
}
