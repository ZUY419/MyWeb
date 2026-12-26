# MyWeb — 個人媒體下載與管理系統

本專案採用分離式目錄架構，將程式碼（`Code/`）與本機資料（`Data/`）清楚區隔；GitHub 僅同步 `Code/`，`Data/` 僅保留於本機端，不上傳至網路。

## 一、 程式碼架構（`Code/`）

```text
Code/
├── start_myweb.bat                   # Windows 一鍵重複啟動腳本（自動關閉舊 server.py 並重啟）
├── server.py                         # 本機輕量伺服器（純 Python 標準函式庫）
├── README.md                         # 本說明文件
├── Tool/
│   └── Twitter/
│       └── twitter media downloader.py  # gallery-dl 下載核心與 X 追蹤清單匯入
└── Web/
    ├── common.css                    # 共用色彩變數、導覽列、按鈕、徽章與通知樣式
    ├── common.js                     # 共用主題套用引擎（localStorage 記憶）與 Toast 提示
    ├── index/
    │   ├── index.html                # 首頁主入口
    │   ├── index.css                 # 首頁專屬樣式
    │   └── index.js                  # 首頁狀態標籤渲染、分類／狀態篩選與搜尋
    ├── downloader/
    │   ├── downloader.html           # 媒體下載頁（左右等寬等高 + Twitter 帳號清單）
    │   ├── downloader.css            # 下載頁樣式
    │   └── downloader.js             # 串接 /api/twitter/* 狀態輪詢、下載與帳號清單管理
    ├── settings/
    │   ├── settings.html             # 設定頁（可客製化主題與即時預覽）
    │   ├── settings.css              # 設定頁樣式
    │   └── settings.js               # 主題預設、色票、圓角滑桿與重設邏輯
    └── photo album/
        ├── photo album.html          # 本地相簿頁（縮圖網格、燈箱預覽、標籤編輯）
        ├── photo album.css           # 相簿頁樣式
        └── photo album.js            # 串接 /api/album/* 掃描、篩選、標籤與軟刪除
```

## 二、 快速啟動

1. 確認已安裝 `gallery-dl`（下載媒體與匯入清單時需要）：
   ```bash
   pip install -U gallery-dl
   ```
2. （選填，匯入私人清單建議必放）將 Twitter Cookie 放到本機 `Data/Code Data/x.com_cookies.txt`（不會上傳至 GitHub）。
3. **直接雙擊 `Code/start_myweb.bat`** 即可啟動：
   * 會自動偵測並安全關閉舊的 `server.py` 程序，避免重複啟動時連接埠衝突。
   * 自動開啟瀏覽器前往 `http://127.0.0.1:8765/index/index.html`。
   * 伺服器停止後可按 `Y` 立即重啟。
   * 若需要手機／區網連線，可改用指令：`python Code/server.py --host 0.0.0.0 --port 8765`。

## 三、 目前已完成功能

* **開發防快取**：本機伺服器已為靜態檔加上 `Cache-Control: no-store`，避免瀏覽器卡在舊版 JS/CSS。

### 1. 媒體下載與追蹤清單（`Code/Web/downloader/` + `Code/Tool/Twitter/` + `Code/server.py`）
* **版面**：下載表單與執行日誌採 **左右等寬等高** 排版。
* **Twitter 帳號清單**（存於本機 `Data/Code Data/twitter_accounts.json`）：
  * **從 X 追蹤清單（List）匯入**：貼上 `https://x.com/i/lists/<ID>` 或純數字 List ID，使用 `gallery-dl --dump-json /i/lists/<ID>/members` 讀取完整成員名單（優先精準採信 `screen_name` / `core.screen_name` / `legacy.screen_name`，排除 `Artist`/`Illustrator` 等職業分類欄位誤抓，並避免 `{name}` 觸發 `KeyError`），並將筆數與欄位診斷即時顯示於右上角日誌區。
  * 每張帳號卡片會顯示精簡的 **頭貼（Avatar）、顯示名稱與 `@handle`**（使用 `referrerPolicy="no-referrer"` 載入頭貼，重新匯入時自動補齊更新）；支援手動新增、搜尋篩選、移除、清空、一鍵「填入」或直接「下載」。
* **Twitter (X) 下載**：支援 `@帳號` 或貼文網址，「一般媒體下載」與「日期區間補抓」，寫入 `Data/Code Data/twitter_archive.sqlite3` 去重，預設啟用防限流延遲。
* **輸出目錄**：`Data/Picture Data/Twitter/`。
* **即時下載連結與排序**：下載中會即時列出可點擊開啟的圖片／影片連結；帳號清單會自動將 **正在下載中的帳號置頂**（顯示「正在下載中」徽章），並依 **最後下載時間（`last_downloaded_at`）** 排序。


### 2. 首頁入口（`Code/Web/index/`）
* **三種開發狀態**（直接修改 `index.html` 卡片的 `data-status` 屬性）：
  * `done`（開發完畢）：**自動不顯示**狀態徽章。
  * `in-progress`（正在開發）：顯示 **`正在開發`**（橘黃徽章）。
  * `todo`（待開發）：顯示 **`待開發`**（灰藍徽章）。
* 支援分類／狀態篩選與關鍵字搜尋。

### 3. 設定頁與可客製化主題（`Code/Web/settings/` + `common.js`）
* 提供 6 組快速預設、背景主色／卡片底色／強調色／文字顏色自訂、卡片圓角（`6px`–`24px`）、即時預覽與重設預設，自動保存於 `localStorage` 並套用至所有頁面。


### 4. 本地相簿（`Code/Web/photo album/` + `Code/server.py`）
* 自動遞迴掃描 `Data/Picture Data/` 內的圖片與影片（支援 Range 串流播放影片）。
* 提供 **資料夾篩選、圖片／影片分類、關鍵字搜尋、排序（最新／最舊／檔名／大小）與標籤篩選列**。
* 點擊縮圖開啟 **燈箱預覽**（支援 `←` / `→` 切換、`Esc` 關閉），可直接 **新增／移除標籤**（寫入 `Data/Tags/tags.json`）、下載原檔，或 **軟刪除移至 `Data/Picture Data/_Trash/`**。

## 四、 本機資料目錄（不上傳至 GitHub）

請於本機專案根目錄的 `.gitignore` 中加入 `Data/`：
* `Data/Code Data/x.com_cookies.txt`
* `Data/Code Data/twitter_archive.sqlite3`
* `Data/Code Data/twitter_accounts.json`
* `Data/Picture Data/`
* `Data/Tags/`

## 五、 待辦進度

- [x] 首頁網頁與三種開發狀態標示
- [x] 獨立設定頁面與可客製化主題
- [x] Twitter (X) 媒體下載介面（左右等寬等高）、後端 API 與 `gallery-dl` 整合
- [x] Twitter 帳號清單與 X 追蹤清單（List）匯入
- [x] Windows 一鍵重複啟動批次檔（`Code/start_myweb.bat`）
- [x] 完成 `photo album` 相簿瀏覽、燈箱預覽、標籤編輯與軟刪除
- [ ] 實作標籤編輯、合併照片、重複檢查、垃圾桶與 IG / 抖音下載
