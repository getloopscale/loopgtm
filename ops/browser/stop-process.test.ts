import { spawn } from 'node:child_process'
import { once } from 'node:events'

import { describe, expect, it } from 'vitest'

import { stopProcess } from './stop-process.mjs'

/** A process that ignores SIGTERM, as x11vnc did with a viewer connected (#293). */
const stubborn = () =>
  spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"])

describe('stopping a helper process', () => {
  it('kills a process that ignores SIGTERM once the time is up', async () => {
    const child = stubborn()
    await new Promise((resolve) => setTimeout(resolve, 300))

    await stopProcess(child, 500)

    expect(child.signalCode).toBe('SIGKILL')
  }, 5_000)

  it('returns at once for a process that already exited', async () => {
    const child = spawn(process.execPath, ['-e', ''])
    await once(child, 'exit')

    await stopProcess(child, 500)

    expect(child.exitCode).toBe(0)
  }, 5_000)
})
