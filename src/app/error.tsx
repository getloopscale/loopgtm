// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/error.tsx. See NOTICE.
import { useCopy } from './lib/copy'

export default function ErrorPage() {
  const { t } = useCopy()
  return (
    <div className="mx-auto max-w-md px-6 pt-[20vh] text-center">
      <h1 className="mb-3 text-2xl font-semibold tracking-tight">{t.errorPage.title}</h1>
      <p className="text-sm text-muted-foreground">{t.errorPage.message}</p>
      <a href="/" className="mt-4 inline-block text-sm text-primary underline underline-offset-2">
        {t.errorPage.home}
      </a>
    </div>
  )
}
