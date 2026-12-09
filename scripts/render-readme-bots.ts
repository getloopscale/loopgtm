/**
 * Writes the images of the bots the README shows, from the faces in the app. Run it after a
 * change to `src/shared/mascot-shapes.ts`, `src/shared/bot-look.ts` or the preset bots:
 *
 *   npx tsx scripts/render-readme-bots.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { readmeBotFiles } from '../src/server/bots/readme-faces'

for (const file of readmeBotFiles()) {
  mkdirSync(dirname(file.path), { recursive: true })
  writeFileSync(file.path, file.content)
  console.log(`wrote ${file.path}`)
}
