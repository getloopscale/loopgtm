// Adapted from getloopscale/aifactory (Apache-2.0), src/app/login/page.tsx. See NOTICE.
import { useState, type FormEvent } from 'react'

import { Button, Input } from '@getloopscale/ui'

import { post } from '../lib/api'
import { useCopy } from '../lib/copy'
import type { Copy } from '../lib/copy/en'

type GithubError = keyof Copy['login']['githubErrors']

/** The message for the `?error=` GitHub's callback sent the browser back with, if it is one we know. */
function githubError(t: Copy): string | undefined {
  const code = new URLSearchParams(window.location.search).get('error') ?? ''
  return Object.hasOwn(t.login.githubErrors, code)
    ? t.login.githubErrors[code as GithubError]
    : undefined
}

export default function LoginPage() {
  const { t } = useCopy()
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | undefined>(() => githubError(t))
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await post('/api/panel/login', { token })
      window.location.assign('/')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto mt-16 max-w-sm space-y-3">
      <h1 className="text-xl font-semibold">{t.login.title}</h1>
      <a
        href="/api/auth/github"
        className="inline-flex w-full items-center justify-center rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted"
      >
        {t.login.github}
      </a>
      <p className="text-xs text-muted-foreground">{t.login.or}</p>
      <label className="block text-sm">
        <span className="text-foreground">{t.login.token}</span>
        <Input
          type="password"
          autoComplete="current-password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          className="mt-1 w-full"
        />
      </label>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" disabled={busy || token === ''}>
        {t.login.submit}
      </Button>
    </form>
  )
}
