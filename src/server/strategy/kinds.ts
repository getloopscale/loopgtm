/** What each strategy document covers. The order is the order the interface lists them. */
export const DOCUMENT_KINDS = [
  {
    kind: 'product',
    title: 'Product',
    needs: [],
    brief:
      'What the product is, who it is for, what it does, how it is priced and what sets it apart, as the site states it.',
  },
  {
    kind: 'marketing-strategy',
    title: 'Marketing strategy',
    needs: [],
    brief:
      'Positioning, two or three personas with the problem each one has, the channels that reach them, and a 30 day plan as four weeks of concrete actions. Personas and positioning cite the pages they come from; each plan action is a line starting with "Plan:".',
  },
  {
    kind: 'competitors',
    title: 'Competitors',
    needs: ['search'],
    brief:
      'The products a buyer compares this one with, found in the search results: what each offers, how it is priced and where this product is stronger or weaker. Every competitor fact cites a search result or a page of the site. Leave out results about unrelated products that only share the name.',
  },
  {
    kind: 'brand-voice',
    title: 'Brand voice',
    needs: [],
    brief:
      'How the brand writes: tone, sentence length, words it uses and avoids, how it addresses the reader, with short quotes from the site as examples.',
  },
  {
    kind: 'content-strategy',
    title: 'Content strategy',
    needs: [],
    brief:
      'The topics the site already covers, the questions its buyers ask that it does not answer yet, and the formats and cadence to cover them. Each proposed piece is a line starting with "Plan:".',
  },
  {
    kind: 'design-guide',
    title: 'Design guide',
    needs: ['styles'],
    brief:
      'Colours, typefaces, spacing and imagery the site uses, read from its stylesheets and pages, so new material looks like the site.',
  },
] as const

export type DocumentKind = (typeof DOCUMENT_KINDS)[number]['kind']

export function documentKind(kind: string) {
  const found = DOCUMENT_KINDS.find((k) => k.kind === kind)
  if (!found) throw new Error(`Unknown document kind "${kind}"`)
  return found
}
