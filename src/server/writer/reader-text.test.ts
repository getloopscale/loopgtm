import { describe, expect, it } from 'vitest'

import { checkReaderText } from './reader-text'

describe('checkReaderText', () => {
  it('passes an article written only for its reader', () => {
    const markdown = [
      '## Create the project',
      '',
      'Run the command below. The signature is not verified until you add the key. [1]',
    ].join('\n')

    expect(checkReaderText(markdown)).toEqual([])
  })

  it('refuses a heading that leaves a note for the editor', () => {
    const markdown = [
      '## Create the project',
      '',
      '### Editorial review: Folder tree not verified. Check the README before adding the second figure.',
    ].join('\n')

    expect(checkReaderText(markdown)).toEqual([
      'Line 3 is a note for an editor, not text for the reader: remove it, and leave out what the sources do not show',
    ])
  })

  it.each([
    "Editor's note: confirm the price with the team.",
    '**Note to the reviewer:** this step was not tested.',
    'TODO: add the output of the command',
    '- FIXME check this link',
  ])('refuses the note %j', (line) => {
    expect(checkReaderText(`## Steps\n\n${line}`)).toHaveLength(1)
  })
})
