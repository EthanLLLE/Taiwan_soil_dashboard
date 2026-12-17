export interface Stats {
  grid_count: number
  valid: number
  coverage: number
  zero: number
  missing: number
  negative: number
  mean: number | null
  min: number | null
  max: number | null
  p02: number | null
  p10: number | null
  p25: number | null
  p50: number | null
  p75: number | null
  p90: number | null
  p98: number | null
  rankable: boolean
  class_share: number[] | null
}

export interface Field {
  code: string
  label: string
  method: string
  unit: string
  group: string
  priority: boolean
  unreliable: string | null
}

export interface District {
  county: string
  district: string
  code: string
}

export interface Meta {
  grid_count: number
  grid_origin_twd97: [string, string]
  cell_size_m: number
  area_km2: number
  county_count: number
  district_count: number
  unmatched_grids: number
  fields: Field[]
  priority: string[]
  alternates: Record<string, string[]>
  groups: Record<string, string[]>
  counties: string[]
  districts: District[]
  class_edges: number[]
  breaks: Record<string, number[]>
  national: Record<string, Stats>
  min_valid: number
  validity: string
  source: string
  boundary_layer: string
  limitation: string
}

export type AreaStats = Record<string, Record<string, Stats>>

export interface GeoFeature {
  type: 'Feature'
  properties: { county: string; district?: string; code?: string; has_data?: boolean }
  geometry: { type: string; coordinates: unknown }
}

export interface FeatureCollection {
  type: 'FeatureCollection'
  features: GeoFeature[]
}

export interface Grid {
  count: number
  /** 中心經緯度交錯排列 [lon0, lat0, lon1, lat1, ...] */
  positions: Float32Array
  /** 每格的行政區索引（對應 meta.districts），0xFFFF 表示未命中 */
  district: Uint16Array
  /** 每格西南角相對 grid_origin_twd97 的格位 [col0, row0, col1, row1, ...] */
  cells: Uint16Array
}

export interface Bundle {
  meta: Meta
  county: AreaStats
  district: AreaStats
  counties: FeatureCollection
  districts: FeatureCollection
  grid: Grid
}

export const NO_DISTRICT = 0xffff
const BASE = `${import.meta.env.BASE_URL}data/`

declare global {
  interface Window { __SOIL_DATA__?: Record<string, unknown> }
}

/**
 * 可攜版（建置模式 portable）以 <script> 載入 data/*.js，雙擊 index.html（file://）也能用；
 * 一般版以 fetch 讀取原始檔。
 */
const PORTABLE = import.meta.env.MODE === 'portable'

function loadScriptData(name: string): Promise<unknown> {
  const store = (window.__SOIL_DATA__ ??= {})
  if (name in store) return Promise.resolve(store[name])
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = `${BASE}${name}.js`
    script.onload = () => (name in store ? resolve(store[name]) : reject(new Error(`${name} 內容不完整`)))
    script.onerror = () => reject(new Error(`${name} 載入失敗，請確認 data 資料夾與 index.html 放在一起`))
    document.head.appendChild(script)
  })
}

function base64ToBuffer(text: string): ArrayBuffer {
  const raw = atob(text)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes.buffer
}

async function json<T>(name: string): Promise<T> {
  if (PORTABLE) return (await loadScriptData(name)) as T
  const response = await fetch(BASE + name)
  if (!response.ok) throw new Error(`${name} 載入失敗（${response.status}）`)
  return response.json() as Promise<T>
}

async function binary(name: string): Promise<ArrayBuffer> {
  if (PORTABLE) return base64ToBuffer((await loadScriptData(name)) as string)
  const response = await fetch(BASE + name)
  if (!response.ok) throw new Error(`${name} 載入失敗（${response.status}）`)
  return response.arrayBuffer()
}

export async function loadBundle(): Promise<Bundle> {
  const [meta, county, district, counties, districts, gridBuffer, cellBuffer] = await Promise.all([
    json<Meta>('meta.json'),
    json<AreaStats>('county_stats.json'),
    json<AreaStats>('district_stats.json'),
    json<FeatureCollection>('counties.geojson'),
    json<FeatureCollection>('districts.geojson'),
    binary('grid.bin'),
    binary('grid_xy.bin'),
  ])
  const count = meta.grid_count
  if (gridBuffer.byteLength !== count * 10) throw new Error('grid.bin 大小與網格數不符')
  const grid: Grid = {
    count,
    positions: new Float32Array(gridBuffer, 0, count * 2),
    district: new Uint16Array(gridBuffer, count * 8, count),
    cells: new Uint16Array(cellBuffer),
  }
  if (grid.cells.length !== count * 2) throw new Error('grid_xy.bin 大小與網格數不符')
  return { meta, county, district, counties, districts, grid }
}

const fieldCache = new Map<string, Promise<Float32Array>>()

/** 各指標網格數值，無效值為 NaN。 */
export function loadField(code: string): Promise<Float32Array> {
  let pending = fieldCache.get(code)
  if (!pending) {
    pending = binary(`fields/${code}.bin`).then((buffer) => new Float32Array(buffer))
    pending.catch(() => fieldCache.delete(code))
    fieldCache.set(code, pending)
  }
  return pending
}

/** 有效值：非零正數。欄位檔存原始值（缺值 NaN、零值 0、負值保留）。 */
export function isValid(value: number): boolean {
  return value > 0
}

export function invalidReason(value: number): string {
  if (Number.isNaN(value)) return '缺值'
  if (value === 0) return '原始值為零（含義未確認）'
  return '負值（不合理）'
}

const sortedCache = new Map<string, Promise<Float32Array>>()

/** 全國有效值（> 0）排序後的陣列，用來計算精確百分位。 */
export function loadSortedValid(code: string): Promise<Float32Array> {
  let pending = sortedCache.get(code)
  if (!pending) {
    pending = loadField(code).then((values) => values.filter(isValid).sort())
    pending.catch(() => sortedCache.delete(code))
    sortedCache.set(code, pending)
  }
  return pending
}

/** value 在排序陣列中的百分位（0–100），相同值取中點。 */
export function percentileOf(sorted: Float32Array, value: number): number | null {
  const n = sorted.length
  if (!n) return null
  const bound = (strict: boolean) => {
    let lo = 0, hi = n
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (strict ? sorted[mid] < value : sorted[mid] <= value) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  return ((bound(true) + bound(false)) / 2 / n) * 100
}
