/**
 * The `call_meeting` tool: the web chat's, which names the project, and each bot's, bound to the
 * bot's project with the bot leading and its conversation as the place the summary goes back to.
 * A meeting that cannot start (one in progress, the day's cap, an agenda that cannot seat its
 * bots) is answered as text the model can act on, never thrown.
 */
import { tool } from 'loopzero/server/define'
import { z } from 'zod'

import {
  AGENDA_NAMES,
  MEETING_AGENDAS,
  MEETING_CONTEXT_MAX,
  type MeetingOrigin,
  type MeetingTrigger,
} from '../../shared/meetings'
import type { Bot } from '../bots/store'
import { getDb, type Database } from '../db'
import { jobBackend } from '../db/job-backend'
import { publicOrigin } from '../oauth-state'
import type { StartMeetingInput } from './start'

/** Queues the job that runs a meeting, once per meeting. */
export function enqueueMeetingRun(meetingId: string, projectId: string) {
  return jobBackend().enqueue({
    name: 'meeting-run',
    input: { meetingId, projectId },
    idempotencyKey: `meeting-run:${meetingId}`,
  })
}

export type MeetingToolDeps = {
  db: () => Database
  enqueue: (meetingId: string, projectId: string) => Promise<unknown>
  /** The panel's address, for the meeting link. */
  origin: () => string
}

const DEFAULTS: MeetingToolDeps = {
  db: getDb,
  enqueue: enqueueMeetingRun,
  origin: () => publicOrigin(process.env),
}

const AGENDA_LIST = MEETING_AGENDAS.map((a) => `${a} (${AGENDA_NAMES[a]})`).join(', ')

const handle = z.string().min(2).max(25).describe('A teammate handle, without @.')

const meetingInput = {
  agenda: z.enum(MEETING_AGENDAS).describe(`What the meeting is about: ${AGENDA_LIST}.`),
  invitees: z
    .array(handle)
    .min(2)
    .max(4)
    .optional()
    .describe("Who sits in besides the lead; the agenda's usual teammates when left out."),
  context: z
    .string()
    .max(MEETING_CONTEXT_MAX)
    .optional()
    .describe(
      'What prompted it, in a few sentences. The launch agenda needs what launches and when.',
    ),
  launchDate: z.iso.date().optional().describe('The launch agenda only: the day it launches.'),
}

/** Starts the meeting and answers with its link, or with why it did not start. */
async function callMeeting(deps: MeetingToolDeps, input: StartMeetingInput): Promise<string> {
  // Loaded on call: the meeting engine reads the start_task list from the chat's tools module,
  // which lists this tool, so a static import would load each module before the other is ready.
  const [
    {
      startMeeting,
      MeetingActiveError,
      MeetingCapError,
      AgendaPreconditionError,
      MeetingProjectNotFoundError,
    },
    { meetingLink },
  ] = await Promise.all([import('./start'), import('./actions')])
  const db = deps.db()
  const link = (id: string) => meetingLink(deps.origin(), input.projectId, id)
  try {
    const meeting = await startMeeting(db, input, (id) => deps.enqueue(id, input.projectId))
    return `Called the ${AGENDA_NAMES[meeting.agenda]} meeting, led by @${meeting.convener}. It runs in the background and files its actions as cards in the approval queue. Follow it here: ${link(meeting.id)}`
  } catch (error) {
    if (error instanceof MeetingActiveError) {
      return `No meeting called: ${error.message}. It is here: ${link(error.meetingId)}`
    }
    if (
      error instanceof MeetingCapError ||
      error instanceof AgendaPreconditionError ||
      error instanceof MeetingProjectNotFoundError
    ) {
      return `No meeting called: ${error.message}`
    }
    throw error
  }
}

const CHAT_DESCRIPTION = `Call a meeting of the project's bots on one agenda. The server reads the project's numbers, the bots discuss them in rounds, and the lead closes with ranked actions that wait in the approval queue as cards. It runs in the background for a few minutes; answer with the link it gives. Agendas: ${AGENDA_LIST}.`

/** The web chat's `call_meeting`: the owner calls it, from the app. */
export function chatMeetingTool(deps: MeetingToolDeps = DEFAULTS) {
  return tool('call_meeting')
    .describe(CHAT_DESCRIPTION)
    .input(
      z.object({
        projectId: z.uuid().describe('The project id, from list_projects.'),
        convener: handle
          .optional()
          .describe("Who leads it; the agenda's usual lead when left out."),
        ...meetingInput,
      }),
    )
    .execute(async ({ projectId, ...rest }) =>
      callMeeting(deps, {
        projectId,
        ...rest,
        trigger: 'owner',
        requestedBy: 'owner',
        origin: { channel: 'app', chatKey: null },
      }),
    )
    .build()
}

/** Where a bot's turn runs, as a meeting's origin; a hand-off never calls one. */
export type BotMeetingPlace = {
  channel: Exclude<MeetingOrigin['channel'], 'panel' | 'cron' | 'week'>
  chatKey: string | null
}

/**
 * Who a meeting a bot calls counts as: the owner when the owner asked for it, in the owner's own
 * chat or in a group; the bot on its own in a routine or when someone else asked in a group.
 */
export function botMeetingTrigger(
  channel: BotMeetingPlace['channel'],
  ownerAsked: boolean,
): MeetingTrigger {
  if (channel === 'routine') return 'bot'
  if (channel === 'group') return ownerAsked ? 'owner' : 'bot'
  return 'owner'
}

/** A bot's `call_meeting`, bound to its project, with the bot leading it. */
export function botMeetingTool(
  bot: Pick<Bot, 'projectId' | 'handle'>,
  place: BotMeetingPlace,
  trigger: MeetingTrigger,
  deps: MeetingToolDeps = DEFAULTS,
) {
  return tool('call_meeting')
    .describe(
      `Call a meeting you lead with your teammates on one agenda. The server reads the project's numbers, everyone discusses them in rounds, and you close with ranked actions that wait in the approval queue as cards. It runs in the background for a few minutes. Its summary shows on the meeting page, and in a Slack thread or Telegram chat it is posted back there too. Answer with the link it gives. Agendas: ${AGENDA_LIST}.`,
    )
    .input(z.object(meetingInput))
    .execute(async (input) =>
      callMeeting(deps, {
        projectId: bot.projectId,
        ...input,
        convener: bot.handle,
        trigger,
        requestedBy: trigger === 'owner' ? 'owner' : `bot:${bot.handle}`,
        origin: { channel: place.channel, chatKey: place.chatKey },
      }),
    )
    .build()
}
