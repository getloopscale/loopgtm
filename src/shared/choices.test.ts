import { describe, expect, it } from 'vitest'

import { splitChoices } from './choices'

describe('the answers a bot offers at the end of a message', () => {
  it('are read from the choices block and taken out of the text', () => {
    const text =
      'Hi, I am Lens.\n\nWhat should I watch first?\n\n```choices\nPricing\nProduct news\nWhat they post on X\n```'
    expect(splitChoices(text)).toEqual({
      body: 'Hi, I am Lens.\n\nWhat should I watch first?',
      choices: ['Pricing', 'Product news', 'What they post on X'],
    })
  })

  it('drop list marks and letters the model may add, and blank lines', () => {
    const text = 'Pick one:\n```choices\n- A) Every Monday\n\n* B. Every weekday\n3. Not now\n```'
    expect(splitChoices(text).choices).toEqual(['Every Monday', 'Every weekday', 'Not now'])
  })

  it('keep at most four answers', () => {
    const text = 'Pick:\n```choices\none\ntwo\nthree\nfour\nfive\n```'
    expect(splitChoices(text).choices).toEqual(['one', 'two', 'three', 'four'])
  })

  it('leave a message without a block as it is', () => {
    expect(splitChoices('Three stories today.')).toEqual({
      body: 'Three stories today.',
      choices: [],
    })
  })

  it('leave a block in the middle of a message alone, since only the end offers answers', () => {
    const text = '```choices\nA\n```\nThen more text.'
    expect(splitChoices(text)).toEqual({ body: text, choices: [] })
  })
})
