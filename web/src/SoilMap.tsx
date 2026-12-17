import { useEffect, useMemo, useRef, useState } from 'react'
import DeckGL from '@deck.gl/react'
import { MapView, WebMercatorViewport, FlyToInterpolator } from '@deck.gl/core'
import type { MapViewState, PickingInfo } from '@deck.gl/core'
import { GeoJsonLayer, GridCellLayer, PolygonLayer } from '@deck.gl/layers'
import type { Bundle, GeoFeature } from './data'
import { NO_DISTRICT, invalidReason, isValid } from './data'
import { hexToRgb, useTheme } from './theme'
import { CLASS_LABELS, areaClass, classOf, fieldOf, formatPercent, formatValue } from './scale'

export type MapMode = 'auto' | 'district' | 'grid'
const GRID_ZOOM = 9.5
const INITIAL_VIEW: MapViewState = { longitude: 120.85, latitude: 23.65, zoom: 7, pitch: 0, bearing: 0 }

interface Props {
  bundle: Bundle
  field: string
  values: Float32Array | null
  county: string | null
  districtCode: string | null
  mode: MapMode
  onSelect: (county: string | null, districtCode: string | null) => void
  /** 網格卡選取的網格外框（WGS84） */
  highlight: [number, number][][]
  onPickGrid: (index: number) => void
  /** 變更 key 時飛到該點 */
  focus: { key: number; longitude: number; latitude: number; zoom: number } | null
}

function bounds(features: GeoFeature[]): [[number, number], [number, number]] | null {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity
  const visit = (node: unknown): void => {
    if (Array.isArray(node) && typeof node[0] === 'number') {
      const [x, y] = node as number[]
      west = Math.min(west, x); east = Math.max(east, x)
      south = Math.min(south, y); north = Math.max(north, y)
    } else if (Array.isArray(node)) node.forEach(visit)
  }
  features.forEach((f) => visit(f.geometry.coordinates))
  return Number.isFinite(west) ? [[west, south], [east, north]] : null
}

export default function SoilMap({ bundle, field, values, county, districtCode, mode, onSelect, highlight, onPickGrid, focus }: Props) {
  const { meta, grid } = bundle
  const theme = useTheme()
  const CLASS_RGB = useMemo(() => theme.classColors.map(hexToRgb), [theme])
  const NO_DATA_RGB = useMemo(() => hexToRgb(theme.noData), [theme])
  const [viewState, setViewState] = useState<MapViewState>(INITIAL_VIEW)
  // 只供選取時計算視角用，不觸發重繪，避免視窗縮放時把地圖跳回全國
  const size = useRef({ width: 800, height: 600 })
  const breaks = meta.breaks[field]
  const info = fieldOf(meta, field)
  const showGrid = mode === 'grid' || (mode === 'auto' && viewState.zoom >= GRID_ZOOM)

  // 選取縣市或鄉鎮時移動視角
  useEffect(() => {
    if (!county) {
      setViewState((v) => ({ ...v, ...INITIAL_VIEW, transitionDuration: 800, transitionInterpolator: new FlyToInterpolator() }))
      return
    }
    const features = districtCode
      ? bundle.districts.features.filter((f) => f.properties.code === districtCode)
      : bundle.counties.features.filter((f) => f.properties.county === county)
    const box = bounds(features)
    if (!box) return
    const viewport = new WebMercatorViewport({ ...size.current })
    const { longitude, latitude, zoom } = viewport.fitBounds(box, { padding: 40 })
    setViewState((v) => ({ ...v, longitude, latitude, zoom: Math.min(zoom, 12),
      transitionDuration: 800, transitionInterpolator: new FlyToInterpolator() }))
  }, [county, districtCode, bundle])

  useEffect(() => {
    if (!focus) return
    setViewState((v) => ({ ...v, longitude: focus.longitude, latitude: focus.latitude, zoom: focus.zoom,
      transitionDuration: 900, transitionInterpolator: new FlyToInterpolator() }))
  }, [focus])

  // 網格顏色預先算成 RGBA 陣列，避免 13.5 萬次 accessor 呼叫
  const gridColors = useMemo(() => {
    if (!values) return null
    const colors = new Uint8Array(grid.count * 4)
    for (let i = 0; i < grid.count; i++) {
      const value = values[i]
      const d = grid.district[i]
      const inside = !county || (d !== NO_DISTRICT && meta.districts[d].county === county
        && (!districtCode || meta.districts[d].code === districtCode))
      if (!inside) { colors.set(theme.map.outside, i * 4); continue }
      colors.set(!isValid(value) ? NO_DATA_RGB : CLASS_RGB[classOf(value, breaks)], i * 4)
      colors[i * 4 + 3] = 255
    }
    return colors
  }, [values, grid, breaks, county, districtCode, meta.districts, CLASS_RGB, NO_DATA_RGB, theme])

  const layers = [
    new GeoJsonLayer<GeoFeature['properties']>({
      id: 'district-fill',
      data: bundle.districts as never,
      visible: !showGrid,
      filled: true,
      stroked: true,
      pickable: true,
      getFillColor: (f) => {
        const p = f.properties
        if (!p.has_data) return [0, 0, 0, 0]
        const cls = areaClass(bundle.district[p.code!]?.[field], breaks)
        const rgb = cls == null ? NO_DATA_RGB : CLASS_RGB[cls]
        if (county && p.county !== county) return theme.map.outside
        return [...rgb, 235]
      },
      getLineColor: (f) => [...(f.properties.code === districtCode ? theme.map.selectedStroke : theme.map.districtStroke), 255],
      getLineWidth: (f) => (f.properties.code === districtCode ? 3 : 1),
      lineWidthUnits: 'pixels',
      updateTriggers: { getFillColor: [field, county, theme.name], getLineColor: [districtCode, theme.name], getLineWidth: districtCode },
    }),
    new GridCellLayer({
      id: 'grid',
      data: { length: grid.count, attributes: {
        getPosition: { value: grid.positions, size: 2 },
        ...(gridColors ? { getFillColor: { value: gridColors, size: 4, normalized: true } } : {}),
      } } as never,
      visible: showGrid && gridColors != null,
      cellSize: meta.cell_size_m,
      offset: [0, 0],
      extruded: false,
      pickable: true,
    }),
    new GeoJsonLayer({
      id: 'district-line',
      data: bundle.districts as never,
      visible: showGrid,
      filled: false,
      getLineColor: theme.map.districtLine,
      getLineWidth: 0.5,
      lineWidthUnits: 'pixels',
    }),
    new PolygonLayer<[number, number][]>({
      id: 'grid-highlight',
      data: highlight,
      getPolygon: (p) => p,
      filled: false,
      stroked: true,
      getLineColor: [...theme.map.selectedStroke, 255],
      getLineWidth: 3,
      lineWidthUnits: 'pixels',
      lineWidthMinPixels: 2,
    }),
    new GeoJsonLayer({
      id: 'county-line',
      data: bundle.counties as never,
      filled: false,
      getLineColor: theme.map.countyLine,
      getLineWidth: 1.2,
      lineWidthUnits: 'pixels',
    }),
  ]

  const tooltip = ({ layer, object, index }: PickingInfo) => {
    if (!layer) return null
    const style = { background: theme.tooltip.background, color: theme.tooltip.color, fontSize: '13px', borderRadius: '6px',
      padding: '8px 10px', border: `1px solid ${theme.tooltip.border}`, boxShadow: '0 4px 12px rgba(0,0,0,0.12)' }
    if (layer.id === 'district-fill' && object) {
      const p = (object as GeoFeature).properties
      const s = bundle.district[p.code!]?.[field]
      if (!s) return { html: `<b>${p.county}${p.district}</b><br/>無資料網格`, style }
      const cls = areaClass(s, breaks)
      return { style, html: `<b>${p.county}${p.district}</b><br/>${info.label} 中位數 ${formatValue(s.p50)}`
        + `<br/>${cls == null ? `有效網格不足 ${meta.min_valid} 格` : CLASS_LABELS[cls]}`
        + `<br/>有效 ${s.valid} / ${s.grid_count} 格（${formatPercent(s.coverage)}）` }
    }
    if (layer.id === 'grid' && index >= 0 && values) {
      const d = grid.district[index]
      const where = d === NO_DISTRICT ? '行政區未確認' : `${meta.districts[d].county}${meta.districts[d].district}`
      const value = values[index]
      return { style, html: `<b>${where}</b><br/>${info.label}：${isValid(value) ? formatValue(value) : invalidReason(value)}`
        + (!isValid(value) ? '' : `<br/>${CLASS_LABELS[classOf(value, breaks)]}`)
        + `<br/>${grid.positions[index * 2 + 1].toFixed(5)}, ${grid.positions[index * 2].toFixed(5)}` }
    }
    return null
  }

  const handleClick = ({ layer, object, index }: PickingInfo) => {
    if (layer?.id === 'district-fill' && object) {
      const p = (object as GeoFeature).properties
      if (p.has_data) onSelect(p.county, p.code!)
    } else if (layer?.id === 'grid' && index >= 0) {
      onPickGrid(index)
    }
  }

  return (
    <DeckGL
      views={new MapView({ repeat: false })}
      viewState={viewState}
      onViewStateChange={({ viewState: next }) => setViewState(next as MapViewState)}
      onResize={(next) => { size.current = next }}
      controller={{ doubleClickZoom: true, touchRotate: false, dragRotate: false }}
      layers={layers}
      getTooltip={tooltip}
      onClick={handleClick}
      getCursor={({ isHovering }) => (isHovering ? 'pointer' : 'grab')}
    >
      <div className="map-badge">{showGrid ? '250 m 網格' : '鄉鎮市區（中位數）'} · 縮放 {viewState.zoom.toFixed(1)}</div>
    </DeckGL>
  )
}
