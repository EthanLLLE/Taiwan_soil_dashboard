import { useEffect, useMemo, useState } from 'react'
import { loadBundle, loadField } from './data'
import type { Bundle } from './data'
import SoilMap from './SoilMap'
import GridCard from './GridCard'
import Compare, { addArea } from './Compare'
import Quality from './Quality'
import type { Area } from './Compare'
import { buildIndex, cellPolygon, lookup, parseCoordinates } from './lookup'
import type { MapMode } from './SoilMap'
import { CountyBoxPanel, DistributionPanel, KpiRow, Legend, RankingPanel, selectionName } from './Panels'
import { fieldOf, formatInt, formatPercent } from './scale'
import { THEMES, ThemeContext } from './theme'
import type { ThemeName } from './theme'
import './App.css'

// 部分瀏覽器政策或沙箱會禁止 localStorage，失敗時略過（使用預設值）
function readSetting(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function writeSetting(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* 無法保存設定時忽略 */ }
}

type Page = 'overview' | 'compare' | 'quality'
const PAGES: [Page, string][] = [['overview', '全國總覽'], ['compare', '區域比較'], ['quality', '資料品質']]
const pageFromHash = (): Page => PAGES.find(([p]) => location.hash === `#${p}`)?.[0] ?? 'overview'

const PRIORITY_NAMES: Record<string, string> = { pH_H2O: 'pH', OM_OMU: '有機質', M3_P: '磷', NH4_K: '鉀' }
const METHOD_NAMES: Record<string, string> = {
  pH_H2O: '水法', pH_CACL2: '氯化鈣法', NH4_K: '醋酸銨', M3_K: '孟立克三號', M3_P: '孟立克三號', OM_OMU: 'OM_OMU',
}

export default function App() {
  const [bundle, setBundle] = useState<Bundle | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [field, setField] = useState('pH_H2O')
  const [county, setCounty] = useState<string | null>(null)
  const [districtCode, setDistrictCode] = useState<string | null>(null)
  const [mode, setMode] = useState<MapMode>('auto')
  const [values, setValues] = useState<{ field: string; data: Float32Array } | null>(null)
  const [ph, setPh] = useState<Float32Array | null>(null)
  const [picked, setPicked] = useState<number[] | null>(null)
  const [focus, setFocus] = useState<{ key: number; longitude: number; latitude: number; zoom: number } | null>(null)
  const [query, setQuery] = useState('')
  const [queryMsg, setQueryMsg] = useState<string | null>(null)
  const [page, setPage] = useState<Page>(pageFromHash)
  const [areas, setAreas] = useState<Area[] | null>(null)
  const [themeName, setThemeName] = useState<ThemeName>(() => (readSetting('soil-theme') === 'dark' ? 'dark' : 'light'))

  useEffect(() => {
    document.documentElement.dataset.theme = themeName
    writeSetting('soil-theme', themeName)
  }, [themeName])

  useEffect(() => {
    const onHash = () => setPage(pageFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const go = (next: Page) => { location.hash = next === 'overview' ? '' : `#${next}`; setPage(next) }

  useEffect(() => {
    loadBundle().then(setBundle).catch((e: Error) => setError(e.message))
    loadField('pH_H2O').then(setPh).catch((e: Error) => setError(e.message))
  }, [])

  useEffect(() => {
    let current = true
    loadField(field).then((data) => current && setValues({ field, data })).catch((e: Error) => setError(e.message))
    return () => { current = false }
  }, [field])

  const selection = useMemo(() => ({ county, districtCode }), [county, districtCode])
  const gridIndex = useMemo(() => (bundle ? buildIndex(bundle) : null), [bundle])
  const highlight = useMemo(() => (bundle && gridIndex && picked ? picked.map((i) => cellPolygon(gridIndex, bundle, i)) : []),
    [bundle, gridIndex, picked])

  const search = (event: React.FormEvent) => {
    event.preventDefault()
    if (!gridIndex) return
    const point = parseCoordinates(query)
    if (!point) { setQueryMsg('請輸入「緯度, 經度」，例如 23.1919, 120.1717'); return }
    const result = lookup(gridIndex, point.lat, point.lon)
    if (result.status === 'invalid') { setQueryMsg('經緯度超出有效範圍'); return }
    setFocus({ key: Date.now(), longitude: point.lon, latitude: point.lat, zoom: 13 })
    if (result.indices.length === 0) { setPicked(null); setQueryMsg('此點位沒有表土網格資料'); return }
    setQueryMsg(null)
    setPicked(result.indices)
  }
  const select = (c: string | null, d: string | null) => { setCounty(c); setDistrictCode(d) }

  // 第一次進入比較頁時，預設帶入有網格最多的 3 個縣市
  const compareAreas = useMemo<Area[]>(() => {
    if (areas) return areas
    if (!bundle) return []
    return [...bundle.meta.counties]
      .sort((a, b) => (bundle.county[b]?.pH_H2O.grid_count ?? 0) - (bundle.county[a]?.pH_H2O.grid_count ?? 0))
      .slice(0, 3).map((c, slot) => ({ county: c, code: null, slot }))
  }, [areas, bundle])

  const addToCompare = () => {
    if (!county) return
    setAreas(addArea(compareAreas, { county, code: districtCode }))
    go('compare')
  }

  if (error) return <div className="splash">資料載入失敗：{error}</div>
  if (!bundle) return <div className="splash">載入全國表土資料…</div>

  const { meta } = bundle
  const info = fieldOf(meta, field)
  const fieldValues = values?.field === field ? values.data : null
  const national = meta.national[field]
  const groupOf = (code: string) => meta.priority.find((p) => p === code || meta.alternates[p]?.includes(code))
  const activeGroup = groupOf(field)

  return (
    <ThemeContext.Provider value={THEMES[themeName]}>
    <div className={`app ${page === 'overview' ? '' : 'app-compare'}`}>
      <header className="top">
        <div className="title">
          <div className="brand">
            <h1>全國農田表土戰情儀表板</h1>
            <span className="credit">製作：農業推廣科 李宗樺　｜　相關問題請洽 <a href="tel:+88634768216,410">03-4768216 分機 410</a></span>
          </div>
          <nav className="tabs" aria-label="頁面">
            {PAGES.map(([p, label]) => (
              <button key={p} className={page === p ? 'on' : ''} aria-current={page === p ? 'page' : undefined} onClick={() => go(p)}>{label}</button>
            ))}
          </nav>
          {page === 'overview' && <span className="subtitle">{selectionName(bundle, selection)}</span>}
        </div>
        <div className="filters">
          {page === 'overview' && <>
          <form className="coord-search" onSubmit={search} role="search">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="座標查詢：緯度, 經度" aria-label="座標查詢（緯度, 經度）" />
            <button className="ghost" type="submit">查詢</button>
            {queryMsg && <span className="coord-msg" role="status">{queryMsg}</span>}
          </form>
          <label>縣市
            <select value={county ?? ''} onChange={(e) => select(e.target.value || null, null)}>
              <option value="">全國</option>
              {meta.counties.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>鄉鎮市區
            <select value={districtCode ?? ''} disabled={!county} onChange={(e) => setDistrictCode(e.target.value || null)}>
              <option value="">全部</option>
              {meta.districts.filter((d) => d.county === county).map((d) => <option key={d.code} value={d.code}>{d.district}</option>)}
            </select>
          </label>
          <button className="ghost" disabled={!county} onClick={() => select(null, null)}>回到全國</button>
          <button className="ghost" disabled={!county} onClick={addToCompare} title="把目前選取的縣市或鄉鎮加入區域比較">加入比較</button>
          </>}
          <button className="ghost theme-toggle" aria-label="切換深淺色" onClick={() => setThemeName(themeName === 'light' ? 'dark' : 'light')}>
            {themeName === 'light' ? '深色' : '淺色'}
          </button>
        </div>
      </header>

      {page === 'compare' ? (
        <Compare bundle={bundle} areas={compareAreas} onAreasChange={setAreas} />
      ) : page === 'quality' ? (
        <Quality bundle={bundle} />
      ) : <>
      <KpiRow bundle={bundle} field={field} selection={selection} ph={ph} />

      <main className="main">
        <aside className="side">
          <section className="panel">
            <h2>指標</h2>
            <div className="indicator-grid">
              {meta.priority.map((code) => {
                const active = activeGroup === code
                return (
                  <button key={code} className={`indicator ${active ? 'active' : ''}`}
                    onClick={() => setField(active ? field : code)}>
                    {PRIORITY_NAMES[code]}
                  </button>
                )
              })}
            </div>
            {activeGroup && meta.alternates[activeGroup].length > 0 && (
              <div className="segmented" role="radiogroup" aria-label="檢測方法">
                {[activeGroup, ...meta.alternates[activeGroup]].map((code) => (
                  <button key={code} role="radio" aria-checked={field === code}
                    className={field === code ? 'on' : ''} onClick={() => setField(code)}>
                    {METHOD_NAMES[code] ?? code}
                  </button>
                ))}
              </div>
            )}
            <label className="more">更多指標
              <select value={activeGroup ? '' : field} onChange={(e) => e.target.value && setField(e.target.value)}>
                <option value="">— 選擇 —</option>
                {Object.entries(meta.groups).map(([group, codes]) => (
                  <optgroup key={group} label={group}>
                    {codes.map((code) => {
                      const f = fieldOf(meta, code)
                      return <option key={code} value={code}>{f.label}（{code}）{f.unreliable ? ' ⚠' : ''}</option>
                    })}
                  </optgroup>
                ))}
              </select>
            </label>
            <dl className="field-info">
              <dt>欄位</dt><dd>{info.code}</dd>
              <dt>方法</dt><dd>{info.method}</dd>
              <dt>單位</dt><dd>{info.unit}</dd>
              <dt>全國有效</dt><dd>{formatInt(national.valid)} 格（{formatPercent(national.coverage)}）</dd>
            </dl>
            {info.unreliable && <p className="warn">⚠ {info.unreliable}</p>}
            {national.coverage < 0.6 && (
              <p className="warn">⚠ 此指標僅 {formatPercent(national.coverage)} 網格有有效值，各縣市覆蓋差異大，比較時請看有效率。</p>
            )}
          </section>
          <section className="panel">
            <h2>地圖分級<span className="hint">全國分位數</span></h2>
            <Legend bundle={bundle} field={field} />
            <div className="segmented" role="radiogroup" aria-label="地圖顯示">
              {([['auto', '自動'], ['district', '鄉鎮'], ['grid', '網格']] as [MapMode, string][]).map(([m, label]) => (
                <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{label}</button>
              ))}
            </div>
            <p className="note">自動模式：縮放 9.5 以上顯示 250 m 網格。點選鄉鎮可篩選，點選網格開啟資料卡。</p>
          </section>
        </aside>

        <div className="map">
          <SoilMap bundle={bundle} field={field} values={fieldValues} county={county}
            districtCode={districtCode} mode={mode} onSelect={select}
            highlight={highlight} onPickGrid={(i) => { setPicked([i]); setQueryMsg(null) }} focus={focus} />
          {picked && gridIndex && (
            <GridCard bundle={bundle} index={gridIndex} cells={picked} activeField={field} onClose={() => setPicked(null)} />
          )}
        </div>

        <div className="charts">
          <RankingPanel bundle={bundle} field={field} selection={selection} onSelect={select} />
          <DistributionPanel bundle={bundle} field={field} values={fieldValues} selection={selection} />
          <CountyBoxPanel bundle={bundle} field={field} selection={selection} onSelect={select} />
        </div>
      </main>
      </>}

      <footer className="foot">
        資料來源：<a href={meta.source} target="_blank" rel="noreferrer">農業部 全台農田平地表土層土壤網格肥力資訊</a>（政府資料開放授權第 1 版）；
        行政區：內政部國土測繪中心 {meta.boundary_layer}，依網格中心歸屬。{meta.validity}。各欄單位與分級門檻待發布單位確認，
        分級為全國相對分位。{meta.limitation}
      </footer>
    </div>
    </ThemeContext.Provider>
  )
}
