import { slack } from 'loopzero/server/webhook'
import { readSlackButtonPress } from 'loopzero-gateway-slack/workspace'

import { approvalTapJob, readApprovalData, type ApprovalTapJob } from '../bots/approvals'
import { readCardPress } from './cards'

/** The job that applies the owner's Publish or Skip under a card sent in Slack. */
export const CARD_PRESS_JOB = 'slack-card-press'

export type CardPressJob = {
  name: typeof CARD_PRESS_JOB
  input: { cardId: string; action: 'publish' | 'skip'; responseUrl?: string }
  idempotencyKey: string
}

/**
 * Slack's post of a button pressed under one of the app's messages. The signing secret lets it in;
 * the owner's Publish or Skip under a card is queued for the `slack-card-press` job, and the
 * owner's tap on a bot's Approve or Deny is queued for the `bot-approval` job, once per
 * request, and the buttons are replaced with what was decided. Anyone else's tap decides nothing.
 * Slack wants its 200 within three seconds, so the bot's turn runs in the job, never here.
 */
export async function slackInteraction(
  request: Request,
  deps: {
    signingSecret: string | undefined
    ownerId: string | null
    enqueue: (job: ApprovalTapJob) => Promise<unknown>
    enqueueCardPress: (job: CardPressJob) => Promise<unknown>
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
  const card = press ? readCardPress(press.data) : null
  if (press && card && deps.ownerId !== null && press.userId === deps.ownerId) {
    // The job decides and then replaces the message with what happened.
    await deps.enqueueCardPress({
      name: CARD_PRESS_JOB,
      input: {
        ...card,
        ...(press.responseUrl ? { responseUrl: press.responseUrl } : {}),
      },
      idempotencyKey: `${CARD_PRESS_JOB}:${card.cardId}:${card.action}`,
    })
    return new Response(null, { status: 200 })
  }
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
