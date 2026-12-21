import { queueXRepost, X_REPOSTS_PER_DAY, XRepostError } from '../social/x-repost'
import { and, desc, eq } from 'drizzle-orm'
import { tool } from 'loopzero/server/define'
import { z } from 'zod'

import { VIDEO_RATIOS } from '../../shared/card-media'
import { storySchema } from '../../shared/story'
import { getDb } from '../db'
import { jobBackend } from '../db/job-backend'
import { videos } from '../db/schema'
import { botMemory } from '../memory/default'
import {
  LinkedinPostError,
  queueLinkedinPost,
  queueXPost,
  queueXReply,
  X_REPLIES_PER_DAY,
  XPostError,
  XReplyError,
} from '../social/drafts'
import { StoryRefusedError } from '../story/review'
import { teamDay } from './team-day'
import { handOff, HandOffError } from './handoff'
import { createRoutine, INSTRUCTION_MAX, listRoutines, RoutineError } from './routines'
import { BotError, BotNotFoundError, updateBot, type Bot } from './store'

/**
 * The tools a bot uses to keep its own routines, bound to the bot: a routine it saves is always its
 * own, on its own project, whatever the model writes.
 */
export function routineTools(bot: Pick<Bot, 'projectId' | 'handle'>) {
  const schedule = tool('schedule_routine')
    .describe(
      'Save a routine: an instruction you run by yourself on a schedule, as if the owner sent it. Use it when the owner asks for something every day, every week or at set times. At most once an hour. Its answers show in this conversation.',
    )
    .input(
      z.object({
        instruction: z
          .string()
          .min(1)
          .max(INSTRUCTION_MAX)
          .describe('What to do each time, written as the owner would ask it.'),
        schedule: z
          .string()
          .describe(
            'A five field cron expression in the time zone below, such as "0 9 * * 1-5" for weekdays at 9:00.',
          ),
        timezone: z
          .string()
          .describe(
            'The IANA time zone of the owner, such as "America/Sao_Paulo". Ask when unknown.',
          ),
      }),
    )
    .execute(async (input) => {
      try {
        const routine = await createRoutine(getDb(), bot.projectId, bot.handle, input)
        return `Saved routine ${routine.id}: cron "${routine.schedule}" in ${routine.timezone}. The owner can test, pause or delete it on the Bots page.`
      } catch (error) {
        if (error instanceof RoutineError) return `Not saved: ${error.message}`
        throw error
      }
    })
    .build()

  const list = tool('list_routines')
    .describe(
      'List your routines: each instruction, its schedule, whether it is on, and its last run.',
    )
    .input(z.object({}))
    .execute(async () => {
      const routines = await listRoutines(getDb(), bot.projectId, bot.handle)
      if (routines.length === 0) return 'You have no routines.'
      return JSON.stringify(
        routines.map((r) => ({
          id: r.id,
          instruction: r.instruction,
          schedule: r.schedule,
          timezone: r.timezone,
          enabled: r.enabled,
          lastRun: r.runs[0] ? { state: r.runs[0].state, at: r.runs[0].scheduledFor } : null,
        })),
      )
    })
    .build()

  return [schedule, list]
}

/**
 * The tool a bot uses to hand a task to a teammate. `depth` is the number of hand-offs already
 * made in the chain this turn belongs to; the teammate's turn starts one higher.
 */
export function handOffTool(bot: Pick<Bot, 'projectId' | 'handle'>, depth: number) {
  return tool('hand_off')
    .describe(
      'Hand a task to a teammate when the work is theirs, such as a post for @quill or numbers for @gauge. Write the task so it stands alone: what to do, for which story or page, and what you found. The teammate works on it in its own conversation on the Bots page, and its answer comes back to you as a message from it, so say you will use it then.',
    )
    .input(
      z.object({
        to: z.string().describe('The handle of the teammate, without @.'),
        task: z.string().min(1).max(INSTRUCTION_MAX).describe('What the teammate should do.'),
      }),
    )
    .execute(async ({ to, task }) => {
      const handle = to.replace(/^@/, '')
      try {
        await handOff(
          getDb(),
          { projectId: bot.projectId, from: bot.handle, to: handle, task, depth },
          (job) => jobBackend().enqueue({ name: 'bot-handoff', input: job }),
        )
        return `Handed to @${handle}. Its answer will come back to you as a message from it.`
      } catch (error) {
        if (error instanceof HandOffError || error instanceof BotNotFoundError) {
          return `Not handed: ${error.message}`
        }
        throw error
      }
    })
    .build()
}

/**
 * The tool a bot uses to keep its own profile while the owner teaches it its job. It changes the
 * role, voice and instructions of this bot only; its tools, tasks, name and face stay the owner's.
 */
export function profileTool(bot: Pick<Bot, 'projectId' | 'handle'>) {
  return tool('update_my_profile')
    .describe(
      'Rewrite your own role, voice or instructions from what the owner just told you about your job. Send only the fields that change, each as the whole new text. The owner sees and edits them in your Profile tab.',
    )
    .input(
      z.object({
        role: z.string().min(1).max(200).optional().describe('Your job in one line.'),
        voice: z.string().min(1).max(4000).optional().describe('How you write and talk.'),
        instructions: z
          .string()
          .min(1)
          .max(4000)
          .optional()
          .describe('What you do, what you focus on, where you look and how often.'),
      }),
    )
    .execute(async (change) => {
      const fields = Object.entries(change).filter(([, v]) => v !== undefined)
      if (fields.length === 0) return 'Nothing to change: send role, voice or instructions.'
      try {
        const saved = await updateBot(getDb(), bot.projectId, bot.handle, change)
        if (!saved) return `Not saved: there is no bot @${bot.handle} on this project.`
        return `Saved your ${fields.map(([k]) => k).join(', ')}. The owner can edit it in the Profile tab.`
      } catch (error) {
        if (error instanceof BotError) return `Not saved: ${error.message}`
        throw error
      }
    })
    .build()
}

/** At most this many characters in one kept instruction. */
const KEPT_INSTRUCTION_MAX = 500

/**
 * The tool a bot keeps one of the owner's instructions with, read before every later turn however
 * long ago it was given. Bound to the bot, so the instruction is always its own.
 */
export function instructionTool(bot: Pick<Bot, 'id' | 'handle'>) {
  return tool('remember_instruction')
    .describe(
      'Keep an instruction the owner gave you about how to work from now on ("from now on", "always", "never", "stop doing"). It is read before every later turn, even long after this conversation. Write it as one short rule in English. When it replaces an earlier instruction listed under "What the owner told you to keep doing", copy that one into replaces.',
    )
    .input(
      z.object({
        instruction: z
          .string()
          .min(1)
          .max(KEPT_INSTRUCTION_MAX)
          .describe('The rule, as one sentence.'),
        replaces: z
          .string()
          .min(1)
          .max(KEPT_INSTRUCTION_MAX)
          .optional()
          .describe('The earlier instruction this one replaces, copied as it is listed.'),
      }),
    )
    .execute(async ({ instruction, replaces }) => {
      const { replaced } = await botMemory().rememberInstruction(bot.id, {
        text: instruction,
        ...(replaces ? { replaces } : {}),
      })
      if (replaces && !replaced) {
        return `Kept. No earlier instruction matched "${replaces}", so nothing was retired; tell the owner if one still conflicts.`
      }
      return replaced ? 'Kept, and the earlier instruction was retired.' : 'Kept.'
    })
    .build()
}

/**
 * How a queue tool answers a story the reviewer sent back: once, what to change; the second time
 * the text is kept as a skipped card and the bot stops, so it never argues with the reviewer in a
 * loop. One counter per tool, which lives for one turn.
 */
function storyTries() {
  let sentBack = 0
  return {
    lastTry: () => sentBack > 0,
    passed: () => {
      sentBack = 0
    },
    answer: (error: StoryRefusedError) => {
      if (sentBack === 0) {
        sentBack++
        return `Not queued: ${error.message} Rewrite the post and its story, then queue it again.`
      }
      sentBack = 0
      return `Not queued, and refused twice: ${error.message} It is kept as a skipped card with this reason. Do not queue it again; tell the owner what was missing.`
    },
  }
}

/**
 * The tool a bot puts an X post it wrote itself in the approval queue with, under its own handle.
 * The text passes the X checks first (length, hashtags, no link in the first post); a refusal comes
 * back as a message the bot can fix and send again. Nothing is published from here.
 */
export function queueXPostTool(bot: Pick<Bot, 'projectId' | 'handle'>) {
  const tries = storyTries()
  return tool('queue_x_post')
    .describe(
      'Put an X post or thread you wrote in the approval queue. Each post is at most 280 characters; a link goes alone in the last post of a thread. The owner approves, edits or skips it; nothing is published from here.',
    )
    .input(
      z.object({
        posts: z
          .array(z.string().min(1))
          .min(1)
          .max(5)
          .describe('The text of a single post, or of each post of a thread in order.'),
        story: storySchema.describe(
          'The story the post tells. A reviewer reads the post against it and against the sources, and sends back one whose hero is the company or whose proof is not in the sources.',
        ),
        rationale: z
          .string()
          .min(1)
          .max(400)
          .describe('Which item of the plan or which request the post answers.'),
      }),
    )
    .execute(async ({ posts, story, rationale }) => {
      try {
        const card = await queueXPost(
          getDb(),
          { projectId: bot.projectId, agent: bot.handle, posts, story, rationale },
          { lastTry: tries.lastTry() },
        )
        tries.passed()
        return `Queued for approval (card ${card.id}).`
      } catch (error) {
        if (error instanceof StoryRefusedError) return tries.answer(error)
        if (error instanceof XPostError)
          return `Not queued: ${error.message}. Fix it and try again.`
        throw error
      }
    })
    .build()
}

/** The tool a bot reads what its team did in the last 24 hours with, bound to its own project. */
export function teamDayTool(bot: Pick<Bot, 'projectId'>) {
  return tool('team_day')
    .describe(
      'Read what the team did in the last 24 hours, from the database: the cards published with their links, the cards waiting for the owner, the cards that failed or need a check (last 7 days) with the error, the articles started or finished, and every routine run with its bot, instruction, state, answer and error. Report from this, not from memory. A routine whose instruction names a tool (write_article, queue_x_post) but left nothing on these lists did not do its job: say so first.',
    )
    .input(z.object({}))
    .execute(async () => JSON.stringify(await teamDay(getDb(), bot.projectId)))
    .build()
}

/**
 * The tool a bot answers someone's post on X with: the reply goes to the approval queue, and once
 * the owner approves it the bot's browser types it under the post (`social/x-reply.ts`).
 */
export function queueXReplyTool(bot: Pick<Bot, 'projectId' | 'handle'>) {
  return tool('queue_x_reply')
    .describe(
      `Put a reply you wrote to someone else's post on X in the approval queue. Once the owner approves it, your browser posts it under that post. At most ${X_REPLIES_PER_DAY} replies a day and one per post. A reply is one post of at most 280 characters with no link and no hashtag: add something the post did not say (a number you measured, what you tried, a sharp question), never praise alone or a pitch.`,
    )
    .input(
      z.object({
        postUrl: z
          .string()
          .min(1)
          .optional()
          .describe('The address of the post you answer, as https://x.com/<account>/status/<id>.'),
        afterCard: z
          .string()
          .min(1)
          .optional()
          .describe(
            'Instead of postUrl: the id of an X post card of this project that is not out yet; the reply waits for that post and answers it.',
          ),
        reply: z.string().min(1).describe('The text of the reply.'),
        rationale: z
          .string()
          .min(1)
          .max(400)
          .describe('Why this post, and what the reply adds to it.'),
      }),
    )
    .execute(async ({ postUrl, afterCard, reply, rationale }) => {
      try {
        const card = await queueXReply(getDb(), {
          projectId: bot.projectId,
          agent: bot.handle,
          ...(postUrl ? { postUrl } : {}),
          ...(afterCard ? { afterCard } : {}),
          reply,
          rationale,
        })
        return `Queued for approval (card ${card.id}).`
      } catch (error) {
        if (error instanceof XReplyError) return `Not queued: ${error.message}.`
        throw error
      }
    })
    .build()
}

/**
 * The tool a bot puts a LinkedIn post it wrote itself in the approval queue with, under its own
 * handle. The post passes the LinkedIn checks first (length, no link in the body, 2 or 3 hashtags,
 * no marks of generated text); a refusal comes back as a message the bot can fix. The link the post
 * points to goes in `link`, and the bot comments it once the owner's approved post is out.
 */
export function queueLinkedinPostTool(bot: Pick<Bot, 'projectId' | 'handle'>) {
  const tries = storyTries()
  return tool('queue_linkedin_post')
    .describe(
      'Put a LinkedIn post you wrote in the approval queue. No link in the post: give it in "link" and it is posted as the first comment once the post is out. The post ends with 2 or 3 hashtags. The owner approves, edits or skips it; nothing is published from here.',
    )
    .input(
      z.object({
        post: z
          .string()
          .min(1)
          .describe('The whole text of the post, paragraphs separated by blank lines.'),
        link: z
          .url()
          .optional()
          .describe('The address the post points to, posted as its first comment.'),
        video: z
          .object({
            id: z.uuid().describe('The id of a ready video, from list_videos.'),
            ratio: z
              .enum(VIDEO_RATIOS)
              .optional()
              .describe('Which file of the video; the square one by default.'),
          })
          .optional()
          .describe(
            'A presentation video to post with the text. A post has one video and no images.',
          ),
        story: storySchema.describe(
          'The story the post tells. A reviewer reads the post against it and against the sources, and sends back one whose hero is the company or whose proof is not in the sources.',
        ),
        rationale: z
          .string()
          .min(1)
          .max(400)
          .describe('Which item of the week plan or which request the post answers.'),
      }),
    )
    .execute(async ({ post, link, video, story, rationale }) => {
      try {
        const card = await queueLinkedinPost(
          getDb(),
          {
            projectId: bot.projectId,
            agent: bot.handle,
            post,
            ...(link ? { link } : {}),
            ...(video ? { video } : {}),
            story,
            rationale,
          },
          { lastTry: tries.lastTry() },
        )
        tries.passed()
        return `Queued for approval (card ${card.id}).`
      } catch (error) {
        if (error instanceof StoryRefusedError) return tries.answer(error)
        if (error instanceof LinkedinPostError)
          return `Not queued: ${error.message}. Fix it and try again.`
        throw error
      }
    })
    .build()
}

/**
 * The ready videos of the bot's project, newest first, so a bot that queues posts can attach one
 * by its id. A read: it changes nothing.
 */
export function listVideosTool(bot: Pick<Bot, 'projectId'>) {
  return tool('list_videos')
    .describe(
      "List the project's ready videos, newest first: id, title, topic, the files' ratios and when each was made. Use an id with queue_linkedin_post to post a video.",
    )
    .input(z.object({}))
    .execute(async () => {
      const rows = await getDb()
        .select()
        .from(videos)
        .where(and(eq(videos.projectId, bot.projectId), eq(videos.state, 'ready')))
        .orderBy(desc(videos.createdAt))
        .limit(20)
      if (rows.length === 0) return 'No ready video yet. The owner makes them on the Videos page.'
      return rows
        .map(
          (v) =>
            `- ${v.id}: ${v.title ?? v.topic ?? 'untitled'} (${v.variants.map((x) => x.ratio).join(', ')}; made ${v.createdAt.toISOString().slice(0, 10)})`,
        )
        .join('\n')
    })
    .build()
}

/**
 * The tool a bot reposts a post on X with: the repost goes to the approval queue, and once the owner
 * approves it the bot's browser presses Repost (`social/x-repost.ts`).
 */
export function queueXRepostTool(bot: Pick<Bot, 'projectId' | 'handle'>) {
  return tool('queue_x_repost')
    .describe(
      `Put a repost of a post on X in the approval queue. Once the owner approves it, your browser reposts it from your account. At most ${X_REPOSTS_PER_DAY} reposts a day. Give the post's address, or the id of an X post card of this project that is not out yet, and the repost waits for that post.`,
    )
    .input(
      z.object({
        postUrl: z
          .string()
          .min(1)
          .optional()
          .describe('The address of the post, as https://x.com/<account>/status/<id>.'),
        afterCard: z
          .string()
          .min(1)
          .optional()
          .describe('Instead of postUrl: the id of an X post card of this project not out yet.'),
        rationale: z.string().min(1).max(400).describe('Why this post is worth a repost.'),
      }),
    )
    .execute(async ({ postUrl, afterCard, rationale }) => {
      try {
        const card = await queueXRepost(getDb(), {
          projectId: bot.projectId,
          agent: bot.handle,
          ...(postUrl ? { postUrl } : {}),
          ...(afterCard ? { afterCard } : {}),
          rationale,
        })
        return `Queued for approval (card ${card.id}).`
      } catch (error) {
        if (error instanceof XRepostError) return `Not queued: ${error.message}.`
        throw error
      }
    })
    .build()
}
