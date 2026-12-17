import { useMemo, useState } from 'react'
import DeckGL from '@deck.gl/react'
import { MapView } from '@deck.gl/core'
import type { PickingInfo } from '@deck.gl/core'
import { GeoJsonLayer } from '@deck.gl/layers'
import type { Bundle, GeoFeature, Stats } from './data'
import { NO_DISTRICT } from './data'
import Chart from './Chart'
import { fieldOf, formatInt, formatPercent } from './scale'
import { hexToRgb, useTheme } from './theme'

/** 有效率分級（5 級，沿用地圖序列色階） */
const COVERAGE_EDGES = [0.2, 0.4, 0.6, 0.8]
const COVERAGE_LABELS = ['< 20%', '20–40%', '40–60%', '60–80%', '≥ 80%']
const coverageClass = (c: number) => COVERAGE_EDGES.filter((e) => c >= e).length

/** 依背景亮度挑文字色 */
function inkOn(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#191919' : '#ffffff'
}

export default function Quality({ bundle }: { bundle: Bundle }) {
  const { meta } = bundle
  const [field, setField] = useState(meta.priority[2])

  const totals = useMemo(() => {
    let valid = 0, zero = 0, negative = 0, missing = 0
    for (const f of meta.fields) {
      const s = meta.national[f.code]
      valid += s.valid; zero += s.zero; negative += s.negative; missing += s.missing
    }
    const cells = meta.grid_count * meta.fields.length
    const lowFields = meta.fields.filter((f) => meta.national[f.code].coverage < 0.6)
    return { valid, zero, negative, missing, cells, lowFields }
  }, [meta])

  return (
    <div className="quality">
      <div className="kpis">
        <Kpi label="整體有效率" value={formatPercent(totals.valid / totals.cells)}
          sub={`${formatInt(totals.valid)} / ${formatInt(totals.cells)} 筆（網格 × 21 指標）`} />
        <Kpi label="零值（含義未確認）" value={formatInt(totals.zero)} sub={`占 ${formatPercent(totals.zero / totals.cells, 1)}，不列入統計`} />
        <Kpi label="負值（不合理）" value={formatInt(totals.negative)} sub={`占 ${formatPercent(totals.negative / totals.cells, 1)}，不列入統計`} />
        <Kpi label="有效率 < 60% 指標" value={`${totals.lowFields.length} 項`} sub={totals.lowFields.slice(0, 4).map((f) => f.code).join('、') + (totals.lowFields.length > 4 ? '…' : '')} />
        <Kpi label="行政區未命中網格" value={formatInt(meta.unmatched_grids)} sub="網格中心不在任何鄉鎮界內" />
        <Kpi label="欄義或可信度存疑" value={`${meta.fields.filter((f) => f.unreliable).length} 項`}
          sub={meta.fields.filter((f) => f.unreliable).map((f) => f.code).join('、')} />
      </div>

      <div className="quality-main">
        <StatusPanel bundle={bundle} />
        <CoveragePanel bundle={bundle} field={field} onField={setField} />
        <div className="quality-side">
          <CoverageMapPanel bundle={bundle} field={field} />
          <IssuesPanel bundle={bundle} />
        </div>
      </div>
    </div>
  )
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-sub" title={sub}>{sub}</div>
    </div>
  )
}

/* ---------- 各指標資料狀態 ---------- */

function StatusPanel({ bundle }: { bundle: Bundle }) {
  const { meta } = bundle
  const theme = useTheme()
  const [asTable, setAsTable] = useState(false)
  const rows = useMemo(() => [...meta.fields].sort((a, b) => meta.national[b.code].coverage - meta.national[a.code].coverage),
    [meta])
  const colors = { valid: theme.series[0], zero: theme.series[1], negative: theme.series[2] }
  const option = useMemo(() => {
    const list = [...rows].reverse()
    const pct = (key: 'valid' | 'zero' | 'negative') => list.map((f) => meta.national[f.code][key] / meta.grid_count * 100)
    const series = ([['valid', '有效'], ['zero', '零值'], ['negative', '負值']] as const).map(([key, name], i, all) => ({
      name, type: 'bar', stack: 'status', barWidth: 12, data: pct(key),
      itemStyle: { color: colors[key], borderColor: theme.name === 'light' ? '#ffffff' : '#191919', borderWidth: 1,
        borderRadius: i === all.length - 1 ? [0, 4, 4, 0] : i === 0 ? [4, 0, 0, 4] : 0 },
      emphasis: { focus: 'series' },
      // 有效率標在整條的右端（掛在最後一段上）
      label: i === all.length - 1 ? { show: true, position: 'right', color: theme.ink.secondary, fontSize: 11,
        formatter: (p: { dataIndex: number }) => formatPercent(meta.national[list[p.dataIndex].code].coverage) } : { show: false },
    }))
    return {
      legend: { top: 0, left: 0, itemWidth: 12, itemHeight: 12, textStyle: { color: theme.ink.secondary } },
      grid: { left: 8, right: 44, top: 28, bottom: 4, containLabel: true },
      xAxis: { type: 'value', max: 100, splitLine: { lineStyle: { color: theme.ink.grid } },
        axisLabel: { color: theme.ink.secondary, formatter: '{value}%' } },
      yAxis: { type: 'category', data: list.map((f) => f.code), axisTick: { show: false },
        axisLine: { lineStyle: { color: theme.ink.axis } },
        axisLabel: { color: theme.ink.primary, fontSize: 11, fontFamily: 'ui-monospace, Consolas, monospace' } },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (params: { dataIndex: number }[]) => {
        const f = list[params[0].dataIndex]; const s = meta.national[f.code]
        return `<b>${f.label}</b>（${f.code}）<br/>有效 ${formatInt(s.valid)}（${formatPercent(s.coverage, 1)}）`
          + `<br/>零值 ${formatInt(s.zero)}<br/>負值 ${formatInt(s.negative)}<br/>缺值 ${formatInt(s.missing)}`
          + (f.unreliable ? `<br/>⚠ ${f.unreliable}` : '')
      } },
      series,
    }
  }, [rows, meta, theme, colors.valid, colors.zero, colors.negative])

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>各指標資料狀態<span className="hint">全國 {formatInt(meta.grid_count)} 格 · 依有效率排序</span></h2>
        <button className="ghost" onClick={() => setAsTable(!asTable)}>{asTable ? '圖表' : '表格'}</button>
      </header>
      {asTable ? (
        <div className="panel-scroll">
          <table className="table">
            <thead><tr><th>指標</th><th className="num">有效</th><th className="num">有效率</th><th className="num">零值</th><th className="num">負值</th><th className="num">缺值</th></tr></thead>
            <tbody>
              {rows.map((f) => {
                const s = meta.national[f.code]
                return (
                  <tr key={f.code}>
                    <td>{f.label} <span className="ind-code">{f.code}</span>{f.unreliable && <span className="warn-inline"> ⚠</span>}</td>
                    <td className="num">{formatInt(s.valid)}</td><td className="num">{formatPercent(s.coverage, 1)}</td>
                    <td className="num">{formatInt(s.zero)}</td><td className="num">{formatInt(s.negative)}</td><td className="num">{formatInt(s.missing)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="panel-fill"><Chart label="各指標有效、零值、負值比例" option={option} /></div>
      )}
      <p className="note">零值：原始檔為 0，資料集未說明是「未檢測」或真實 0。負值：濃度不應為負，研判為資料錯誤。兩者皆不列入統計與地圖。</p>
    </section>
  )
}

/* ---------- 縣市 × 指標有效率 ---------- */

function CoveragePanel({ bundle, field, onField }: { bundle: Bundle; field: string; onField: (f: string) => void }) {
  const { meta } = bundle
  const theme = useTheme()
  const counties = useMemo(() => [...meta.counties]
    .sort((a, b) => (bundle.county[b]?.[meta.fields[0].code]?.grid_count ?? 0) - (bundle.county[a]?.[meta.fields[0].code]?.grid_count ?? 0)),
  [bundle, meta])
  const fields = meta.fields
  return (
    <section className="panel coverage-panel">
      <header className="panel-head">
        <h2>縣市 × 指標有效率<span className="hint">依網格數排序 · 點欄名在地圖上看鄉鎮分布</span></h2>
      </header>
      <div className="panel-scroll">
        <table className="table coverage-table">
          <thead>
            <tr>
              <th>縣市</th>
              <th className="num">網格</th>
              {fields.map((f) => (
                <th key={f.code} className={`vert ${f.code === field ? 'active' : ''}`} title={`${f.label}（${f.code}）`}>
                  <button onClick={() => onField(f.code)} aria-pressed={f.code === field}><span>{f.code}</span></button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {counties.map((c) => {
              const stats = bundle.county[c]
              return (
                <tr key={c}>
                  <th scope="row">{c}</th>
                  <td className="num muted">{formatInt(stats[fields[0].code].grid_count)}</td>
                  {fields.map((f) => {
                    const s: Stats = stats[f.code]
                    const bg = theme.classColors[coverageClass(s.coverage)]
                    return (
                      <td key={f.code} className={`cov-cell ${f.code === field ? 'active' : ''}`}
                        style={{ background: bg, color: inkOn(bg) }}
                        title={`${c}｜${f.label}\n有效 ${formatInt(s.valid)} / ${formatInt(s.grid_count)} 格（${formatPercent(s.coverage, 1)}）\n零值 ${formatInt(s.zero)}、負值 ${formatInt(s.negative)}`}>
                        {Math.round(s.coverage * 100)}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <CoverageLegend />
    </section>
  )
}

function CoverageLegend() {
  const theme = useTheme()
  return (
    <div className="legend horizontal">
      <span className="note">有效率（%）</span>
      {COVERAGE_LABELS.map((label, i) => (
        <span key={label} className="legend-item"><span className="swatch" style={{ background: theme.classColors[i] }} />{label}</span>
      ))}
    </div>
  )
}

/* ---------- 鄉鎮有效率地圖 ---------- */

function CoverageMapPanel({ bundle, field }: { bundle: Bundle; field: string }) {
  const { meta } = bundle
  const theme = useTheme()
  const info = fieldOf(meta, field)
  const rgb = useMemo(() => theme.classColors.map(hexToRgb), [theme])
  const layers = [
    new GeoJsonLayer<GeoFeature['properties']>({
      id: 'coverage',
      data: bundle.districts as never,
      filled: true,
      stroked: true,
      pickable: true,
      getFillColor: (f) => {
        const s = f.properties.code ? bundle.district[f.properties.code]?.[field] : undefined
        if (!f.properties.has_data || !s) return [0, 0, 0, 0]
        return [...rgb[coverageClass(s.coverage)], 235]
      },
      getLineColor: [...theme.map.districtStroke, 255],
      getLineWidth: 0.6,
      lineWidthUnits: 'pixels',
      updateTriggers: { getFillColor: [field, theme.name], getLineColor: theme.name },
    }),
    new GeoJsonLayer({
      id: 'county-line', data: bundle.counties as never, filled: false,
      getLineColor: theme.map.countyLine, getLineWidth: 1, lineWidthUnits: 'pixels',
    }),
  ]
  const tooltip = ({ object }: PickingInfo) => {
    if (!object) return null
    const p = (object as GeoFeature).properties
    const s = p.code ? bundle.district[p.code]?.[field] : undefined
    const style = { background: theme.tooltip.background, color: theme.tooltip.color, fontSize: '13px', borderRadius: '6px',
      padding: '8px 10px', border: `1px solid ${theme.tooltip.border}` }
    return { style, html: s
      ? `<b>${p.county}${p.district}</b><br/>${info.label} 有效率 ${formatPercent(s.coverage)}<br/>有效 ${formatInt(s.valid)} / ${formatInt(s.grid_count)} 格`
      : `<b>${p.county}${p.district}</b><br/>無網格資料` }
  }
  return (
    <section className="panel quality-map-panel">
      <header className="panel-head"><h2>鄉鎮有效率<span className="hint">{info.label}（{info.code}）</span></h2></header>
      <div className="quality-map">
        <DeckGL views={new MapView({ repeat: false })} controller={{ dragRotate: false, touchRotate: false }}
          initialViewState={{ longitude: 120.95, latitude: 23.6, zoom: 6.3 }} layers={layers} getTooltip={tooltip} />
      </div>
      <CoverageLegend />
    </section>
  )
}

/* ---------- 已知問題 ---------- */

function IssuesPanel({ bundle }: { bundle: Bundle }) {
  const { meta, grid } = bundle
  const [showGrids, setShowGrids] = useState(false)
  const unmatched = useMemo(() => {
    const list: { lat: number; lon: number }[] = []
    for (let i = 0; i < grid.count; i++) {
      if (grid.district[i] === NO_DISTRICT) list.push({ lon: grid.positions[2 * i], lat: grid.positions[2 * i + 1] })
    }
    return list
  }, [grid])
  return (
    <section className="panel">
      <header className="panel-head"><h2>已知資料問題</h2></header>
      <ul className="issues">
        <li><b>單位與分級門檻未公布</b>：資料字典各欄單位、檢測細節均「待確認」，儀表板分級採全國相對分位。</li>
        <li><b>採樣年份與深度未確認</b>：資料集 2019-12 上架，實際採樣時間不明。</li>
        {meta.fields.filter((f) => f.unreliable).map((f) => (
          <li key={f.code}><b>{f.label}（{f.code}）</b>：{f.unreliable}。</li>
        ))}
        <li><b>孟立克三號欄位覆蓋不均</b>：M3 系列全國約 45% 有效，部分縣市接近 0%，跨縣市比較需看有效率。</li>
        <li>
          <b>行政區未命中 {formatInt(unmatched.length)} 格</b>：網格中心未落在 {meta.boundary_layer} 任何鄉鎮界內，計入全國但不計入縣市。
          <button className="ghost tiny" onClick={() => setShowGrids(!showGrids)}>{showGrids ? '收合' : '列出座標'}</button>
        </li>
      </ul>
      {showGrids && (
        <div className="panel-scroll unmatched-list">
          <table className="table">
            <thead><tr><th>#</th><th className="num">緯度</th><th className="num">經度</th></tr></thead>
            <tbody>
              {unmatched.map((g, i) => (
                <tr key={i}><td>{i + 1}</td><td className="num">{g.lat.toFixed(5)}</td><td className="num">{g.lon.toFixed(5)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
