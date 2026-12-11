import type { BrandKit } from '../../shared/brand'

/**
 * A valid kit for tests, with LoopScale's colours from the website's `app/tokens.css`. It has no
 * font files, no logos and no symbols, so a test adds only what it is about.
 */
export function testKit(over: Partial<BrandKit> = {}): BrandKit {
  return {
    schemaVersion: 1,
    colors: {
      light: {
        background: '#F4F3EF',
        surface: '#FBFAF7',
        line: '#DCDAD3',
        text: '#16191A',
        textMuted: '#5A615F',
        accent: '#556B00',
        accentFill: '#C4E34F',
        onAccent: '#111415',
        accentMark: '#688508',
      },
      dark: {
        background: '#111415',
        surface: '#181C1D',
        line: '#2A3032',
        text: '#E7E6E0',
        textMuted: '#9BA29F',
        accent: '#C4E34F',
        accentFill: '#C4E34F',
        onAccent: '#111415',
        accentMark: '#C4E34F',
      },
    },
    fonts: {
      sans: {
        family: 'Hanken Grotesk',
        files: [],
        licence: 'OFL-1.1',
        fallback: 'ui-sans-serif, system-ui, sans-serif',
      },
    },
    logos: {},
    cover: { background: '#E4E1D8', topicColors: {} },
    symbols: [],
    imagery: { banned: ['robots'], rules: [] },
    motion: { rules: [] },
    ...over,
  }
}
