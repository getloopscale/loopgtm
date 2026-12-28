// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/SetupCount.test.ts. See NOTICE.
import { describe, expect, it } from 'vitest'

import type { SetupItem } from '../../../shared/panel'

import { setupAttention } from './SetupCount'

const item = (id: SetupItem['id'], status: SetupItem['status']): SetupItem => ({ id, status })

describe('setupAttention', () => {
  it('is nothing while the report is unknown or every item is ok', () => {
    expect(setupAttention(undefined)).toBeUndefined()
    expect(
      setupAttention({ ready: true, items: [item('chatgpt', 'ok'), item('project', 'ok')] }),
    ).toBeUndefined()
  })

  it('counts the missing items', () => {
    expect(
      setupAttention({ ready: false, items: [item('chatgpt', 'ok'), item('project', 'missing')] }),
    ).toEqual({ count: 1 })
    expect(
      setupAttention({
        ready: false,
        items: [item('chatgpt', 'missing'), item('project', 'missing')],
      }),
    ).toEqual({ count: 2 })
  })
})
