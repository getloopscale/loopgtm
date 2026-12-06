import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** One Bot API call the fake received: the method and its JSON body. */
export type BotApiCall = { method: string; body: Record<string, unknown> }

/**
 * A stand-in for Telegram's Bot API on a local port, for tests that drive the real adapter. It
 * answers getMe with a fixed bot, sendMessage with a growing message id, and `true` to the rest,
 * unless a test queues a refusal for a method.
 */
export async function fakeBotApi(bot = { id: 900, username: 'loopgtm_test_bot' }) {
  const calls: BotApiCall[] = []
  const refusals = new Map<string, { code: number; description: string }>()
  let nextId = 100
  const server: Server = createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      const method = (req.url ?? '').split('/').pop() ?? ''
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      calls.push({ method, body })
      const refusal = refusals.get(method)
      res.setHeader('content-type', 'application/json')
      if (refusal) {
        refusals.delete(method)
        res.end(
          JSON.stringify({ ok: false, error_code: refusal.code, description: refusal.description }),
        )
        return
      }
      const result =
        method === 'getMe'
          ? { ...bot, is_bot: true, first_name: 'LoopGTM' }
          : method === 'sendMessage'
            ? { message_id: ++nextId, date: 0, chat: { id: body.chat_id, type: 'group' } }
            : true
      res.end(JSON.stringify({ ok: true, result }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    apiBase: `http://127.0.0.1:${port}`,
    bot,
    calls,
    /** Makes the next call of `method` fail the way Telegram refuses it. */
    refuse(method: string, code: number, description: string) {
      refusals.set(method, { code, description })
    },
    /** The calls of one method, in order. */
    of(method: string) {
      return calls.filter((c) => c.method === method).map((c) => c.body)
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
