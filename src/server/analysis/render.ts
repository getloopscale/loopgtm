import * as echarts from 'echarts'
import sharp from 'sharp'

import { chartOption, type ChartPlan } from '../../shared/analysis'

/**
 * The size a chart is drawn at. A chat app fits the image to a bubble about 400 points wide, so a
 * wider canvas would shrink the 12 point labels below reading size. The PNG is twice as dense, so
 * it stays sharp on a phone.
 */
export const CHART_WIDTH = 560
export const CHART_HEIGHT = 340
const DENSITY = 2

type DrawnPlan = Extract<ChartPlan, { kind: 'line' | 'bar' | 'stacked_bar' }>

/** A chart as SVG, drawn on the server with no browser. */
export function chartSvg(plan: DrawnPlan, language: string): string {
  const chart = echarts.init(null, null, {
    renderer: 'svg',
    ssr: true,
    width: CHART_WIDTH,
    height: CHART_HEIGHT,
  })
  try {
    // The image has no browser to fall back on: DejaVu Sans is the font the production image ships.
    chart.setOption(chartOption(plan, language, 'light', { fontFamily: 'DejaVu Sans, sans-serif' }))
    return chart.renderToSVGString()
  } finally {
    chart.dispose()
  }
}

/** A chart as a PNG, for chat apps, which show images and no charts of their own. */
export async function chartPng(plan: DrawnPlan, language: string): Promise<Buffer> {
  const svg = chartSvg(plan, language)
  return sharp(Buffer.from(svg), { density: 72 * DENSITY })
    .png()
    .toBuffer()
}
