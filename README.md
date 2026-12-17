# 全國農田表土戰情儀表板

製作：農業推廣科 李宗樺。相關問題請洽 03-4768216 分機 410。

規劃見 [儀表板規劃.md](儀表板規劃.md)。資料處理沿用 [EthanLLLE/taiwan-soil-rag](https://github.com/EthanLLLE/taiwan-soil-rag)。

## 目錄

| 路徑 | 內容 |
| --- | --- |
| `data/raw/soil/` | 農業部土壤網格 Shapefile（data.gov.tw 112848） |
| `data/raw/townships/nlsc-townships.zip` | 國土測繪中心鄉鎮市區界線（TOWN_MOI_1140318） |
| `pipeline/` | `build_soil.py`（原專案，可用 `SOIL_SHP` 指定 Shapefile）、`aggregate.py`（儀表板資料包）、測試 |
| `pipeline/soil-output/` | `soil.sqlite`、manifest、JSONL |
| `web/` | React + deck.gl + ECharts 前端；`web/public/data/` 為 `aggregate.py` 產出 |

## 重建資料

```powershell
cd pipeline
uv venv --python 3.12
uv pip install -r requirements.txt
$env:SOIL_SHP = "..\data\raw\soil\全台平地農田表土層土壤網格肥力資訊_TWD97\全台平地農田表土層土壤網格肥力資訊.shp"
.\.venv\Scripts\python.exe build_soil.py --townships ..\data\raw\townships\nlsc-townships.zip --out soil-output
.\.venv\Scripts\python.exe aggregate.py --townships ..\data\raw\townships\nlsc-townships.zip
.\.venv\Scripts\python.exe -m unittest -v test_soil test_aggregate
```

`build_soil.py` 拒絕覆寫既有輸出，重建前先刪除 `soil-output`。

## 開發與部署

```powershell
cd web
npm install
npm run dev      # http://localhost:5173
npm run build    # 產出 web/dist，整個資料夾放到內網靜態主機即可
```

`web/dist` 是純靜態檔案（約 21 MB，含資料），不需要後端。座標查詢與網格資料卡都在瀏覽器內完成，不需要執行 `soil_api`。

## 可攜版（給沒有伺服器的電腦）

```powershell
cd web
npm run build:portable
```

輸出到 `release/soil-dashboard/`（約 25 MB），內含 `index.html`、`data/` 與 `README.txt`。整個資料夾複製到其他電腦後，用 Edge 或 Chrome 雙擊 `index.html` 即可使用，不需要安裝軟體或網路。

做法：`vite build --mode portable` 把 JS/CSS 內嵌進 `index.html`；`scripts/pack-portable.mjs` 把資料檔轉成 `<script>` 可載入的 `.js`（JSON 原樣、二進位檔轉 base64），因為瀏覽器在 `file://` 下不允許 `fetch` 本機檔案。

壓縮成 zip：

```powershell
Compress-Archive -Path release\soil-dashboard -DestinationPath release\全國農田表土戰情儀表板-可攜版.zip
```

## 資料處理規則

- 指標檔（`fields/*.bin`）存原始值：缺值 NaN、零值 0、負值保留；前端以 > 0 判定有效。
- 有效值：原始值為非零正數。零值（含義未確認）、缺值與負值（物理上不合理）不列入統計與地圖，在畫面上以有效率呈現。
- 分級：各指標全國有效值的 P20／P40／P60／P80（相對高低）。單位與官方門檻待發布單位確認。
- 排名：有效網格少於 30 格的區域不排名。
- 行政區：依網格中心歸屬；148 格未落在任何鄉鎮。
