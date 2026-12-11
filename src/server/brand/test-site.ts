import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import loopscaleSymbols from './loopscale-symbols.json'

/** The website's `app/tokens.css` as it is today. */
export const TOKENS_CSS = `/* LoopScale brand tokens. Light values on :root, dark values under [data-theme="dark"]. */
:root {
  --ls-bg: #F4F3EF;
  --ls-surface: #FBFAF7;
  --ls-line: #DCDAD3;
  --ls-text: #16191A;
  --ls-text-muted: #5A615F;
  --ls-accent: #556B00;        /* lime for text and links on paper, 5.4:1 */
  --ls-accent-mark: #688508;   /* logo dot and large icons only, 3.8:1 */
  --ls-accent-fill: #C4E34F;   /* filled surfaces, pair with --ls-on-accent */
  --ls-on-accent: #111415;
  --ls-ok: #1F7A4F;
  --ls-font-sans: 'Hanken Grotesk', ui-sans-serif, system-ui, 'Segoe UI', sans-serif;
  --ls-font-mono: 'JetBrains Mono', ui-monospace, 'SF Mono', Menlo, monospace;
}
:root[data-theme="dark"] {
  --ls-bg: #111415;
  --ls-surface: #181C1D;
  --ls-line: #2A3032;
  --ls-text: #E7E6E0;
  --ls-text-muted: #9BA29F;
  --ls-accent: #C4E34F;        /* 12.7:1 on --ls-bg */
  --ls-accent-mark: #C4E34F;
  --ls-accent-fill: #C4E34F;
  --ls-on-accent: #111415;
  --ls-ok: #5DB98A;
}
`

/** The `@font-face` rules of the website's `app/globals.css`, among other rules. */
export const GLOBALS_CSS = `@import 'tailwindcss';
@font-face {
  font-family: 'Hanken Grotesk';
  src: url('/fonts/HankenGrotesk-Variable.woff2') format('woff2');
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'JetBrains Mono';
  src: url('/fonts/JetBrainsMono-Variable.woff2') format('woff2');
  font-weight: 100 800;
  font-style: normal;
  font-display: swap;
}
@media (prefers-reduced-motion: reduce) { * { animation: none; } }
`

/** The website's `content/blog/topics.json`, cut to two topics. */
export const TOPICS = [
  { slug: 'ai-agents', en: 'AI agents', 'pt-br': 'Agentes de IA', color: '#CDD5C1' },
  { slug: 'security', en: 'Security', 'pt-br': 'Segurança', color: '#D9D6CD' },
]

/** Bytes that start like a WOFF2 file; the importer reads no further than the signature. */
export const fakeWoff2 = (tag: string) => Buffer.concat([Buffer.from('wOF2'), Buffer.from(tag)])

const OFL = (family: string) =>
  `Copyright 2021 The ${family} Project Authors\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\n`

/**
 * Writes a copy of the website's brand files into `dir`, laid out as the website checkout is:
 * tokens, `@font-face` rules, fonts with their OFL texts, logos, the symbol list and its drawings,
 * and the topics. The fonts are stand-ins; everything else is the website's own content.
 */
export function writeTestSite(dir: string) {
  const write = (path: string, content: string | Buffer) => {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  write('app/tokens.css', TOKENS_CSS)
  write('app/globals.css', GLOBALS_CSS)
  write('public/fonts/HankenGrotesk-Variable.woff2', fakeWoff2('hanken'))
  write('public/fonts/HankenGrotesk-OFL.txt', OFL('Hanken Grotesk'))
  write('public/fonts/JetBrainsMono-Variable.woff2', fakeWoff2('jetbrains'))
  write('public/fonts/JetBrainsMono-OFL.txt', OFL('JetBrains Mono'))
  cpSync(new URL('./fixtures/loopscale-logos/', import.meta.url), join(dir, 'public/brand'), {
    recursive: true,
  })
  cpSync(
    new URL('./fixtures/loopscale-covers/', import.meta.url),
    join(dir, 'content/blog/covers'),
    {
      recursive: true,
    },
  )
  write(
    'content/blog/covers/symbols.json',
    JSON.stringify({
      accent: '#C4E34F',
      paper: '#FBFAF7',
      background: '#E4E1D8',
      symbols: loopscaleSymbols.map(({ name, meaning, alt }) => ({ name, meaning, alt })),
    }),
  )
  write('content/blog/topics.json', JSON.stringify({ topics: TOPICS }))
}
