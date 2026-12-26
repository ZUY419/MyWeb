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
    ├── tags/
    │   ├── tags.html                 # 標籤管理頁（新增、改名合併、刪除、範例圖預覽）
    │   ├── tags.css                  # 標籤管理頁樣式
    │   └── tags.js                   # 串接 /api/tags/* 管理 Data/Tags/tags.json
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
* **Twitter (X) 下載**：支援 `@帳號` 或貼文網址，「一般媒體下載」與「日期區間補抓」，寫入 `Data/Code Data/twitter_archives/<account>.sqlite3` 去重，預設啟用防限流延遲。
* **輸出目錄**：`Data/Picture Data/Twitter/`。
* **即時下載進度表**：顯示新下載／已略過筆數、圖片／影片拆分、已耗時、下載速度（檔/分）、從貼文 Snowflake ID 反推的「目前抓到日期」，以及日期區間百分比進度條與限流（429）／連續略過提示。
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
* **三層資料夾瀏覽**：**媒體資料夾（如 `Twitter`） → 帳號資料夾（如 `@honkaistarrail`，顯示頭貼與數量） → 圖片／影片網格**，支援麵包屑返回與一鍵 **`整理舊檔進帳號資料夾`**（`POST /api/album/organize`）。
* **新下載自動分層**：`twitter media downloader.py` 已改為直接存至 `Data/Picture Data/Twitter/<account>/`。
* **瀏覽效能優化**：
  * 支援 **縮圖快取**（`GET /api/album/thumb`，安裝 `pip install Pillow` 後自動產生 360px JPEG 快取於 `Data/Code Data/thumb_cache/`，搭配 `Cache-Control`）。
  * **分批載入**（每批 48 筆＋捲動自動載入下一批）與 CSS `content-visibility: auto`。
  * 影片卡片於列表僅顯示輕量佔位圖，點擊進燈箱才載入 `<video>` 播放。
  * 燈箱預覽會預先載入上一張／下一張圖片。
* 支援關鍵字搜尋、圖片／影片分類、排序（最新／最舊／檔名／大小）、標籤編輯（`Data/Tags/tags.json`）與軟刪除移至 `Data/Picture Data/_Trash/`。

### 5. 標籤管理（`Code/Web/tags/` + `Code/server.py`）
* 支援新增標籤、**跨全相簿批次改名／合併標籤**、刪除標籤，並顯示使用筆數與縮圖預覽（資料存於 `Data/Tags/tags.json` 與 `tags.json`）。

## 四、 本機資料目錄（不上傳至 GitHub）

請於本機專案根目錄的 `.gitignore` 中加入 `Data/`：
* `Data/Code Data/x.com_cookies.txt`
* `Data/Code Data/twitter_archives/<account>.sqlite3`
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


### 標籤封面與即時建立
- 統一使用 `Data/Tags/tags.json`（內建 `__tags__` 記錄標籤與封面檔名，不再另建 `tag_list.json`）。
- 標籤封面圖片統一儲存於 `Data/Tags/tag imgs/`。
- 在相簿預覽視窗輸入新標籤時會直接建立並套用至該照片，亦可一鍵將該張照片設為標籤封面。

- **父／子標籤與剪貼簿上傳封面**：建立標籤（無論在標籤管理頁或相簿預覽視窗）時會先詢問為父標籤或子標籤（子標籤需指定父標籤），並支援 `Ctrl+V` 剪貼簿貼上與檔案上傳封面圖片。
- **獨立照片雙擊 Delete 刪除與自訂彈窗**：燈箱預覽時連按兩次 `Delete`（第一次提示確認、第二次確定移至垃圾桶，按 `Esc` 可取消），並將所有原生 `alert` / `confirm` / `prompt` 換成自訂彈出視窗。

- **下載加速設定**：調整 Twitter 下載防限流參數為翻頁間隔 `--sleep-request 3.0-5.0` 秒、單檔間隔 `--sleep 0.8-1.5` 秒，降低 `429` 觸發頻率同時保持比原本更快的單檔速度。

- **同名子標籤支援**：底層改以 `父標籤/子標籤` 複合鍵值儲存於 `Data/Tags/tags.json` 的 `__tags__` 與各照片標籤陣列，可同時存在多個不同父標籤底下的同名角色標籤，封面、數量、篩選與改名刪除皆完全獨立，並自動相容舊版格式。

- **帳號建立日期與安全下限**：匯入 X 追蹤清單時會自動擷取帳號 `created_at`（`YYYY-MM-DD`）並顯示於帳號卡片；下載時若指定了早於建立日的 `date_from`，會自動修正為帳號建立日，避免無效的過早搜尋。

- **雙狀態智慧下載與貼文 ID 排序**：Twitter 帳號自動分為「補抓舊圖（從 `.sqlite3` 最舊日期 `+1 天` 往回接續，避免重掃已抓貼文）」與「更新最新（抓完最舊貼文後自動切換，使用 `--abort 30` 防止 `429`）」兩種狀態；相簿預設支援以 Twitter 貼文 ID（`BigInt` 精準排序，同貼文內保持 `_1, _2, _3` 順序）由新到舊或由舊到新瀏覽。

- **限流紀錄與即時倒數**：於 `Data/Code Data/twitter_rate_limit.json` 持久化紀錄上次 `429` 限流時間、冷卻結束即時倒數（自動解析 `Waiting until` 或預設 15 分鐘），並估算每 15 分鐘視窗的 API 用量與歷史觸發門檻。

- **英文別名 (`aliases`) 與 JSON 批次匯入**：`Data/Tags/tags.json` 保留各標籤的英文別名（如 WD14 / Danbooru tag），標籤管理頁新增「匯入 JSON」按鈕，可直接貼上舊版 `parent / aliases` JSON 片段（自動轉換為複合鍵並保留既有封面與標記）。

- **標籤別名編輯**：標籤管理頁每張卡片新增「編輯別名」按鈕，可透過自訂彈窗批次新增、修改或刪除多個英文／日文／簡稱別名（自動去重並儲存至 `Data/Tags/tags.json`）。

- **單一搜尋欄與父標籤分區收合**：標籤管理頁整合為單一搜尋／新增輸入欄，依父標籤（如原神、崩壞：星穹鐵道、絕區零）分區顯示並支援點擊收合／全部展開收合（摺疊狀態保存於 `localStorage`），搜尋時會自動展開符合的分區。
- **父標籤顯示規則**：父標籤不顯示／不使用別名按鈕，並固定排在該群組的第一張卡片位置，方便統一管理封面與改名刪除。
- **標籤封面與懸停預覽**：編輯標籤封面時會列出所有已標記該標籤的圖片供點擊直接設為封面；在相簿篩選列與燈箱編輯標籤時，滑鼠懸停標籤即可即時預覽其封面圖片。

### 相簿進階篩選與 PyTorch 深度微調腳本
- **已標籤 / 未標籤篩選**：相簿工具列新增「全部狀態 / 已標籤 / 未標籤」切換按鈕，可快速找出還沒上標籤的照片。
- **標籤篩選只顯示已使用標籤**：標籤篩選列預設僅顯示目前帳號內已標記過的標籤（含筆數），減少畫面雜訊；在搜尋框輸入關鍵字時仍可搜尋到所有未使用標籤（支援比對名稱、父標籤與英文別名，並以虛線 `(未使用)` 標示）。
- **標籤封面選擇體驗**：標籤管理頁的封面編輯按鈕更名為「選擇/編輯圖片」，點開後可直接從所有已標記該標籤的圖片中挑選封面，並修正燈箱設封面時保留原有別名／父標籤中繼資料。
- **PyTorch 多標籤深度微調（選用）**：新增 `Code/Tool/AI/train_tagger.py` 與 `Code/Tool/AI/predict_tagger.py`，可直接讀取 `Data/Tags/tags.json` 並依 `tweet_id` 分組切分訓練集／驗證集，支援 `timm` 骨幹模型微調（`ConvNeXt` / `EVA02` / `SwinV2`）、混合精度與 `pos_weight` 不平衡修正，最佳權重儲存於 `Data/AI/best_model.pt`。
