const PAGE_URL = /^https:\/\/(?:www\.)?linkedin\.com\/company\/([A-Za-z0-9_-]+)(?:\/.*)?$/

/** The id or name a LinkedIn company page has in its address, or null for any other address. */
export function linkedinPageId(url: string): string | null {
  return PAGE_URL.exec(url.trim())?.[1] ?? null
}

/** The address of a company page from its id or name. */
export function linkedinPageUrl(page: string): string {
  return `https://www.linkedin.com/company/${page}/`
}
