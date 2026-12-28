// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/lib/commands.test.ts. See NOTICE.
import { describe, expect, it } from 'vitest'

import { commands, GO_KEYS, targetOf } from './commands'
import { en } from './copy/en'

describe('what the palette offers', () => {
  it('starts with the overview and names the key of each place', () => {
    const [
      overview,
      first,
      bots,
      meetings,
      second,
      queue,
      calendar,
      seo,
      geo,
      analytics,
      influencers,
      videos,
      automations,
      third,
      fourth,
    ] = commands({
      t: en,
      dark: true,
    })
    expect(overview).toMatchObject({ id: 'go:/', label: en.places.overview, hint: 'G then H' })
    expect(first).toMatchObject({ id: 'go:/projects', label: en.places.projects, hint: 'G then P' })
    expect(bots).toMatchObject({ id: 'go:/bots', label: en.places.bots, hint: 'G then B' })
    expect(meetings).toMatchObject({
      id: 'go:/meetings',
      label: en.places.meetings,
      hint: 'G then M',
    })
    expect(second).toMatchObject({
      id: 'go:/strategy',
      label: en.places.strategy,
      hint: 'G then D',
    })
    expect(queue).toMatchObject({ id: 'go:/queue', label: en.places.queue, hint: 'G then Q' })
    expect(calendar).toMatchObject({
      id: 'go:/calendar',
      label: en.places.calendar,
      hint: 'G then A',
    })
    expect(seo).toMatchObject({ id: 'go:/seo', label: en.places.seo, hint: 'G then O' })
    expect(geo).toMatchObject({ id: 'go:/geo', label: en.places.geo, hint: 'G then G' })
    expect(analytics).toMatchObject({
      id: 'go:/analytics',
      label: en.places.analytics,
      hint: 'G then N',
    })
    expect(influencers).toMatchObject({
      id: 'go:/influencers',
      label: en.places.influencers,
      hint: 'G then I',
    })
    expect(videos).toMatchObject({ id: 'go:/videos', label: en.places.videos, hint: 'G then V' })
    expect(automations).toMatchObject({
      id: 'go:/automations',
      label: en.places.automations,
      hint: 'G then U',
    })
    expect(third).toMatchObject({ id: 'go:/setup', label: en.places.setup, hint: 'G then S' })
    expect(fourth).toMatchObject({ id: 'go:/chat', label: en.places.chat, hint: 'G then C' })
  })

  it('has a place for every key, and a key for every place', () => {
    const places = commands({ t: en, dark: true })
      .filter((c) => c.group === en.palette.places)
      .map((c) => c.id.slice(3))
    expect(places.sort()).toEqual(Object.values(GO_KEYS).sort())
  })

  it('offers only the places that work today', () => {
    expect(Object.values(GO_KEYS).sort()).toEqual([
      '/',
      '/analytics',
      '/automations',
      '/bots',
      '/calendar',
      '/chat',
      '/geo',
      '/influencers',
      '/meetings',
      '/projects',
      '/queue',
      '/seo',
      '/setup',
      '/strategy',
      '/videos',
    ])
  })

  it('offers the theme the page is not in', () => {
    const label = (dark: boolean) =>
      commands({ t: en, dark }).find((c) => c.id === 'act:theme')?.label
    expect(label(true)).toBe(en.topBar.lightTheme)
    expect(label(false)).toBe(en.topBar.darkTheme)
  })

  it('lists the conversations, and names one that has no title', () => {
    const chats = [
      { id: 'a', title: 'Backlog' },
      { id: 'b', title: '' },
    ]
    const items = commands({ t: en, dark: true, chats }).filter((c) => c.group === en.palette.chats)
    expect(items.map((c) => [c.id, c.label])).toEqual([
      ['chat:a', 'Backlog'],
      ['chat:b', en.palette.untitledChat],
    ])
  })
})

describe('what choosing a command does', () => {
  it.each([
    ['go:/projects', { to: '/projects' }],
    ['go:/', { to: '/' }],
    ['chat:9f:x', { chat: '9f:x' }],
    ['act:theme', { action: 'theme' }],
    ['act:language', { action: 'language' }],
    ['act:unknown', undefined],
    ['task:12', undefined],
    ['nothing', undefined],
  ])('%s', (id, target) => {
    expect(targetOf(id)).toEqual(target)
  })

  it('leads every command of the list somewhere', () => {
    const all = commands({ t: en, dark: true, chats: [{ id: 'a', title: 'x' }] })
    for (const c of all) expect(targetOf(c.id), c.id).toBeDefined()
  })
})
