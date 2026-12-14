import { Button, Input } from '@getloopscale/ui'
import { Users } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { linkedinPageUrl } from '../../shared/linkedin-page'
import type { MemberView, ProjectView } from '../../shared/panel'
import { Quiet, Surface, TABLE } from '../components/ui/Surface'
import { del, put } from '../lib/api'
import { useCopy } from '../lib/copy'
import { useResource } from '../lib/live'

const SELECT =
  'h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground disabled:opacity-50'

/** Who may open one project and what they may do, and the language the project works in. */
export function Team({ project }: { project: ProjectView }) {
  const { t } = useCopy()
  const c = t.team
  const base = `/api/projects/${project.id}`
  const members = useResource<MemberView[]>(`${base}/members`, { everyMs: 60_000 })
  const [login, setLogin] = useState('')
  const [role, setRole] = useState<MemberView['role']>('viewer')
  const [language, setLanguage] = useState(project.language)
  const [linkedinLanguage, setLinkedinLanguage] = useState(project.linkedinLanguage ?? '')
  const [articleSummaries, setArticleSummaries] = useState(project.linkedinArticleSummaries)
  const [linkedinPage, setLinkedinPage] = useState(
    project.linkedinPage ? linkedinPageUrl(project.linkedinPage) : '',
  )
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  async function act(work: () => Promise<unknown>) {
    setBusy(true)
    setMessage(undefined)
    try {
      await work()
      await members.reload()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function invite(event: FormEvent) {
    event.preventDefault()
    void act(async () => {
      await put(`${base}/members`, { login: login.trim(), role })
      setLogin('')
    })
  }

  function changeLanguage(next: ProjectView['language']) {
    setLanguage(next)
    void act(() => put(`${base}/language`, { language: next }))
  }

  function changeLinkedinLanguage(next: string) {
    setLinkedinLanguage(next)
    const value = next === 'en' || next === 'pt-BR' ? next : null
    void act(() => put(`${base}/linkedin-language`, { linkedinLanguage: value }))
  }

  function changeArticleSummaries(next: boolean) {
    setArticleSummaries(next)
    void act(() => put(`${base}/linkedin-article-summaries`, { linkedinArticleSummaries: next }))
  }

  function savePage(event: FormEvent) {
    event.preventDefault()
    const value = linkedinPage.trim()
    void act(() => put(`${base}/linkedin-page`, { linkedinPage: value === '' ? null : value }))
  }

  const list = members.data ?? []
  return (
    <Surface title={c.heading(project.name)} icon={Users} lede={c.lede} padded>
      <label className="flex items-center gap-2 text-sm">
        <span>{c.language}</span>
        <select
          aria-label={c.language}
          value={language}
          disabled={busy}
          onChange={(e) => changeLanguage(e.target.value as ProjectView['language'])}
          className={SELECT}
        >
          <option value="en">English</option>
          <option value="pt-BR">Português (Brasil)</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <span>{c.linkedinLanguage}</span>
        <select
          aria-label={c.linkedinLanguage}
          value={linkedinLanguage}
          disabled={busy}
          onChange={(e) => changeLinkedinLanguage(e.target.value)}
          className={SELECT}
        >
          <option value="">{c.sameAsProject}</option>
          <option value="en">English</option>
          <option value="pt-BR">Português (Brasil)</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          aria-label={c.articleSummaries}
          checked={articleSummaries}
          disabled={busy}
          onChange={(e) => changeArticleSummaries(e.target.checked)}
        />
        <span>{c.articleSummaries}</span>
      </label>
      <form onSubmit={savePage} className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="block">{c.linkedinPage}</span>
          <Input
            aria-label={c.linkedinPage}
            value={linkedinPage}
            onChange={(e) => setLinkedinPage(e.target.value)}
            placeholder="https://www.linkedin.com/company/acme/"
            className="mt-1 w-80"
          />
        </label>
        <Button type="submit" size="sm" variant="secondary" disabled={busy}>
          {c.savePage}
        </Button>
        <Quiet>{c.linkedinPageHint}</Quiet>
      </form>
      {members.error ? <Quiet>{members.error}</Quiet> : null}
      {members.data && list.length === 0 ? <Quiet>{c.empty}</Quiet> : null}
      {list.length > 0 ? (
        <table aria-label={c.table} className={TABLE.table}>
          <thead className={TABLE.head}>
            <tr>
              <th className={TABLE.th}>{c.login}</th>
              <th className={TABLE.th}>{c.role}</th>
              <th className={TABLE.th}>
                <span className="sr-only">{c.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((m) => (
              <tr key={m.login} aria-label={m.login} className={TABLE.row}>
                <td className={TABLE.td}>{m.login}</td>
                <td className={TABLE.td}>{c.roles[m.role]}</td>
                <td className={`${TABLE.td} text-right`}>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={c.remove(m.login)}
                    onClick={() =>
                      void act(() => del(`${base}/members/${encodeURIComponent(m.login)}`))
                    }
                  >
                    {c.removeShort}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <form onSubmit={invite} className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          <span className="block">{c.login}</span>
          <Input
            aria-label={c.login}
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            placeholder="octocat"
            className="mt-1 w-48"
          />
        </label>
        <label className="text-sm">
          <span className="block">{c.role}</span>
          <select
            aria-label={c.role}
            value={role}
            onChange={(e) => setRole(e.target.value as MemberView['role'])}
            className={`${SELECT} mt-1`}
          >
            <option value="viewer">{c.roles.viewer}</option>
            <option value="editor">{c.roles.editor}</option>
          </select>
        </label>
        <Button type="submit" size="sm" disabled={busy || login.trim() === ''}>
          {c.invite}
        </Button>
      </form>
      <p className="text-xs text-muted-foreground">{c.how}</p>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
    </Surface>
  )
}
