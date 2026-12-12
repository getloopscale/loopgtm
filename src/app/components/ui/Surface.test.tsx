// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { ChartLine } from 'lucide-react'
import { afterEach, describe, expect, it } from 'vitest'

import { Surface } from './Surface'

afterEach(cleanup)

// jsdom does no layout, so these read the flex classes that decide what gives way on a narrow screen.
const classesOf = (element: Element | null) => (element?.className ?? '').split(/\s+/)

describe('Surface heading on a narrow screen', () => {
  function renderCard(lede?: string) {
    render(
      <Surface
        title="Visits per day and what went out"
        icon={ChartLine}
        lede={lede}
        action={<a href="/analytics">Analytics</a>}
      >
        <p>body</p>
      </Surface>,
    )
    const title = screen.getByRole('heading', { name: 'Visits per day and what went out' })
    const action = screen.getByRole('link', { name: 'Analytics' }).parentElement
    return { title, action }
  }

  it('lets a long title wrap instead of pushing the action out of the strip', () => {
    const { title } = renderCard()

    expect(classesOf(title)).toContain('min-w-0')
    expect(classesOf(title)).not.toContain('shrink-0')
    expect(classesOf(title)).toContain('break-words')
  })

  it('keeps the action at its full width, apart from the title by the strip gap', () => {
    const { action } = renderCard()

    expect(classesOf(action)).toContain('shrink-0')
    expect(classesOf(action?.parentElement ?? null)).toContain('gap-2')
  })

  it('gives the lede only the room the title leaves, cut with an ellipsis', () => {
    renderCard('Each dot is a day something was published.')
    const lede = screen.getByText('Each dot is a day something was published.')

    expect(classesOf(lede)).toEqual(expect.arrayContaining(['min-w-0', 'flex-1', 'truncate']))
  })
})
