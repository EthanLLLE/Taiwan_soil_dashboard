import type { Meta, Stats } from './data'

export const CLASS_LABELS = ['全國後 20%', '20–40%', '40–60%', '60–80%', '全國前 20%']

export function classOf(value: number, breaks: number[]): number {
  for (let i = 0; i < breaks.length; i++) if (value < breaks[i]) return i
  return breaks.length
}

export function areaClass(stats: Stats | undefined, breaks: number[]): number | null {
  if (!stats || !stats.rankable || stats.p50 == null) return null
  return classOf(stats.p50, breaks)
}

export function fieldOf(meta: Meta, code: string) {
  const field = meta.fields.find((f) => f.code === code)
  if (!field) throw new Error(`未知欄位 ${code}`)
  return field
}

export function formatValue(value: number | null | undefined, digits = 3): string {
  if (value == null || Number.isNaN(value)) return '—'
  const abs = Math.abs(value)
  if (abs >= 1000) return value.toLocaleString('zh-TW', { maximumFractionDigits: 0 })
  if (abs >= 100) return value.toFixed(0)
  return Number(value.toPrecision(digits)).toString()
}

export function formatPercent(value: number | null | undefined, digits = 0): string {
  if (value == null || Number.isNaN(value)) return '—'
  return `${(value * 100).toFixed(digits)}%`
}

export function formatInt(value: number): string {
  return value.toLocaleString('zh-TW')
}
