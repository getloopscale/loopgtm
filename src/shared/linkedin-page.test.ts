import { describe, expect, it } from 'vitest'

import { linkedinPageId, linkedinPageUrl } from './linkedin-page'

describe('a LinkedIn company page address', () => {
  it('gives the id or the name the page has in its address, from any of its pages', () => {
    expect(linkedinPageId('https://www.linkedin.com/company/144213261/')).toBe('144213261')
    expect(linkedinPageId('https://www.linkedin.com/company/getloopscale')).toBe('getloopscale')
    expect(
      linkedinPageId('https://linkedin.com/company/144213261/admin/page-posts/published/'),
    ).toBe('144213261')
  })

  it('refuses an address that is not a company page on LinkedIn', () => {
    expect(linkedinPageId('https://www.linkedin.com/in/marianamartinsfc/')).toBeNull()
    expect(linkedinPageId('https://evil.example/company/144213261/')).toBeNull()
    expect(linkedinPageId('getloopscale')).toBeNull()
  })

  it('is written back as the page address the panel links to', () => {
    expect(linkedinPageUrl('144213261')).toBe('https://www.linkedin.com/company/144213261/')
  })
})
