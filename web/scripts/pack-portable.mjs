// 產生可攜版：把 dist-portable/data 下的 JSON / 二進位檔轉成 <script> 可載入的 .js，
// 再複製到 ../release/soil-dashboard，附上使用說明。
// 用法：npm run build:portable
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const web = resolve(fileURLToPath(import.meta.url), '../..')
const dist = join(web, 'dist-portable')
const dataDir = join(dist, 'data')
const target = resolve(web, '../release/soil-dashboard')

if (!existsSync(join(dist, 'index.html')) || !existsSync(dataDir)) {
  throw new Error('找不到 dist-portable，請先執行 vite build --mode portable')
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

let count = 0
for (const file of walk(dataDir)) {
  if (file.endsWith('.js')) continue
  const key = relative(dataDir, file).replaceAll('\\', '/')
  const bytes = readFileSync(file)
  const value = /\.(json|geojson)$/.test(key)
    ? JSON.stringify(JSON.parse(bytes.toString('utf8')))
    : JSON.stringify(bytes.toString('base64'))
  writeFileSync(`${file}.js`, `(window.__SOIL_DATA__ ??= {})[${JSON.stringify(key)}] = ${value};\n`)
  rmSync(file)
  count++
}

rmSync(target, { recursive: true, force: true })
mkdirSync(target, { recursive: true })
cpSync(dist, target, { recursive: true })

const built = new Date().toISOString().slice(0, 10)
const readme = `全國農田表土戰情儀表板（可攜版）
建置日期：${built}

【開啟方式】
1. 將整個 soil-dashboard 資料夾複製到電腦上（index.html 與 data 資料夾必須放在一起）。
2. 用 Microsoft Edge 或 Google Chrome 開啟 index.html（直接雙擊即可）。
3. 不需要安裝任何軟體，也不需要網路連線。

【注意】
- 需要支援 WebGL 的瀏覽器（近年的 Edge、Chrome、Firefox 皆可）。若地圖空白，請確認瀏覽器的「硬體加速」已開啟。
- 第一次開啟網格資料卡或區域比較頁時，會一次讀入 21 項指標，可能需要數秒。
- 也可以把整個資料夾放到內網網頁伺服器上，用網址開啟。

【製作與聯絡】
- 製作：農業推廣科 李宗樺
- 相關問題請洽：03-4768216 分機 410

【資料來源與限制】
- 農業部「全台農田平地表土層土壤網格肥力資訊」（data.gov.tw 資料集 112848），政府資料開放授權條款第 1 版。
- 行政區界：內政部國土測繪中心鄉鎮市區界線。
- 各欄單位與肥力分級門檻待發布單位確認；儀表板分級為全國相對分位。
- 250 公尺網格資料，採樣日期未確認，不能取代現場採樣，不可據以開立施肥處方。
`
writeFileSync(join(target, 'README.txt'), '﻿' + readme.replaceAll('\n', '\r\n'), 'utf8')

const size = walk(target).reduce((sum, f) => sum + statSync(f).size, 0)
console.log(`已轉換 ${count} 個資料檔，輸出 ${target}（${(size / 1024 / 1024).toFixed(1)} MB）`)
