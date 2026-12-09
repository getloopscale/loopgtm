import { mascotLook } from './bot-look'
import { MASCOT_SHAPES } from './mascot-shapes'

/**
 * The bots' faces as standalone SVG files, for places that cannot run the app's React and CSS: the
 * README on GitHub, which shows an SVG through an <img> tag, styles and animation included, but no
 * script. Drawn from the same shapes and colors as `app/bots/Mascot.tsx`, so a face changed in the
 * app changes here too; `scripts/render-readme-bots.ts` writes the files and a test fails when the
 * committed files drift from what this module draws.
 */

const EYE = '#141416'

type Bot = { handle: string; name: string; stage: string }

/** Small numbers from the handle, so faces side by side never blink together. */
function rhythm(handle: string) {
  let h = 7
  for (let i = 0; i < handle.length; i++) h = (h * 33 + handle.charCodeAt(i)) % 9973
  return { blinkSeconds: 3.8 + (h % 25) / 10, offsetSeconds: (h % 40) / 10 }
}

/** One face, as SVG elements on the 64 by 64 box of the app, offset by `-4 -8` like its viewBox. */
function face(bot: Bot, index: number): string {
  const look = mascotLook({ handle: bot.handle, stage: bot.stage, preset: true })
  const shape = MASCOT_SHAPES[look.shape]
  const y = shape.eyeY
  const eye = (x: number) => `M${x - 3.8} ${y}a3.8 4.8 0 1 0 7.6 0a3.8 4.8 0 1 0 -7.6 0Z`
  const shine = (x: number) => `M${x - 0.4} ${y - 2}a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z`
  const { blinkSeconds, offsetSeconds } = rhythm(bot.handle)
  const timing = `--blink:${blinkSeconds}s;--offset:-${offsetSeconds}s`
  return [
    `<g class="bot bot-${index}" style="${timing}">`,
    `<g class="body">`,
    `<path d="${shape.body}" fill="${look.color}" stroke="${look.color}" stroke-width="4" stroke-linejoin="round"/>`,
    shape.crest
      ? `<path d="${shape.crest}" fill="${look.color}" stroke="${look.color}" stroke-width="2" stroke-linejoin="round"/>`
      : '',
    shape.accent
      ? `<path d="${shape.accent}" fill="none" stroke="${look.line}" stroke-width="3" stroke-linecap="round"/>`
      : '',
    `<g class="eyes"><path d="${eye(25)} ${eye(39)}" fill="${EYE}"/><path d="${shine(25.6)} ${shine(39.6)}" fill="#FFFFFF"/></g>`,
    `<path d="M28.5 ${y + 7}q3.5 3 7 0" fill="none" stroke="${EYE}" stroke-width="2.4" stroke-linecap="round"/>`,
    `</g>`,
    `</g>`,
  ]
    .filter(Boolean)
    .join('')
}

/** The motion of the app's mascots: each face breathes and blinks on its own rhythm. */
const STYLE = [
  '.bot .body{transform-box:fill-box;transform-origin:50% 100%;animation:breathe 3.4s ease-in-out var(--offset) infinite}',
  '.bot .eyes{transform-box:fill-box;transform-origin:center;animation:blink var(--blink) linear var(--offset) infinite}',
  '@keyframes breathe{0%,100%{transform:scale(1,1)}50%{transform:scale(1.02,.97)}}',
  '@keyframes blink{0%,90%,94%,100%{transform:scaleY(1)}92%{transform:scaleY(.08)}}',
  '@media (prefers-reduced-motion:reduce){.bot .body,.bot .eyes{animation:none}}',
].join('')

/** A single bot's face, for the table of the team. */
export function botFaceSvg(bot: Bot, size = 48): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -8 72 72" width="${size}" height="${size}" role="img" aria-label="${bot.name}">`,
    `<style>${STYLE}</style>`,
    face(bot, 0),
    `</svg>`,
    '',
  ].join('\n')
}

const BANNER = { width: 1280, height: 360, faceSize: 120, gap: 46, top: 64 }

/** The banner at the top of the README: the seven bots side by side, with their names. */
export function teamBannerSvg(team: readonly Bot[]): string {
  const { width, height, faceSize, gap, top } = BANNER
  const rowWidth = team.length * faceSize + (team.length - 1) * gap
  const left = (width - rowWidth) / 2
  const scale = faceSize / 72
  const faces = team.map((bot, index) => {
    const x = left + index * (faceSize + gap)
    // Every other face sits a little lower, as on the LoopGTM page.
    const y = top + (index % 2 === 0 ? 14 : 0)
    return [
      `<g transform="translate(${x} ${y}) scale(${scale}) translate(4 8)">${face(bot, index)}</g>`,
      `<text x="${x + faceSize / 2}" y="${top + 14 + faceSize + 34}" text-anchor="middle" class="name">${bot.name}</text>`,
    ].join('')
  })
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="The seven LoopGTM bots: ${team.map((bot) => bot.name).join(', ')}">`,
    `<style>${STYLE}.name{font:600 22px -apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;fill:#A6ADA8}.tag{font:500 20px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;fill:#6B7370}</style>`,
    `<rect width="${width}" height="${height}" rx="24" fill="#0D0F10"/>`,
    ...faces,
    `<text x="${width / 2}" y="${height - 30}" text-anchor="middle" class="tag">getloopscale/loopgtm · MIT</text>`,
    `</svg>`,
    '',
  ].join('\n')
}
