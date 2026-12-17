import { useEffect, useRef } from 'react'
import * as echarts from 'echarts'
import { useTheme } from './theme'

interface Props {
  option: echarts.EChartsCoreOption
  onClick?: (params: echarts.ECElementEvent) => void
  label: string
}

export default function Chart({ option, onClick, label }: Props) {
  const theme = useTheme()
  const ref = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const clickRef = useRef(onClick)
  clickRef.current = onClick

  useEffect(() => {
    const instance = echarts.init(ref.current!, undefined, { renderer: 'canvas' })
    chart.current = instance
    instance.on('click', (p) => clickRef.current?.(p))
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(ref.current!)
    return () => { observer.disconnect(); instance.dispose() }
  }, [])

  useEffect(() => {
    chart.current?.setOption({
      backgroundColor: 'transparent',
      textStyle: { color: theme.ink.secondary, fontFamily: 'system-ui, "Segoe UI", "Microsoft JhengHei", sans-serif' },
      animationDuration: 300,
      ...option,
      tooltip: {
        backgroundColor: theme.tooltip.background,
        borderColor: theme.tooltip.border,
        textStyle: { color: theme.tooltip.color, fontSize: 13 },
        ...(option.tooltip as object),
      },
    }, { notMerge: true })
  }, [option, theme])

  return <div ref={ref} className="chart" role="img" aria-label={label} />
}
