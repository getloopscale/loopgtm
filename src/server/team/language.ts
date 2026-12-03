import type { ProjectLanguage } from './store'

/** How a prompt names a project language, so a model writes in it. */
export function languageName(language: ProjectLanguage): string {
  return language === 'pt-BR'
    ? 'Brazilian Portuguese (pt-BR, never European Portuguese)'
    : 'English'
}
