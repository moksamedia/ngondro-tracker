/**
 * ECharts registration.
 *
 * Only the pieces this application draws are imported, which keeps the chart
 * bundle to what four chart types actually need rather than shipping all of
 * ECharts. The `calendar` coordinate system is the reason ECharts is here at
 * all — it is the single most apt chart for a practice that is measured in
 * years of days.
 */
import { use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { BarChart, HeatmapChart, LineChart } from 'echarts/charts'
import {
  CalendarComponent,
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components'

use([
  CanvasRenderer,
  BarChart,
  LineChart,
  HeatmapChart,
  CalendarComponent,
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
])

export { default as VChart } from 'vue-echarts'

/**
 * Chart chrome for each theme.
 *
 * Axes, gridlines and labels are deliberately low-contrast: the practice
 * colours are the only thing in a chart that carries meaning, and structural
 * ink competing with them is what makes a chart look like a dashboard.
 */
export function chartTheme(dark) {
  return dark
    ? {
        ink: '#ece6e0',
        soft: '#a49a91',
        faint: '#6f665e',
        grid: '#2a2523',
        axis: '#3a3330',
        surface: '#1c1917',
        tooltipBg: 'rgba(28, 25, 23, 0.96)',
        tooltipBorder: '#3a3330',
        empty: '#221e1c',
      }
    : {
        ink: '#2b2724',
        soft: '#6b625b',
        faint: '#9a9089',
        grid: '#efeae3',
        axis: '#ded7cd',
        surface: '#ffffff',
        tooltipBg: 'rgba(255, 255, 255, 0.98)',
        tooltipBorder: '#e6e0d8',
        empty: '#f2ede6',
      }
}

/** Shared tooltip styling, so every chart in the app reads the same way. */
export function tooltipStyle(theme) {
  return {
    backgroundColor: theme.tooltipBg,
    borderColor: theme.tooltipBorder,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: { color: theme.ink, fontSize: 12 },
    extraCssText: 'box-shadow: 0 2px 12px rgba(0,0,0,0.10); border-radius: 4px;',
  }
}

/** Counts get long. 111,111 is easier to read than 111111 at 11px. */
export function formatCount(value) {
  return Number(value || 0).toLocaleString()
}

export function compactCount(value) {
  const number = Number(value || 0)
  if (Math.abs(number) >= 1000) return `${Math.round(number / 100) / 10}k`
  return String(Math.round(number))
}
