import { onceLoaded } from './loader'

/**
 * ECharts with only the pieces the panel's charts use, loaded the first time a chart is shown, so
 * it stays out of the main bundle.
 */
export const loadEcharts = onceLoaded(() =>
  Promise.all([
    import('echarts/core'),
    import('echarts/charts'),
    import('echarts/components'),
    import('echarts/renderers'),
  ]).then(([core, charts, components, renderers]) => {
    core.use([
      charts.LineChart,
      charts.BarChart,
      charts.ScatterChart,
      components.GridComponent,
      components.TooltipComponent,
      components.LegendComponent,
      components.TitleComponent,
      renderers.SVGRenderer,
    ])
    return core
  }),
)
