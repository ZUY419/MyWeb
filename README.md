# MyWeb — 個人媒體下載與管理系統

本系統整合**社群媒體自動化下載**、**AI 互動標籤與 WD14 中文別名**與**本地相簿整理**功能，主打在 Windows 本機（支援手機／Tailscale 區網存取）穩定歸檔與整理跨平台圖影。

## 一、 系統架構

```
flowchart LR
    Home["首頁 (系統主入口)"] --> Photo["照片模組"]
    Home --> Manga["漫畫模組 (暫緩)"]

    Photo --> Download["社群媒體下載"]
    Photo --> Manage["本地相簿與 AI 管理"]

    Download --> Twitter["Twitter / X (已實作)"]
    Download --> IG["Instagram (規劃中)"]
    Download --> Douyin["抖音無浮水印 (規劃中)"]

    Manage --> AITag["AI 互動標籤 & WD14 (已實作)"]
    Manage --> Search["Google 搜圖 / 以圖搜圖 (已實作)"]
    Manage --> Merge["合併照片 (規劃中)"]
    Manage --> Dedup["重複照片檢查 (規劃中)"]
    Manage --> Trash["垃圾桶 (規劃中)"]

```

原始架構檔：[MyWeb 架構圖.drawio](https://www.google.com/search?q=.%2FMyWeb%2520%E6%9E%B6%E6%A7%8B%E5%9C%96.drawio)（可使用 draw.io / diagrams.net 開啟編輯）。

### 狀態圖例

* **已實作**：目前已上線並整合至本機服務的功能

* **規劃中**：主要預計開發項目

* **暫緩**：保留入口，目前暫不開發

## 二、 快速啟動（Windows 本機）

系統透過 `start_merger.py` 啟動本地伺服器，預設網址為 `http://127.0.0.1:8765`。

| 啟動腳本 | 用途 | 
| ----- | ----- | 
| `啟動MyWeb(僅本機).bat` | 僅限本機瀏覽器連線（`127.0.0.1:8765`） | 
| `啟動MyWeb(手機可連).bat` | 開放手機／Tailscale 區網連線 | 

* 兩個啟動腳本都會自動偵測並安全關閉舊的 `start_merger.py` 執行程序後再重新啟動，避免連接埠衝突。

## 三、 已實作功能

### 1. Twitter (X) 媒體歸檔模組

* **檔案**：後端 `API/twitter.py`、前端 `twitter.html` / `Web/js/twitter.js`（核心使用 `gallery-dl`）。

* **資料儲存**：

  * `Data/twitter_archives/<account>.sqlite3`：各帳號已下載媒體紀錄

  * `Data/twitter_date_progress.json`：分段補抓日期區間進度（`done_windows`）

  * `Data/download_history.json`：下載工作歷史紀錄

* **抓取模式分工**：

  * **`下載媒體`**：僅寫入 SQLite 紀錄，不會更新 `done_windows`，因此後續執行 `分段補抓` 仍可掃描未記錄的日期區間（並自動略過已存在 SQLite 的貼文）。

  * **`分段補抓`**：透過 Search API 依日期區間回溯補抓。

* **批次工具列**：

  * **`一鍵下載媒體`**：預設針對 0–1 張圖的帳號，忽略 `last_saved` 提早停止條件。

  * **`一鍵分段補抓`**：預設針對已有歸檔的帳號，從最舊的 SQLite 日期 + 1 天往回補抓。

  * **`一鍵取消`**：呼叫 `POST /api/twitter/cancel-all`（亦整合於浮動下載面板標題列）。

* **穩定性與修正**：

  * 避免首次僅下載 1 張圖時誤觸 `stop_tweet_id` 中止（需至少 ≥2 筆 SQLite 紀錄且出現 `#` skip 行）。

  * 支援 `record_download_jobs_batch` 批次寫入、Windows 檔案鎖重試與 Worker `try...finally` 自動重啟。

### 2. AI 互動標籤與訓練模組

* **檔案**：後端 `API/ai_lab.py`、前端 `train_tag.html` / `Web/js/train_tag.js` / `Web/css/train_tag.css`。

* **介面與瀏覽**：

  * 桌面版固定高度對齊版面，AI 建議列表（`.tt-suggest-list`）與已選標籤列表（`.tt-selected-list`）皆可獨立捲動。

  * 顯示作者頭像列與 **`前往貼文 ↗`** 連結（`x.com/<handle>/status/<tweet_id>`，無 ID 時退回作者主頁），資料讀取自 `Data/twitter_media/`。

* **效能與自動訓練**：

  * 每累積標記 **100 張**圖片，背景自動重新訓練模型（計數器保存於 `Data/ai_lab_state.json`）；手動重訓同樣於背景執行。

  * 套用／捨棄時採樂觀切換並以非同步寫入 `tags.json` / `ai_discarded.json`。

  * CLIP 特徵向量依檔案 `mtime` 快取於記憶體，下一張圖片延遲 280ms 預載。

* **互動操作修正**：

  * 移除巢狀 `<button>`（改以 `<div role="button" tabindex="0">`），防止 `Enter` 重複觸發焦點按鈕。

  * 切換佇列時自動清空 `undoStack` 與 `suggestSeq`。

  * 移除 `Backspace` 捨棄快捷鍵（保留 `D` 鍵）。

  * 修正含括號之 WD14 標籤被正則截斷的問題。

### 3. WD14 標籤與中文角色別名

* **檔案**：`API/wd14.py`、`Data/wd14_aliases.json`。

* **內建中文映射**：支援**咒術迴戰、原神、崩壞：星穹鐵道、絕區零、Pokémon**等角色中文名稱。

* **自訂別名**：`Data/wd14_aliases.json` 優先權高於內建表，可直接在 `train_tag.html` 透過 **`設中文名`** 按鈕新增。

* **自動分類**：提供 WD14 人數分類（`單人` / `多人` / `待確認`）與自訂標籤比對。

### 4. 以圖搜圖與外部檢索

* **`train_tag.html`** 與 **`organize.html`**（`Web/js/organize.js`）皆內建：

  * **`Google 搜圖`**：以角色名稱開啟 Google 圖片搜尋（`udm=2`）。

  * **`以圖搜圖`**：將目前圖片轉為 PNG 複製到剪貼簿並開啟 Google Lens。

  * *(註：瀏覽器剪貼簿自動複製需在 `http://127.0.0.1:8765` 本機網址下運作，純 HTTP 手機／Tailscale 連線無法自動寫入剪貼簿。)*

## 四、 規劃中與暫緩模組

### 媒體下載（規劃中）

* **IG (Instagram) 下載**：支援帳號主頁、單篇貼文與 Reels，具備紀錄檔去重與 Cookie／限流提示。

* **抖音（大陸）下載**：支援分享連結與主頁，解析無浮水印原始媒體。

* **其他必要來源**：尚未規劃（例如本地資料夾直接匯入、特定圖床等）。

### 本地相簿管理（規劃中）

* **合併照片**：整合多張選定照片或多個資料夾，處理檔名衝突並更新索引。

* **重複照片檢查**：先以 MD5 / SHA-256 比對完全相同檔案，再以 pHash 偵測畫面高度相似的照片。

* **垃圾桶**：軟刪除移入暫存區並保留原路徑，支援一鍵還原與清空釋放空間。

### 漫畫模組（暫緩）

* 狀態：暫緩開發，首頁先保留入口位置，未來獨立管理本地漫畫章節閱讀。

## 五、 Git 同步說明

專案附帶 `updateGIT.bat` 用於同步至 GitHub：

* 執行前會檢查變更狀態，避免產生空白 commit。

* 預設使用安全推送（`git push origin main`），若遠端有較新提交會提示而非直接強制覆蓋。

* `.gitignore` 已排除本機媒體資料夾、SQLite 下載紀錄、ONNX 模型檔、Cookie 與快取檔，避免誤傳大型檔案或敏感資訊。

## 六、 待辦與開發進度

* \[x\] Twitter 批次下載、分段補抓與一鍵取消

* \[x\] AI 互動標籤介面、背景自動重訓與 CLIP 快取

* \[x\] WD14 中文角色別名與 `設中文名` 功能

* \[x\] `Google 搜圖` / `以圖搜圖` 整合

* \[ \] 完成本地相簿合併與重複照片（Hash / pHash）比對介面

* \[ \] 實作垃圾桶軟刪除與還原／清空機制

* \[ \] 規劃 IG 與抖音下載模組