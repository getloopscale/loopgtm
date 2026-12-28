// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/not-found.tsx. See NOTICE.
import { useCopy } from './lib/copy'

export default function NotFound() {
  const { t } = useCopy()
  return (
    <div className="mx-auto max-w-md px-6 pt-[20vh] text-center">
      <h1 className="font-mono text-6xl font-bold text-muted-foreground">404</h1>
      <p className="mt-2 text-lg text-muted-foreground">{t.notFound.title}</p>
      <a href="/" className="mt-4 inline-block text-sm text-primary underline underline-offset-2">
        {t.notFound.home}
      </a>
    </div>
  )
}
