import { createContext, useContext } from 'react'

export type ThemeName = 'light' | 'dark'
type RGB = [number, number, number]

export interface Theme {
  name: ThemeName
  /** 5 級藍色序列色階，低→高；兩組皆通過 ordinal 檢查（單一色相、亮度單調、端點對比 ≥ 2:1） */
  classColors: string[]
  noData: string
  ink: { primary: string; secondary: string; grid: string; axis: string }
  tooltip: { background: string; color: string; border: string }
  map: { districtStroke: RGB; selectedStroke: RGB; districtLine: [number, number, number, number]; countyLine: [number, number, number, number]; outside: [number, number, number, number] }
  box: { selectedFill: string; selectedStroke: string; otherFill: string; otherStroke: string }
  markLine: { national: string; selected: string }
  /** 比較區域的類別色，固定順序取前 4 槽（參考調色盤，相鄰配對已驗證） */
  series: string[]
}

export const THEMES: Record<ThemeName, Theme> = {
  light: {
    name: 'light',
    classColors: ['#84b9f3', '#519ced', '#257de0', '#1b64be', '#0e3d7e'],
    noData: '#c4c4c4',
    ink: { primary: '#191919', secondary: '#666666', grid: '#e7e7e7', axis: '#c2c2c2' },
    tooltip: { background: '#ffffff', color: '#191919', border: 'rgba(11,11,11,0.12)' },
    map: { districtStroke: [255, 255, 255], selectedStroke: [25, 25, 25], districtLine: [255, 255, 255, 140],
      countyLine: [90, 90, 90, 230], outside: [220, 220, 220, 70] },
    box: { selectedFill: 'rgba(37,125,224,0.25)', selectedStroke: '#1b64be', otherFill: 'rgba(102,102,102,0.10)', otherStroke: '#8a8a8a' },
    markLine: { national: '#666666', selected: '#191919' },
    series: ['#257de0', '#f47230', '#00b894', '#f2a600'],
  },
  dark: {
    name: 'dark',
    classColors: ['#1757ac', '#2370cd', '#338ced', '#6aabf1', '#b6d5f8'],
    noData: '#303030',
    ink: { primary: '#efefef', secondary: '#9c9c9c', grid: '#303030', axis: '#474747' },
    tooltip: { background: '#262626', color: '#efefef', border: 'rgba(255,255,255,0.1)' },
    map: { districtStroke: [25, 25, 25], selectedStroke: [255, 255, 255], districtLine: [120, 120, 120, 160],
      countyLine: [170, 170, 170, 220], outside: [50, 50, 50, 90] },
    box: { selectedFill: 'rgba(51,140,237,0.35)', selectedStroke: '#6aabf1', otherFill: 'rgba(156,156,156,0.15)', otherStroke: '#8a8a8a' },
    markLine: { national: '#9c9c9c', selected: '#efefef' },
    series: ['#338ced', '#e76624', '#00a888', '#d28e05'],
  },
}

export const ThemeContext = createContext<Theme>(THEMES.light)
export const useTheme = () => useContext(ThemeContext)

export function hexToRgb(hex: string): RGB {
  const value = parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}
