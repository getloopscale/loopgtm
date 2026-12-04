// Adapted from getloopscale/aifactory (Apache-2.0), src/app/login/page.tsx. See NOTICE.
import { useState } from 'react'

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

/** The panel is entered with GitHub only; there is no password or token to type here. */
export default function LoginPage() {
  const { t } = useCopy()
  const [error] = useState<string | undefined>(() => githubError(t))

  return (
    <div className="mx-auto mt-16 max-w-sm space-y-3">
      <h1 className="text-xl font-semibold">{t.login.title}</h1>
      <a
        href="/api/auth/github"
        className="inline-flex w-full items-center justify-center rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted"
      >
        {t.login.github}
      </a>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}
