/**
 * Runs a bot's answer to the owner at once, in this process. The job worker takes one job at a
 * time, and a meeting holds it for minutes, so a queued answer would come after the meeting. The
 * `meeting-answer` job is still queued for every question: when this run dies with the process,
 * the job answers later, and when this run answered, the job finds it stored and makes no call.
 */
import { getDb } from '../db'
import { modelChoices } from '../models/fallback'
import { runForResult } from '../models/run'
import { publicOrigin } from '../oauth-state'
import { answerQuestion } from './engine'
import { meetingMirrorDeps } from '../slack/meeting-mirror'
import { packDeps } from './pack/sources'
import { slackMirror } from './slack-mirror'

export function answerDeps(projectId: string, signal: AbortSignal, finalAttempt: boolean) {
  return {
    run: runForResult,
    pack: packDeps(projectId),
    signal,
    finalAttempt,
    choices: modelChoices(),
    origin: publicOrigin(process.env),
    // An answer to a question asked in the meeting's Slack thread is posted back there.
    mirror: slackMirror(getDb(), meetingMirrorDeps()),
  }
}

/** Starts the answer without waiting for it; a failure is logged and left to the queued job. */
export function answerNow(messageId: string, projectId: string): void {
  answerQuestion(
    getDb(),
    messageId,
    answerDeps(projectId, new AbortController().signal, false),
  ).catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: 'meeting_answer_failed',
        messageId,
        projectId,
        message: error instanceof Error ? error.message : String(error),
        retry: 'the meeting-answer job runs it again',
      }),
    )
  })
}
