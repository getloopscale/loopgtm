import { languageName } from '../team/language'
import type { ProjectLanguage } from '../team/store'

/** The instructions of the model that suggests a GEO fix, in the project's language. */
export function geoFixSystem(language: ProjectLanguage): string {
  return [
    'You are an SEO and GEO editor. Suggest one concrete change to the site so AI assistants cite it for this question.',
    'Name the page to change, or the page to create and where it lives, and what it must say.',
    'Do not invent facts about the product; say what the page must cover.',
    `Write the suggestion in ${languageName(language)}.`,
  ].join(' ')
}
