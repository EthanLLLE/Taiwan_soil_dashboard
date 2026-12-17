import { useMemo, useState } from 'react'
import type { Bundle, Stats } from './data'
import { NO_DISTRICT, isValid } from './data'
import Chart from './Chart'
import { useTheme } from './theme'
import { CLASS_LABELS, areaClass, classOf, fieldOf, formatInt, formatPercent, formatValue } from './scale'

interface Selection {
  county: string | null
  districtCode: string | null
}

export function selectionStats(bundle: Bundle, field: string, { county, districtCode }: Selection): Stats | undefined {
  if (districtCode) return bundle.district[districtCode]?.[field]
  if (county) return bundle.county[county]?.[field]
  return bundle.meta.national[field]
}

export function selectionName(bundle: Bundle, { county, districtCode }: Selection): string {
  if (districtCode) {
    const d = bundle.meta.districts.find((x) => x.code === districtCode)
    return d ? `${d.county}${d.district}` : '—'
  }
  return county ?? '全國'
}

function inSelection(bundle: Bundle, index: number, { county, districtCode }: Selection): boolean {
  if (!county) return true
  const d = bundle.grid.district[index]
  if (d === NO_DISTRICT) return false
  const info = bundle.meta.districts[d]
  return info.county === county && (!districtCode || info.code === districtCode)
}

/* ---------- KPI ---------- */

export function KpiRow({ bundle, field, selection, ph }: {
  bundle: Bundle; field: string; selection: Selection; ph: Float32Array | null
}) {
  const { meta } = bundle
  const info = fieldOf(meta, field)
  const stats = selectionStats(bundle, field, selection)
  const national = meta.national[field]
  const acid = useMemo(() => {
    if (!ph) return null
    let valid = 0, low = 0
    for (let i = 0; i < ph.length; i++) {
      const v = ph[i]
      if (!isValid(v) || !inSelection(bundle, i, selection)) continue
      valid++
      if (v < 5.5) low++
    }
    return valid ? low / valid : null
  }, [ph, bundle, selection])
  const gridCount = stats?.grid_count ?? 0
  const delta = stats?.p50 != null && national.p50 != null && selection.county ? stats.p50 - national.p50 : null

  return (
    <div className="kpis">
      <Kpi label="網格數" value={formatInt(gridCount)} sub={`250 m × 250 m · ${selectionName(bundle, selection)}`} />
      <Kpi label="涵蓋面積" value={`${formatInt(Math.round(gridCount * 0.0625))} km²`}
        sub={selection.county ? `占全國 ${formatPercent(gridCount / meta.grid_count, 1)}` : `${meta.county_count} 縣市 · ${meta.district_count} 鄉鎮市區`} />
      <Kpi label={`${info.label} 中位數`} value={formatValue(stats?.p50)}
        sub={delta == null ? `P25–P75：${formatValue(stats?.p25)}–${formatValue(stats?.p75)}`
          : `全國 ${formatValue(national.p50)}（${delta >= 0 ? '+' : ''}${formatValue(delta)}）`} />
      <Kpi label="有效率" value={formatPercent(stats?.coverage)}
        sub={stats ? `${formatInt(stats.valid)} 格有效；零值 ${formatInt(stats.zero)}、負值 ${formatInt(stats.negative)}` : '—'}
        warn={stats != null && stats.coverage < 0.5} />
      <Kpi label="全國後 20% 占比" value={formatPercent(stats?.class_share?.[0])}
        sub={`${info.label} < ${formatValue(meta.breaks[field][0])}（全國 P20）`} />
      <Kpi label="pH < 5.5 占比" value={formatPercent(acid)} sub="水法 pH · 通用參考值，非發布單位門檻" />
    </div>
  )
}

function Kpi({ label, value, sub, warn }: { label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}{warn && <span className="kpi-warn" title="有效率低於 50%">⚠ 有效率低</span>}</div>
      <div className="kpi-sub">{sub}</div>
    </div>
  )
}

/* ---------- 排名 ---------- */

export function RankingPanel({ bundle, field, selection, onSelect }: {
  bundle: Bundle; field: string; selection: Selection; onSelect: (county: string | null, code: string | null) => void
}) {
  const theme = useTheme()
  const INK = theme.ink
  const CLASS_COLORS = theme.classColors
  const { meta } = bundle
  const [asTable, setAsTable] = useState(false)
  const breaks = meta.breaks[field]
  const byCounty = selection.county == null
  const items = useMemo(() => {
    const rows = byCounty
      ? meta.counties.map((c) => ({ key: c, name: c, county: c, code: null as string | null, stats: bundle.county[c]?.[field] }))
      : meta.districts.filter((d) => d.county === selection.county)
        .map((d) => ({ key: d.code, name: d.district, county: d.county, code: d.code as string | null, stats: bundle.district[d.code]?.[field] }))
    const ranked = rows.filter((r) => r.stats?.rankable && r.stats.p50 != null)
      .sort((a, b) => b.stats!.p50! - a.stats!.p50!)
    const skipped = rows.filter((r) => !(r.stats?.rankable && r.stats.p50 != null))
    return { ranked, skipped }
  }, [bundle, field, byCounty, selection.county, meta])

  const option = useMemo(() => {
    const rows = [...items.ranked].reverse()
    return {
      grid: { left: 8, right: 56, top: 4, bottom: 4, containLabel: true },
      xAxis: { type: 'value', splitLine: { lineStyle: { color: INK.grid } }, axisLabel: { color: INK.secondary } },
      yAxis: { type: 'category', data: rows.map((r) => r.name), axisTick: { show: false },
        axisLine: { lineStyle: { color: INK.axis } },
        axisLabel: { color: INK.primary, fontSize: 12 } },
      tooltip: { trigger: 'item', formatter: (p: { dataIndex: number }) => {
        const r = rows[p.dataIndex]; const s = r.stats!
        return `<b>${r.county}${r.code ? r.name : ''}</b><br/>中位數 ${formatValue(s.p50)}（P25–P75 ${formatValue(s.p25)}–${formatValue(s.p75)}）`
          + `<br/>有效 ${formatInt(s.valid)} / ${formatInt(s.grid_count)} 格（${formatPercent(s.coverage)}）`
      } },
      series: [{
        type: 'bar', barMaxWidth: 14, barCategoryGap: '30%',
        data: rows.map((r) => ({ value: r.stats!.p50, itemStyle: {
          color: CLASS_COLORS[areaClass(r.stats, breaks)!], borderRadius: [0, 4, 4, 0],
          borderColor: r.code === selection.districtCode && r.code ? INK.primary : 'transparent', borderWidth: 1.5 } })),
        label: { show: true, position: 'right', color: INK.secondary, fontSize: 11,
          formatter: (p: { dataIndex: number }) => `${formatValue(rows[p.dataIndex].stats!.p50)} · ${formatPercent(rows[p.dataIndex].stats!.coverage)}` },
      }],
    }
  }, [items, breaks, selection.districtCode, theme])

  const height = Math.max(160, items.ranked.length * 22 + 16)
  return (
    <section className="panel">
      <header className="panel-head">
        <h2>{byCounty ? '縣市排名' : `${selection.county} 鄉鎮市區排名`}<span className="hint">中位數 · 有效率</span></h2>
        <button className="ghost" onClick={() => setAsTable(!asTable)}>{asTable ? '圖表' : '表格'}</button>
      </header>
      <div className="panel-scroll">
        {asTable ? (
          <table className="table">
            <thead><tr><th>名次</th><th>{byCounty ? '縣市' : '鄉鎮市區'}</th><th>中位數</th><th>P25–P75</th><th>有效／網格</th><th>有效率</th></tr></thead>
            <tbody>
              {items.ranked.map((r, i) => (
                <tr key={r.key} onClick={() => onSelect(r.county, r.code)}>
                  <td>{i + 1}</td><td>{r.name}</td><td>{formatValue(r.stats!.p50)}</td>
                  <td>{formatValue(r.stats!.p25)}–{formatValue(r.stats!.p75)}</td>
                  <td>{formatInt(r.stats!.valid)} / {formatInt(r.stats!.grid_count)}</td><td>{formatPercent(r.stats!.coverage)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div style={{ height }}>
            <Chart label={`${fieldOf(meta, field).label} 排名`} option={option}
              onClick={(p) => { const r = [...items.ranked].reverse()[p.dataIndex]; onSelect(r.county, r.code) }} />
          </div>
        )}
      </div>
      {items.skipped.length > 0 && (
        <p className="note">有效網格少於 {meta.min_valid} 格未排名：{items.skipped.map((r) => r.name).join('、')}</p>
      )}
    </section>
  )
}

/* ---------- 分布 ---------- */

export function DistributionPanel({ bundle, field, values, selection }: {
  bundle: Bundle; field: string; values: Float32Array | null; selection: Selection
}) {
  const theme = useTheme()
  const INK = theme.ink
  const CLASS_COLORS = theme.classColors
  const { meta } = bundle
  const national = meta.national[field]
  const breaks = meta.breaks[field]
  const stats = selectionStats(bundle, field, selection)
  const option = useMemo(() => {
    if (!values || national.p02 == null || national.p98 == null) return null
    const lo = national.p02, hi = national.p98, bins = 30, width = (hi - lo) / bins
    const counts = new Array(bins).fill(0)
    let below = 0, above = 0, total = 0
    for (let i = 0; i < values.length; i++) {
      const v = values[i]
      if (!isValid(v) || !inSelection(bundle, i, selection)) continue
      total++
      if (v < lo) below++
      else if (v >= hi) above++
      else counts[Math.min(bins - 1, Math.floor((v - lo) / width))]++
    }
    const centers = counts.map((_, i) => lo + width * (i + 0.5))
    const marks = [{ name: '全國中位數', xAxis: national.p50, lineStyle: { color: theme.markLine.national, type: 'dashed' as const },
      label: { formatter: '全國', color: INK.secondary } }]
    if (selection.county && stats?.p50 != null) {
      marks.push({ name: '所選中位數', xAxis: stats.p50, lineStyle: { color: theme.markLine.selected, type: 'solid' as never },
        label: { formatter: '所選', color: INK.primary } })
    }
    return {
      option: {
        grid: { left: 8, right: 16, top: 24, bottom: 8, containLabel: true },
        xAxis: { type: 'value', min: lo, max: hi, splitLine: { show: false },
          axisLine: { lineStyle: { color: INK.axis } }, axisLabel: { color: INK.secondary, formatter: (v: number) => formatValue(v) } },
        yAxis: { type: 'value', splitLine: { lineStyle: { color: INK.grid } }, axisLabel: { color: INK.secondary } },
        tooltip: { trigger: 'item', formatter: (p: { dataIndex: number }) => {
          const a = lo + width * p.dataIndex
          return `${formatValue(a)} – ${formatValue(a + width)}<br/>${formatInt(counts[p.dataIndex])} 格（${formatPercent(counts[p.dataIndex] / total, 1)}）`
        } },
        series: [{
          type: 'bar', barWidth: '92%',
          data: centers.map((c, i) => ({ value: [c, counts[i]], itemStyle: { color: CLASS_COLORS[classOf(c, breaks)], borderRadius: [2, 2, 0, 0] } })),
          markLine: { symbol: 'none', silent: true, data: marks },
        }],
      },
      below, above, total,
    }
  }, [values, bundle, selection, national, breaks, stats, theme])

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>數值分布<span className="hint">{selectionName(bundle, selection)} · 顏色同地圖分級</span></h2>
      </header>
      <div className="panel-fill">
        {option ? <Chart label="數值分布直方圖" option={option.option} /> : <div className="loading">載入中…</div>}
      </div>
      {option && (
        <p className="note">顯示全國 P2–P98 範圍；範圍外 {formatInt(option.below + option.above)} 格未畫出（共 {formatInt(option.total)} 格有效）</p>
      )}
    </section>
  )
}

/* ---------- 縣市箱型圖 ---------- */

export function CountyBoxPanel({ bundle, field, selection, onSelect }: {
  bundle: Bundle; field: string; selection: Selection; onSelect: (county: string | null, code: string | null) => void
}) {
  const theme = useTheme()
  const INK = theme.ink
  const { meta } = bundle
  const rows = useMemo(() => meta.counties
    .map((c) => ({ county: c, s: bundle.county[c]?.[field] }))
    .filter((r) => r.s?.rankable && r.s.p50 != null)
    .sort((a, b) => a.s!.p50! - b.s!.p50!), [bundle, field, meta.counties])
  const option = useMemo(() => ({
    grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
    xAxis: { type: 'value', splitLine: { lineStyle: { color: INK.grid } }, axisLabel: { color: INK.secondary, formatter: (v: number) => formatValue(v) } },
    yAxis: { type: 'category', data: rows.map((r) => r.county), axisTick: { show: false },
      axisLine: { lineStyle: { color: INK.axis } }, axisLabel: { color: INK.primary, fontSize: 12 } },
    tooltip: { trigger: 'item', formatter: (p: { dataIndex: number }) => {
      const s = rows[p.dataIndex].s!
      return `<b>${rows[p.dataIndex].county}</b><br/>P90 ${formatValue(s.p90)}<br/>P75 ${formatValue(s.p75)}<br/>中位數 ${formatValue(s.p50)}`
        + `<br/>P25 ${formatValue(s.p25)}<br/>P10 ${formatValue(s.p10)}<br/>有效 ${formatInt(s.valid)} 格（${formatPercent(s.coverage)}）`
    } },
    series: [{
      type: 'boxplot', boxWidth: [6, 12],
      data: rows.map((r) => ({
        value: [r.s!.p10, r.s!.p25, r.s!.p50, r.s!.p75, r.s!.p90],
        itemStyle: r.county === selection.county
          ? { color: theme.box.selectedFill, borderColor: theme.box.selectedStroke, borderWidth: 2 }
          : { color: theme.box.otherFill, borderColor: theme.box.otherStroke, borderWidth: 1 },
      })),
    }],
  }), [rows, selection.county, theme])
  return (
    <section className="panel">
      <header className="panel-head"><h2>縣市分布比較<span className="hint">箱：P25–P75 · 鬚：P10–P90</span></h2></header>
      <div className="panel-fill">
        <Chart label="縣市箱型圖" option={option} onClick={(p) => onSelect(rows[p.dataIndex].county, null)} />
      </div>
    </section>
  )
}

export function Legend({ bundle, field }: { bundle: Bundle; field: string }) {
  const theme = useTheme()
  const CLASS_COLORS = theme.classColors
  const breaks = bundle.meta.breaks[field]
  const edges = ['', ...breaks.map((b) => formatValue(b))]
  return (
    <div className="legend">
      {CLASS_COLORS.map((color, i) => (
        <div key={color} className="legend-row">
          <span className="swatch" style={{ background: color }} />
          <span>{CLASS_LABELS[i]}</span>
          <span className="legend-range">{i === 0 ? `< ${edges[1]}` : i === 4 ? `≥ ${edges[4]}` : `${edges[i]}–${edges[i + 1]}`}</span>
        </div>
      ))}
      <div className="legend-row"><span className="swatch" style={{ background: theme.noData }} /><span>無有效值／資料不足</span></div>
    </div>
  )
}
