// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/login/page.tsx. See NOTICE.
import { GitHubIcon } from '@getloopscale/ui'
import { MetaLine } from 'loopzero-ui/meta-line'
import { Check } from 'lucide-react'
import { useState, type CSSProperties, type ReactNode } from 'react'

import { BrandMark } from '../components/shell/BrandMark'
import { useCopy } from '../lib/copy'
import type { Copy } from '../lib/copy/en'

type SignInError = keyof Copy['login']['signInErrors']

/** The message for the `?error=` a sign in callback sent the browser back with, if it is one we know. */
function signInError(t: Copy): string | undefined {
  const code = new URLSearchParams(window.location.search).get('error') ?? ''
  return Object.hasOwn(t.login.signInErrors, code)
    ? t.login.signInErrors[code as SignInError]
    : undefined
}

/** Google's "G", in its four colours, as Google's sign in guidelines ask for on the button. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className="size-[18px] shrink-0">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  )
}

/** Keeps a hyphenated term such as "go-to-market" on one line: its hyphens become non-breaking. */
const unbroken = (text: string) => text.replace(/(\w)-(?=\w)/g, '$1\u2011')

/** Delays the rise of one part of the picture, so the cards come in one after another. */
const after = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` })

function MockCard({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div
      className="login-rise rounded-xl border border-border bg-background/90 p-4 shadow-[0_18px_50px_-24px_rgb(0_0_0/0.55)] backdrop-blur"
      style={style}
    >
      {children}
    </div>
  )
}

const Tag = ({ children }: { children: ReactNode }) => (
  <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
    {children}
  </span>
)

/**
 * A picture of the approval queue, drawn in code: a post waiting for the owner, an article already
 * published, and the assistants GEO asks. It is an illustration, so it carries no figure at all.
 */
function QueuePicture() {
  const { t } = useCopy()
  const m = t.login.mock
  return (
    <div
      role="img"
      aria-label={t.login.showcase}
      className="login-drift relative w-full max-w-xl min-[1800px]:max-w-md"
    >
      <div className="space-y-3" aria-hidden>
        <MockCard style={after(150)}>
          <div className="flex items-center gap-2">
            <Tag>X</Tag>
            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warning">
              {m.waiting}
            </span>
            <span className="ml-auto font-mono text-[10px] text-muted-foreground">
              <MetaLine items={['x', 'writer']} />
            </span>
          </div>
          <p className="mt-3 text-[13px] leading-relaxed text-foreground">{m.post}</p>
          <p className="mt-2 text-[11px] text-muted-foreground">{m.why}</p>
          <div className="mt-3 flex gap-2">
            <span className="login-glow inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground">
              <Check className="size-3" />
              {m.approve}
            </span>
            <span className="rounded-md border border-border px-2.5 py-1 text-[11px] text-foreground/80">
              {m.edit}
            </span>
            <span className="rounded-md px-2.5 py-1 text-[11px] text-muted-foreground">
              {m.skip}
            </span>
          </div>
        </MockCard>
        <MockCard style={{ ...after(350), marginLeft: '2.5rem' }}>
          <div className="flex items-center gap-2">
            <Tag>Blog</Tag>
            <span className="rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-success">
              {m.published}
            </span>
          </div>
          <p className="mt-2 text-[13px] font-medium leading-snug text-foreground">{m.article}</p>
          <p className="mt-1 font-mono text-[10px] text-muted-foreground">
            <MetaLine items={['en', 'pt-br']} />
          </p>
        </MockCard>
        <MockCard style={{ ...after(550), marginRight: '3rem' }}>
          <p className="text-[11px] text-muted-foreground">{m.geo}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {['ChatGPT', 'Gemini', 'Perplexity'].map((name) => (
              <span
                key={name}
                className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[11px] text-foreground/85"
              >
                <span className="size-1.5 rounded-full bg-primary" />
                {name}
              </span>
            ))}
          </div>
        </MockCard>
      </div>
    </div>
  )
}

/** The brand half: what LoopGTM is, in a few words, beside a picture of its queue. Wide screens only. */
function Showcase() {
  const { t } = useCopy()
  return (
    <section className="relative hidden overflow-hidden border-r border-border bg-card lg:flex lg:flex-col">
      <div aria-hidden className="login-grid absolute inset-0" />
      <div
        aria-hidden
        className="absolute -left-24 top-1/3 size-[420px] rounded-full bg-primary/15 blur-[110px]"
      />
      <div className="relative flex items-center gap-2 px-12 pt-10 text-foreground">
        <BrandMark className="size-7" />
        <span className="text-lg font-semibold tracking-tight">LoopGTM</span>
      </div>
      <div className="relative flex flex-1 flex-col justify-center gap-12 px-12 py-10 min-[1800px]:flex-row min-[1800px]:items-center">
        <div className="max-w-xl space-y-6">
          <h2 className="text-balance text-4xl font-semibold leading-[1.08] tracking-tight text-foreground xl:text-5xl">
            {unbroken(t.login.headline)}
          </h2>
          <p className="text-pretty text-base leading-relaxed text-muted-foreground">
            {t.login.lede}
          </p>
          <ul className="space-y-3">
            {t.login.points.map((point) => (
              <li key={point} className="flex gap-3 text-sm text-foreground/85">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                  <Check aria-hidden className="size-3" />
                </span>
                {point}
              </li>
            ))}
          </ul>
        </div>
        <QueuePicture />
      </div>
    </section>
  )
}

const BUTTON =
  'inline-flex h-11 w-full items-center justify-center gap-2.5 rounded-lg px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'

/** The panel is entered with GitHub or Google; there is no password or token to type here. */
export default function LoginPage() {
  const { t } = useCopy()
  const [error] = useState<string | undefined>(() => signInError(t))

  return (
    <div className="grid min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(400px,520px)]">
      <Showcase />
      <section className="relative flex flex-col overflow-hidden px-6 py-10 sm:px-10">
        <div aria-hidden className="login-grid absolute inset-0 lg:hidden" />
        <div
          aria-hidden
          className="absolute -top-32 left-1/2 size-[360px] -translate-x-1/2 rounded-full bg-primary/15 blur-[100px] lg:hidden"
        />
        <div className="relative mx-auto flex w-full max-w-sm items-center gap-2 text-foreground lg:hidden">
          <BrandMark className="size-6" />
          <span className="font-semibold tracking-tight">LoopGTM</span>
        </div>
        <div className="flex flex-1 items-center justify-center py-12">
          <div className="login-rise relative w-full max-w-sm space-y-8">
            <p className="text-balance text-3xl font-semibold leading-tight tracking-tight text-foreground lg:hidden">
              {unbroken(t.login.headline)}
            </p>
            <div className="space-y-2">
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                {t.login.title}
              </h1>
              <p className="text-sm text-muted-foreground">{t.login.subtitle}</p>
            </div>
            <div className="space-y-3">
              <a
                href="/api/auth/github"
                className={`${BUTTON} bg-foreground text-background hover:bg-foreground/90`}
              >
                <GitHubIcon aria-hidden className="size-[18px]" />
                {t.login.github}
              </a>
              <a
                href="/api/auth/google"
                className={`${BUTTON} border border-border bg-card text-foreground hover:bg-muted`}
              >
                <GoogleMark />
                {t.login.google}
              </a>
            </div>
            {error ? (
              <p
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
              >
                {error}
              </p>
            ) : null}
            <p className="text-xs leading-relaxed text-muted-foreground">{t.login.footnote}</p>
          </div>
        </div>
        <p className="relative mx-auto w-full max-w-sm text-xs text-muted-foreground">
          <a
            href="https://www.getloopscale.com"
            target="_blank"
            rel="noreferrer"
            className="underline-offset-2 hover:text-foreground hover:underline"
          >
            {t.login.madeBy}
          </a>
        </p>
      </section>
    </div>
  )
}
