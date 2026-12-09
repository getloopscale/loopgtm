import { slack } from 'loopzero/server/webhook'
import { readSlackButtonPress } from 'loopzero-gateway-slack/workspace'

import { approvalTapJob, readApprovalData, type ApprovalTapJob } from '../bots/approvals'

/**
 * Slack's post of a button pressed under one of the app's messages. The signing secret lets it in;
 * the owner's tap on a bot's Approve or Deny is queued for the `bot-approval` job, once per
 * request, and the buttons are replaced with what was decided. Anyone else's tap decides nothing.
 * Slack wants its 200 within three seconds, so the bot's turn runs in the job, never here.
 */
export async function slackInteraction(
  request: Request,
  deps: {
    signingSecret: string | undefined
    ownerId: string | null
    enqueue: (job: ApprovalTapJob) => Promise<unknown>
    replaceMessage: (responseUrl: string, text: string) => Promise<void>
  },
): Promise<Response> {
  if (!deps.signingSecret) {
    return Response.json(
      { error: 'not_configured', message: 'SLACK_SIGNING_SECRET is not set' },
      { status: 503 },
    )
  }
  const verified = await slack({ signingSecret: deps.signingSecret })(request.clone())
  if (!verified.ok) {
    return Response.json({ error: 'invalid_signature', message: verified.reason }, { status: 401 })
  }
  const press = readSlackButtonPress(await request.text())
  const tap = press ? readApprovalData(press.data) : null
  if (!press || !tap || deps.ownerId === null || press.userId !== deps.ownerId) {
    return new Response(null, { status: 200 })
  }
  await deps.enqueue(approvalTapJob({ ...tap, by: `slack:${press.userId}` }))
  if (press.responseUrl) {
    await deps.replaceMessage(
      press.responseUrl,
      tap.approved ? 'Approved. Starting it now.' : 'Denied. It will not start.',
    )
  }
  return new Response(null, { status: 200 })
}

/** Replaces the message a button was pressed under, through the `response_url` Slack gave. */
export async function replaceSlackMessage(responseUrl: string, text: string): Promise<void> {
  const response = await fetch(responseUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ replace_original: true, text }),
  })
  if (!response.ok) {
    throw new Error(`Slack refused to replace the message: HTTP ${response.status}`)
  }
}
