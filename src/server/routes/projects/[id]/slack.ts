import { route } from 'loopzero/server/define'
import { z } from 'zod'

import type { SlackWorkspacesView } from '../../../../shared/panel'
import { getDb } from '../../../db'
import { viewProject } from '../../../panel/policy'
import { slackConfig } from '../../../slack/install'
import { listWorkspaces } from '../../../slack/workspaces'

/**
 * The Slack workspaces linked to the project, and whether the Slack app is set up at all (without
 * its credentials no workspace can add it).
 */
export const GET = route()
  .policy(viewProject)
  .params(z.object({ id: z.uuid() }))
  .handler(async ({ params }): Promise<SlackWorkspacesView> => ({
    configured: 'config' in slackConfig(process.env),
    connectPath: `/api/connect/slack?project=${params.id}`,
    workspaces: (await listWorkspaces(getDb(), params.id)).map((w) => ({
      teamId: w.teamId,
      name: w.name,
      answerChannelId: w.answerChannelId,
      publishChannelId: w.publishChannelId,
      installedAt: w.installedAt.toISOString(),
    })),
  }))
  .build()
