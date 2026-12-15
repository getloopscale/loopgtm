import { describe, expect, it } from 'vitest'

import { checkOneLanguage, checkReaderText } from './reader-text'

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

describe('checkOneLanguage', () => {
  const english = [
    '## A checklist for your support agent',
    '',
    'Write down one workflow, the documents the agent may use, and the questions a person takes. [1]',
    '',
    '- [ ] **Named owners.** Ana approves the documents and decides whether the pilot can start.',
  ].join('\n')
  const portuguese = [
    '## Checklist para o piloto de um agente',
    '',
    'Anote um único fluxo, os documentos que o agente pode consultar e as perguntas que ficam com uma pessoa. [1]',
    '',
    '- [ ] **Responsáveis.** Ana aprova os documentos e decide se o piloto pode começar com a equipe.',
  ].join('\n')

  it('passes an article written in English', () => {
    expect(checkOneLanguage(english)).toEqual([])
  })

  it('refuses an article that carries its Portuguese version below the English one', () => {
    expect(checkOneLanguage(`${english}\n\n${portuguese}`)).toEqual([
      'The article has text in Portuguese from line 7 on: write it once, in English only. The Portuguese version is made from it afterwards',
    ])
  })

  it('passes one quoted sentence in Portuguese', () => {
    const quote =
      '> Anote os documentos que o agente pode consultar e as perguntas para uma pessoa.'
    expect(checkOneLanguage(`${english}\n\n${quote}`)).toEqual([])
  })

  it('passes Portuguese text inside a code block, such as a sample message', () => {
    expect(checkOneLanguage(`${english}\n\n\`\`\`text\n${portuguese}\n\`\`\``)).toEqual([])
  })
})
