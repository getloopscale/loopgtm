import { useEffect, useRef, useState } from 'react'

import { loadEcharts } from '../../lib/echarts'

type Instance = {
  setOption: (option: Record<string, unknown>, notMerge?: boolean) => void
  resize: () => void
}

/**
 * One chart of the overview. ECharts loads on first use, the chart follows its box's width, and
 * a new option redraws it in place. It is an image to a screen reader: every chart of the page
 * has its numbers in a table next to it.
 */
export function EChart({
  option,
  label,
  className,
}: {
  option: Record<string, unknown>
  label: string
  /** The height of the box, as a class, axis labels included. */
  className: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<Instance | null>(null)
  const latest = useRef(option)
  latest.current = option
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const el = box.current
    if (!el) return
    let disposed = false
    let dispose = () => {}
    loadEcharts()
      .then((echarts) => {
        if (disposed) return
        const instance = echarts.init(el, null, { renderer: 'svg' })
        instance.setOption(latest.current, true)
        chart.current = instance
        const resize = new ResizeObserver(() => instance.resize())
        resize.observe(el)
        dispose = () => {
          resize.disconnect()
          instance.dispose()
          chart.current = null
        }
      })
      .catch((e: unknown) => {
        // The numbers stay readable in the table beside the chart.
        console.error('chart code failed to load', e)
        if (!disposed) setFailed(true)
      })
    return () => {
      disposed = true
      dispose()
    }
  }, [])

  useEffect(() => {
    chart.current?.setOption(option, true)
  }, [option])

  if (failed) return null
  return <div ref={box} role="img" aria-label={label} className={`w-full min-w-0 ${className}`} />
}
