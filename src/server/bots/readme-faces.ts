import { botFaceSvg, teamBannerSvg } from '../../shared/mascot-svg'
import { PRESET_BOTS } from './presets'

/** The order of the team in the README, the same as its "Meet the team" table and the website. */
const README_ORDER = ['compass', 'atlas', 'scout', 'quill', 'pixel', 'relay', 'gauge'] as const

function readmeTeam() {
  return README_ORDER.map((handle) => {
    const bot = PRESET_BOTS.find((preset) => preset.handle === handle)
    if (!bot)
      throw new Error(`README team: no preset bot with handle "${handle}" in bots/presets.ts`)
    return bot
  })
}

/**
 * Every image of the bots the README shows, with the path it is committed at. Written by
 * `scripts/render-readme-bots.ts`; `readme-faces.test.ts` fails when a committed file differs.
 */
export function readmeBotFiles(): { path: string; content: string }[] {
  const team = readmeTeam()
  return [
    { path: 'assets/bots/team.svg', content: teamBannerSvg(team) },
    ...team.map((bot) => ({ path: `assets/bots/${bot.handle}.svg`, content: botFaceSvg(bot) })),
  ]
}
