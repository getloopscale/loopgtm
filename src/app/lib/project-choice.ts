import { useSearchParams } from 'react-router'

/** Where the browser keeps the project the owner chose last. */
const CHOSEN_KEY = 'loopgtm.project'

/**
 * The project a page shows: the one the address names, else the one the owner chose last, else the
 * project the team lives in, else the first. The API lists the newest project first, so without
 * the last two steps a project created yesterday would take over every page.
 */
export function pickProject<P extends { id: string; team: boolean }>(
  list: readonly P[],
  wanted: string | null,
  remembered: string | null,
): P | undefined {
  const named = (id: string | null) => (id ? list.find((p) => p.id === id) : undefined)
  return named(wanted) ?? named(remembered) ?? list.find((p) => p.team) ?? list[0]
}

/** The project the owner chose last in this browser, or null. */
export function rememberedProject(): string | null {
  try {
    return window.localStorage.getItem(CHOSEN_KEY)
  } catch {
    // A browser that keeps nothing falls back to the team project, which is still a right answer.
    return null
  }
}

/** Keeps the owner's choice for the next visit. */
export function rememberProject(id: string): void {
  try {
    window.localStorage.setItem(CHOSEN_KEY, id)
  } catch {
    // Same as above: the choice still holds for this page through the address.
  }
}

/**
 * The project a page shows and a way to choose another one: the choice goes in the address, so a
 * link keeps it, and in the browser, so the next visit opens on it.
 */
export function useProjectChoice<P extends { id: string; team: boolean }>(list: readonly P[]) {
  const [params, setParams] = useSearchParams()
  const selected = pickProject(list, params.get('project'), rememberedProject())
  const choose = (id: string) => {
    rememberProject(id)
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.set('project', id)
        return next
      },
      { replace: true },
    )
  }
  return { selected, choose }
}
