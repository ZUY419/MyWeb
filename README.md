# MyWeb — 個人媒體下載與管理系統

本專案採用分離式目錄架構，將程式碼（`Code/`）與本機資料（`Data/`）清楚區隔；GitHub 僅同步 `Code/` 與專案設定檔，`Data/` 僅保留於本機端，不上傳至網路。

## 一、 程式碼架構（`Code/`）

```text
Code/
├── Web/
│   ├── common.css                    # 共用色彩變數、導覽列、按鈕、徽章與通知樣式
│   ├── common.js                     # 共用主題套用引擎（localStorage 記憶）與 Toast 提示
│   ├── index/
│   │   ├── index.html                # 首頁主入口
│   │   ├── index.css                 # 首頁專屬樣式
│   │   └── index.js                  # 首頁狀態標籤渲染、分類／狀態篩選與搜尋
│   ├── settings/
│   │   ├── settings.html             # 設定頁（可客製化主題與即時預覽）
│   │   ├── settings.css              # 設定頁樣式
│   │   └── settings.js               # 主題預設、色票、圓角滑桿與重設邏輯
│   └── photo album/
│       └── photo album.html          # 相簿骨架頁
└── Tool/
    └── Twitter/
        └── twitter media downloader.py  # Twitter 媒體下載工具骨架
```

## 二、 目前已完成功能

### 1. 首頁入口（`Code/Web/index/`）
* **三種開發狀態**（直接修改 `index.html` 卡片的 `data-status` 屬性即可）：
  * `done`（開發完畢）：**自動不顯示**狀態徽章。
  * `in-progress`（正在開發）：顯示 **`正在開發`**（橘黃徽章）。
  * `todo`（待開發）：顯示 **`待開發`**（灰藍徽章）。
* **分類／狀態篩選與即時搜尋**：支援快速切換「全部模組／媒體下載／本地管理／正在開發／待開發」及關鍵字篩選。

### 2. 設定頁與可客製化主題（`Code/Web/settings/` + `common.js`）
* 點擊頂部導覽列 **`⚙️ 設定`** 進入設定頁面，提供即時預覽卡片。
* **6 組快速預設**：深色夜藍、簡約淺色、柔霧灰藍、深林綠韻、櫻花粉彩、暖橘暮光。
* **自由自訂配色與外觀**：背景主色、卡片底色、強調色、文字顏色、卡片圓角（`6px`–`24px`）與一鍵「重設為預設」。
* 所有設定自動儲存於瀏覽器 `localStorage`，並由 `common.js` 在首頁、相簿頁與未來新增的子頁面中自動套用。

### 3. 相簿與工具骨架
* `Code/Web/photo album/photo album.html`：預留給後續讀取本機 `Data/Picture Data/` 與 `Data/Tags/tags.json`。
* `Code/Tool/Twitter/twitter media downloader.py`：預留讀取本機 `Data/Code Data/x.cookie.txt` 的下載器骨架。

## 三、 本機資料目錄（不上傳至 GitHub）

請於本機專案根目錄的 `.gitignore` 中加入 `Data/`，避免個人媒體與 Cookie 誤傳：
* `Data/Code Data/x.cookie.txt`
* `Data/Picture Data/`
* `Data/Tags/tags.json`
* `Data/Tags/tag imgs/`

## 四、 待辦進度

- [x] 首頁網頁與三種開發狀態標示
- [x] 獨立設定頁面與可客製化主題
- [ ] 完成 `photo album` 相簿瀏覽與標籤篩選
- [ ] 實作 `twitter media downloader.py` 與本機後端串接
- [ ] 規劃標籤編輯、合併照片、重複檢查、垃圾桶與其他平台下載
