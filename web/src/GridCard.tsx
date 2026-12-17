import { useEffect, useMemo, useState } from 'react'
import type { Bundle, Field } from './data'
import { NO_DISTRICT, invalidReason, isValid, loadField } from './data'
import type { GridIndex } from './lookup'
import { cellBounds, gridId } from './lookup'
import { CLASS_LABELS, classOf, formatValue } from './scale'
import { useTheme } from './theme'

interface Props {
  bundle: Bundle
  index: GridIndex
  /** 命中的網格；多於一格表示點位落在格線上 */
  cells: number[]
  activeField: string
  onClose: () => void
}

interface Row {
  field: Field
  value: number
  cls: number | null
  national: number | null
  county: number | null
}

/** 小於該值的有效網格比例（0–100） */
function percentile(values: Float32Array, value: number, include: (i: number) => boolean): number | null {
  let below = 0, equal = 0, total = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (!isValid(v) || !include(i)) continue
    total++
    if (v < value) below++
    else if (v === value) equal++
  }
  return total ? ((below + equal / 2) / total) * 100 : null
}

export default function GridCard({ bundle, index, cells, activeField, onClose }: Props) {
  const { meta, grid } = bundle
  const theme = useTheme()
  const [choice, setChoice] = useState(0)
  const [fields, setFields] = useState<Record<string, Float32Array> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const cell = cells[Math.min(choice, cells.length - 1)]

  useEffect(() => { setChoice(0) }, [cells])

  useEffect(() => {
    let current = true
    Promise.all(meta.fields.map((f) => loadField(f.code).then((data) => [f.code, data] as const)))
      .then((entries) => current && setFields(Object.fromEntries(entries)))
      .catch((e: Error) => current && setError(e.message))
    return () => { current = false }
  }, [meta.fields])

  const d = grid.district[cell]
  const place = d === NO_DISTRICT ? null : meta.districts[d]
  const id = gridId(index, bundle, cell)
  const bounds = cellBounds(index, bundle, cell)
  const lon = grid.positions[cell * 2], lat = grid.positions[cell * 2 + 1]

  const rows = useMemo<Row[] | null>(() => {
    if (!fields) return null
    const inCounty = (i: number) => {
      const di = grid.district[i]
      return place != null && di !== NO_DISTRICT && meta.districts[di].county === place.county
    }
    return meta.fields.map((field) => {
      const value = fields[field.code][cell]
      if (!isValid(value)) return { field, value, cls: null, national: null, county: null }
      return {
        field, value,
        cls: classOf(value, meta.breaks[field.code]),
        national: percentile(fields[field.code], value, () => true),
        county: place ? percentile(fields[field.code], value, inCounty) : null,
      }
    })
  }, [fields, cell, meta, grid.district, place])

  const copy = () => {
    navigator.clipboard?.writeText(id).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })
  }

  const priority = rows?.filter((r) => meta.priority.includes(r.field.code) || r.field.code === activeField) ?? []
  const groups = Object.entries(meta.groups).map(([group, codes]) => ({
    group, rows: rows?.filter((r) => codes.includes(r.field.code)) ?? [],
  }))
  const validCount = rows?.filter((r) => isValid(r.value)).length ?? 0

  return (
    <aside className="grid-card" aria-label="網格資料卡">
      <header className="grid-card-head">
        <div>
          <div className="grid-card-place">{place ? `${place.county}${place.district}` : '行政區未確認'}</div>
          <div className="grid-card-sub">250 m 表土網格{rows && ` · ${validCount}／${meta.fields.length} 項有效`}</div>
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="關閉網格資料卡">×</button>
      </header>

      {cells.length > 1 && (
        <div className="boundary-note">
          點位落在格線上，共涵蓋 {cells.length} 格：
          <div className="segmented">
            {cells.map((c, i) => (
              <button key={c} className={i === choice ? 'on' : ''} onClick={() => setChoice(i)}>第 {i + 1} 格</button>
            ))}
          </div>
        </div>
      )}

      <dl className="grid-meta">
        <dt>網格 ID</dt>
        <dd><code>{id}</code><button className="ghost tiny" onClick={copy}>{copied ? '已複製' : '複製'}</button></dd>
        <dt>中心經緯度</dt><dd>{lat.toFixed(6)}, {lon.toFixed(6)}</dd>
        <dt>TWD97 中心</dt><dd>{(bounds.west + 125).toFixed(1)}, {(bounds.south + 125).toFixed(1)}</dd>
      </dl>

      {error && <p className="warn">指標載入失敗：{error}</p>}
      {!rows && !error && <p className="note">載入 21 項指標…</p>}

      {rows && (
        <div className="grid-card-body">
          <section>
            <h3>優先指標</h3>
            {priority.map((r) => <IndicatorRow key={r.field.code} row={r} colors={theme.classColors} big />)}
          </section>
          {groups.map(({ group, rows: list }) => (
            <section key={group}>
              <h3>{group}</h3>
              {list.map((r) => <IndicatorRow key={r.field.code} row={r} colors={theme.classColors} />)}
            </section>
          ))}
          <p className="note">
            百分位：該值在全國（或同縣市）有效網格中的位置，P50 為中位。分級為全國相對分位，各欄單位待確認。
            零值、缺值、負值不視為測值。{meta.limitation}不可據以開立施肥處方。
          </p>
        </div>
      )}
    </aside>
  )
}

function IndicatorRow({ row, colors, big }: { row: Row; colors: string[]; big?: boolean }) {
  const { field, value, cls, national, county } = row
  const valid = isValid(value)
  return (
    <div className={`ind-row ${big ? 'big' : ''} ${valid ? '' : 'invalid'}`}>
      <div className="ind-name">
        <span>{field.label}</span>
        <span className="ind-code">{field.code}{field.unreliable ? ' ⚠' : ''}</span>
      </div>
      <div className="ind-value">{valid ? formatValue(value, 4) : '—'}</div>
      {valid && cls != null ? (
        <div className="ind-pos" title={`${CLASS_LABELS[cls]}；全國 P${national?.toFixed(0)}${county != null ? `，縣內 P${county.toFixed(0)}` : ''}`}>
          <div className="ind-track">
            {colors.map((c) => <span key={c} style={{ background: c }} />)}
            <i style={{ left: `${national}%` }} />
          </div>
          <div className="ind-pct">全國 P{national?.toFixed(0)}{county != null && ` · 縣內 P${county.toFixed(0)}`}</div>
        </div>
      ) : (
        <div className="ind-reason">{valid ? '' : invalidReason(value)}</div>
      )}
    </div>
  )
}
