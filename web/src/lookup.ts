import proj4 from 'proj4'
import type { Bundle } from './data'

/** TWD97 / TM2 zone 121（EPSG:3826） */
const TWD97 = '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs'
const toTwd97 = proj4('EPSG:4326', TWD97)
const CELL = 250

export interface GridIndex {
  origin: [number, number]
  byCell: Map<number, number>
}

const key = (col: number, row: number) => col * 65536 + row

export function buildIndex(bundle: Bundle): GridIndex {
  const { cells, count } = bundle.grid
  const byCell = new Map<number, number>()
  for (let i = 0; i < count; i++) byCell.set(key(cells[2 * i], cells[2 * i + 1]), i)
  const [x0, y0] = bundle.meta.grid_origin_twd97.map(Number) as [number, number]
  return { origin: [x0, y0], byCell }
}

export function cellBounds(index: GridIndex, bundle: Bundle, i: number) {
  const west = index.origin[0] + CELL * bundle.grid.cells[2 * i]
  const south = index.origin[1] + CELL * bundle.grid.cells[2 * i + 1]
  return { west, south, east: west + CELL, north: south + CELL }
}

/** 與原專案相同格式：soil_3826_{西界}_{南界} */
export function gridId(index: GridIndex, bundle: Bundle, i: number): string {
  const { west, south } = cellBounds(index, bundle, i)
  return `soil_3826_${west.toFixed(4)}_${south.toFixed(4)}`
}

/** 網格四角的 WGS84 多邊形，用於地圖上框出選取格。 */
export function cellPolygon(index: GridIndex, bundle: Bundle, i: number): [number, number][] {
  const { west, south, east, north } = cellBounds(index, bundle, i)
  return ([[west, south], [east, south], [east, north], [west, north], [west, south]] as [number, number][])
    .map((p) => toTwd97.inverse(p) as [number, number])
}

export interface LookupResult {
  status: 'ok' | 'on_boundary' | 'no_coverage' | 'invalid'
  indices: number[]
  twd97?: [number, number]
}

/** 查詢涵蓋 WGS84 點位的網格；點位落在格線上時回傳所有共用該邊的網格（同原專案 API）。 */
export function lookup(index: GridIndex, lat: number, lon: number): LookupResult {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return { status: 'invalid', indices: [] }
  }
  if (lat < 20 || lat > 27 || lon < 118 || lon > 123) return { status: 'no_coverage', indices: [] }
  const [x, y] = toTwd97.forward([lon, lat])
  const fx = (x - index.origin[0]) / CELL
  const fy = (y - index.origin[1]) / CELL
  const span = (f: number) => {
    const base = Math.floor(f)
    return Math.abs(f - Math.round(f)) < 1e-6 / CELL ? [Math.round(f) - 1, Math.round(f)] : [base]
  }
  const indices: number[] = []
  for (const col of span(fx)) for (const row of span(fy)) {
    if (col < 0 || row < 0) continue
    const found = index.byCell.get(key(col, row))
    if (found !== undefined) indices.push(found)
  }
  return { status: indices.length === 0 ? 'no_coverage' : indices.length > 1 ? 'on_boundary' : 'ok', indices, twd97: [x, y] }
}

/** 解析「緯度, 經度」字串，也接受「經度, 緯度」（以臺灣範圍判斷）。 */
export function parseCoordinates(text: string): { lat: number; lon: number } | null {
  const parts = text.trim().split(/[\s,，]+/).filter(Boolean).map(Number)
  if (parts.length !== 2 || parts.some((v) => !Number.isFinite(v))) return null
  const [a, b] = parts
  if (Math.abs(a) <= 90 && b > 90) return { lat: a, lon: b }
  if (Math.abs(b) <= 90 && a > 90) return { lat: b, lon: a }
  return { lat: a, lon: b }
}
