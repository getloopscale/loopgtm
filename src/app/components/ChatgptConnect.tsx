// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/chat/ChatgptConnect.tsx. See NOTICE.
import { Button } from '@getloopscale/ui'
import { useEffect, useState } from 'react'

import type { ChatgptConnection, ChatgptLogin } from '../../shared/panel'
import { get, post } from '../lib/api'
import { useCopy } from '../lib/copy'

/** Where the server says the ChatGPT connection is, and where it starts the device login. */
export const CHATGPT_CONNECTION = '/api/panel/chatgpt'

/**
 * Connects the owner's ChatGPT subscription: the button asks for a code, the owner types it at the address,
 * and the page asks every few seconds whether the credential is there yet.
 */
export function ChatgptConnect({ onConnected }: { onConnected: () => void }) {
  const { t } = useCopy()
  const [state, setState] = useState<ChatgptLogin>({ status: 'idle' })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (state.status !== 'waiting') return
    const timer = setInterval(() => {
      void get<ChatgptConnection>(CHATGPT_CONNECTION).then((c) => {
        if (c.connected) onConnected()
        else setState(c.login)
      })
    }, 3000)
    return () => clearInterval(timer)
  }, [state.status, onConnected])

  async function start() {
    setBusy(true)
    try {
      setState(await post<ChatgptLogin>(CHATGPT_CONNECTION))
    } catch (error) {
      setState({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-label={t.chatgpt.label}
      className="rounded-2xl border border-border bg-muted p-4 text-[14px]"
    >
      <p className="text-foreground">{t.chatgpt.intro}</p>
      {state.status === 'waiting' ? (
        <p className="mt-2 text-foreground/80">
          {t.chatgpt.open}{' '}
          <a href={state.verificationUri} target="_blank" rel="noreferrer" className="underline">
            {state.verificationUri}
          </a>{' '}
          {t.chatgpt.typeCode}{' '}
          <strong className="font-mono tracking-wider text-foreground">{state.userCode}</strong>.{' '}
          {t.chatgpt.waitHint}
        </p>
      ) : (
        <Button className="mt-3" size="sm" disabled={busy} onClick={() => void start()}>
          {t.chatgpt.connect}
        </Button>
      )}
      {state.status === 'error' ? (
        <p role="alert" className="mt-2 text-destructive">
          {t.chatgpt.failed} {state.message}
        </p>
      ) : null}
    </section>
  )
}
