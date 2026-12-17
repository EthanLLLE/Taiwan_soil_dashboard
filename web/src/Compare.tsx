import { useEffect, useMemo, useState } from 'react'
import type { Bundle, Field, Stats } from './data'
import { loadSortedValid, percentileOf } from './data'
import Chart from './Chart'
import { CLASS_LABELS, classOf, fieldOf, formatInt, formatPercent, formatValue } from './scale'
import { hexToRgb, useTheme } from './theme'

export interface Area {
  county: string
  /** 鄉鎮代碼；空值表示整個縣市 */
  code: string | null
  /** 固定的類別色槽（0–3），移除其他區域時顏色不變 */
  slot: number
}

export const MAX_AREAS = 4
const LOW_COVERAGE = 0.5

export const areaKey = (a: Pick<Area, 'county' | 'code'>) => a.code ?? a.county

/** 加入區域並配給最小的空色槽；清單已滿時移除最早加入的一筆。 */
export function addArea(list: Area[], area: Pick<Area, 'county' | 'code'>): Area[] {
  if (list.some((a) => areaKey(a) === areaKey(area))) return list
  const kept = list.length >= MAX_AREAS ? list.slice(1) : list
  const used = new Set(kept.map((a) => a.slot))
  const slot = [0, 1, 2, 3].find((i) => !used.has(i)) ?? 0
  return [...kept, { ...area, slot }]
}

export function areaName(bundle: Bundle, area: Area): string {
  if (!area.code) return area.county
  const d = bundle.meta.districts.find((x) => x.code === area.code)
  return d ? `${d.county}${d.district}` : area.code
}

function areaStats(bundle: Bundle, area: Area, field: string): Stats | undefined {
  return area.code ? bundle.district[area.code]?.[field] : bundle.county[area.county]?.[field]
}

/** 依背景亮度挑選文字色（相對亮度 > 0.4 用深字） */
function inkOn(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#191919' : '#ffffff'
}

interface Props {
  bundle: Bundle
  areas: Area[]
  onAreasChange: (areas: Area[]) => void
}

export default function Compare({ bundle, areas, onAreasChange }: Props) {
  const { meta } = bundle
  const theme = useTheme()
  const [detail, setDetail] = useState(meta.priority[0])
  const [sorted, setSorted] = useState<Record<string, Float32Array> | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    Promise.all(meta.fields.map((f) => loadSortedValid(f.code).then((s) => [f.code, s] as const)))
      .then((entries) => current && setSorted(Object.fromEntries(entries)))
      .catch((e: Error) => current && setError(e.message))
    return () => { current = false }
  }, [meta.fields])

  // 列順序：優先指標在前，其餘依分組
  const sections = useMemo(() => {
    const rest = Object.entries(meta.groups).map(([group, codes]) => ({
      group, fields: codes.filter((c) => !meta.priority.includes(c)).map((c) => fieldOf(meta, c)),
    }))
    return [{ group: '優先指標', fields: meta.priority.map((c) => fieldOf(meta, c)) }, ...rest]
  }, [meta])

  return (
    <div className="compare">
      <AreaPicker bundle={bundle} areas={areas} onChange={onAreasChange} />
      {areas.length === 0 ? (
        <div className="panel compare-empty">請先加入要比較的縣市或鄉鎮市區（最多 {MAX_AREAS} 個）。</div>
      ) : (
        <div className="compare-main">
          <section className="panel compare-table-panel">
            <header className="panel-head">
              <h2>指標對照<span className="hint">格內為中位數與其在全國的百分位；顏色同地圖分級</span></h2>
            </header>
            {error && <p className="warn">百分位計算失敗：{error}</p>}
            <div className="panel-scroll">
              <table className="table compare-table">
                <thead>
                  <tr>
                    <th>指標</th>
                    <th className="num">全國中位數</th>
                    {areas.map((a) => (
                      <th key={areaKey(a)} className="num">
                        <span className="swatch inline" style={{ background: theme.series[a.slot] }} />{areaName(bundle, a)}
                      </th>
                    ))}
                  </tr>
                </thead>
                {sections.map(({ group, fields }) => (
                  <tbody key={group}>
                    <tr className="group-row"><th colSpan={areas.length + 2}>{group}</th></tr>
                    {fields.map((f) => (
                      <CompareRow key={f.code} bundle={bundle} field={f} areas={areas} sorted={sorted?.[f.code] ?? null}
                        active={detail === f.code} onClick={() => setDetail(f.code)} />
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
            <p className="note">
              ⚠ 表示該區有效率低於 {formatPercent(LOW_COVERAGE)}，與其他區比較時可能有偏差。有效網格少於 {meta.min_valid} 格顯示「資料不足」。點選列可在右側看分布。
            </p>
          </section>
          <div className="compare-side">
            <RangePanel bundle={bundle} field={detail} areas={areas} />
            <ProfilePanel bundle={bundle} areas={areas} sorted={sorted} />
          </div>
        </div>
      )}
    </div>
  )
}

/* ---------- 區域選擇 ---------- */

function AreaPicker({ bundle, areas, onChange }: { bundle: Bundle; areas: Area[]; onChange: (a: Area[]) => void }) {
  const { meta } = bundle
  const theme = useTheme()
  const [county, setCounty] = useState('')
  const [code, setCode] = useState('')
  const full = areas.length >= MAX_AREAS
  const candidate = county ? { county, code: code || null } : null
  const duplicate = candidate != null && areas.some((a) => areaKey(a) === areaKey(candidate))

  const add = () => {
    if (!candidate || full || duplicate) return
    onChange(addArea(areas, candidate))
    setCode('')
  }

  return (
    <div className="area-picker panel">
      <div className="chips">
        {areas.map((a) => {
          const s = areaStats(bundle, a, meta.priority[0])
          return (
            <span key={areaKey(a)} className="chip">
              <span className="swatch" style={{ background: theme.series[a.slot] }} />
              <span className="chip-name">{areaName(bundle, a)}</span>
              <span className="chip-sub">{s ? `${formatInt(s.grid_count)} 格 · ${formatInt(Math.round(s.grid_count * 0.0625))} km²` : ''}</span>
              <button className="icon-btn small" aria-label={`移除 ${areaName(bundle, a)}`}
                onClick={() => onChange(areas.filter((x) => areaKey(x) !== areaKey(a)))}>×</button>
            </span>
          )
        })}
        {areas.length > 0 && <button className="ghost" onClick={() => onChange([])}>清除</button>}
      </div>
      <div className="picker-controls">
        <label>縣市
          <select value={county} onChange={(e) => { setCounty(e.target.value); setCode('') }}>
            <option value="">— 選擇 —</option>
            {meta.counties.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label>鄉鎮市區
          <select value={code} disabled={!county} onChange={(e) => setCode(e.target.value)}>
            <option value="">整個縣市</option>
            {meta.districts.filter((d) => d.county === county).map((d) => <option key={d.code} value={d.code}>{d.district}</option>)}
          </select>
        </label>
        <button className="primary" disabled={!candidate || full || duplicate} onClick={add}>加入比較</button>
        <span className="note">{full ? `最多比較 ${MAX_AREAS} 個區域` : duplicate ? '已在比較清單中' : `${areas.length}／${MAX_AREAS}`}</span>
      </div>
    </div>
  )
}

/* ---------- 對照表列 ---------- */

function CompareRow({ bundle, field, areas, sorted, active, onClick }: {
  bundle: Bundle; field: Field; areas: Area[]; sorted: Float32Array | null; active: boolean; onClick: () => void
}) {
  const { meta } = bundle
  const theme = useTheme()
  const breaks = meta.breaks[field.code]
  const national = meta.national[field.code]
  return (
    <tr className={`compare-row ${active ? 'active' : ''}`} onClick={onClick} aria-selected={active}>
      <th scope="row">
        <div className="ind-name">
          <span>{field.label}</span>
          <span className="ind-code">{field.code}{field.unreliable ? ' ⚠ 可信度低' : ''}</span>
        </div>
      </th>
      <td className="num muted">{formatValue(national.p50)}</td>
      {areas.map((a) => {
        const s = areaStats(bundle, a, field.code)
        if (!s || !s.rankable || s.p50 == null) {
          return <td key={areaKey(a)} className="num cell-na" title={s ? `有效 ${s.valid} / ${s.grid_count} 格` : '無資料'}>資料不足</td>
        }
        const cls = classOf(s.p50, breaks)
        const bg = theme.classColors[cls]
        const pct = sorted ? percentileOf(sorted, s.p50) : null
        const low = s.coverage < LOW_COVERAGE
        return (
          <td key={areaKey(a)} className="num cell" style={{ background: bg, color: inkOn(bg) }}
            title={`${areaName(bundle, a)}｜${field.label}\n中位數 ${formatValue(s.p50)}（P25–P75 ${formatValue(s.p25)}–${formatValue(s.p75)}）\n${CLASS_LABELS[cls]}\n有效 ${formatInt(s.valid)} / ${formatInt(s.grid_count)} 格（${formatPercent(s.coverage)}）`}>
            <span className="cell-value">{formatValue(s.p50)}</span>
            <span className="cell-pct">{pct == null ? '' : `P${pct.toFixed(0)}`}{low ? ` ⚠${formatPercent(s.coverage)}` : ''}</span>
          </td>
        )
      })}
    </tr>
  )
}

/* ---------- 分布範圍 ---------- */

function RangePanel({ bundle, field, areas }: { bundle: Bundle; field: string; areas: Area[] }) {
  const { meta } = bundle
  const theme = useTheme()
  const info = fieldOf(meta, field)
  const option = useMemo(() => {
    const rows = [
      { name: '全國', s: meta.national[field] as Stats | undefined, color: null as string | null },
      ...areas.map((a) => ({ name: areaName(bundle, a), s: areaStats(bundle, a, field), color: theme.series[a.slot] })),
    ].reverse()
    const ok = (s?: Stats) => s && s.rankable && s.p50 != null
    const alpha = (hex: string, a: number) => `rgba(${hexToRgb(hex).join(',')},${a})`
    return {
      grid: { left: 8, right: 72, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: 'value', scale: true, splitLine: { lineStyle: { color: theme.ink.grid } },
        axisLabel: { color: theme.ink.secondary, formatter: (v: number) => formatValue(v) } },
      yAxis: { type: 'category', data: rows.map((r) => r.name), axisTick: { show: false },
        axisLine: { lineStyle: { color: theme.ink.axis } }, axisLabel: { color: theme.ink.primary, fontSize: 12 } },
      tooltip: { trigger: 'item', formatter: (p: { dataIndex: number }) => {
        const r = rows[p.dataIndex]; const s = r.s!
        return `<b>${r.name}</b><br/>P90 ${formatValue(s.p90)}<br/>P75 ${formatValue(s.p75)}<br/>中位數 ${formatValue(s.p50)}`
          + `<br/>P25 ${formatValue(s.p25)}<br/>P10 ${formatValue(s.p10)}<br/>有效 ${formatInt(s.valid)} / ${formatInt(s.grid_count)} 格（${formatPercent(s.coverage)}）`
      } },
      series: [{
        type: 'boxplot', boxWidth: [10, 22],
        data: rows.map((r) => ok(r.s) ? {
          value: [r.s!.p10, r.s!.p25, r.s!.p50, r.s!.p75, r.s!.p90],
          itemStyle: r.color
            ? { color: alpha(r.color, 0.3), borderColor: r.color, borderWidth: 2 }
            : { color: theme.box.otherFill, borderColor: theme.box.otherStroke, borderWidth: 1.5, borderType: 'dashed' },
        } : { value: [] }),
        label: { show: true, position: 'right', distance: 8, color: theme.ink.secondary, fontSize: 11,
          formatter: (p: { dataIndex: number }) => {
            const s = rows[p.dataIndex].s
            return ok(s) ? `中位 ${formatValue(s!.p50)}` : '資料不足'
          } },
      }],
    }
  }, [bundle, field, areas, theme, meta])

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>{info.label} 分布<span className="hint">{info.code} · 箱：P25–P75 · 鬚：P10–P90 · 虛線為全國</span></h2>
      </header>
      <div className="panel-fill" style={{ minHeight: 70 + areas.length * 46 }}>
        <Chart label={`${info.label} 各區分布比較`} option={option} />
      </div>
    </section>
  )
}

/* ---------- 區域概況 ---------- */

function ProfilePanel({ bundle, areas, sorted }: { bundle: Bundle; areas: Area[]; sorted: Record<string, Float32Array> | null }) {
  const { meta } = bundle
  const theme = useTheme()
  return (
    <section className="panel profile-panel">
      <header className="panel-head"><h2>區域概況<span className="hint">中位數落在全國前／後 20% 的指標</span></h2></header>
      <div className="profiles">
        {areas.map((a) => {
          const high: string[] = [], low: string[] = [], sparse: string[] = []
          for (const f of meta.fields) {
            if (f.unreliable) continue
            const s = areaStats(bundle, a, f.code)
            if (!s || !s.rankable || s.p50 == null) { sparse.push(`${f.label} 資料不足`); continue }
            const cls = classOf(s.p50, meta.breaks[f.code])
            const pct = sorted ? percentileOf(sorted[f.code], s.p50) : null
            const tag = `${f.label}${pct == null ? '' : ` P${pct.toFixed(0)}`}`
            if (cls === 4) high.push(tag)
            if (cls === 0) low.push(tag)
            if (s.coverage < LOW_COVERAGE) sparse.push(`${f.label} ${formatPercent(s.coverage)}`)
          }
          return (
            <article key={areaKey(a)} className="profile" style={{ borderTopColor: theme.series[a.slot] }}>
              <h3><span className="swatch inline" style={{ background: theme.series[a.slot] }} />{areaName(bundle, a)}</h3>
              <dl>
                <dt>相對偏高</dt><dd>{high.length ? high.join('、') : '無'}</dd>
                <dt>相對偏低</dt><dd>{low.length ? low.join('、') : '無'}</dd>
              </dl>
              {sparse.length > 0 && <p className="profile-sparse">⚠ 有效率低（{sparse.length} 項）：{sparse.join('、')}</p>}
            </article>
          )
        })}
      </div>
      <p className="note">「偏高／偏低」是相對於全國分布的位置，不代表肥力過量或不足；官方分級門檻待確認。已排除可信度低的欄位。</p>
    </section>
  )
}
