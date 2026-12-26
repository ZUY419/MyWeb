# MyWeb — 個人媒體下載與管理系統

本專案採用分離式目錄架構，將程式碼（`Code/`）與本機資料（`Data/`）清楚區隔，方便後續擴充工具與同步至 GitHub。

## 一、 資料夾架構

```text
MyWeb/
├── Code/
│   ├── Web/
│   │   ├── common.css                    # 共用主題變數、導覽列、按鈕與通知樣式
│   │   ├── common.js                     # 共用深淺色主題切換與 Toast 提示
│   │   ├── index/
│   │   │   ├── index.html                # 系統首頁入口
│   │   │   ├── index.css                 # 首頁專屬樣式
│   │   │   └── index.js                  # 首頁篩選、搜尋與提示互動
│   │   └── photo album/
│   │       └── photo album.html          # 相簿骨架頁（可從首頁直接跳轉）
│   └── Tool/
│       └── Twitter/
│           └── twitter media downloader.py  # Twitter 媒體下載工具骨架
├── Data/
│   ├── Code Data/                        # 放 x.cookie.txt 等執行設定（已忽略不上傳）
│   ├── Picture Data/                     # 存放下載的媒體檔案（已忽略不上傳）
│   └── Tags/
│       ├── tags.json                     # 標籤資料檔
│       └── tag imgs/                     # 標籤參考圖（已忽略不上傳）
├── .gitignore
├── updateGIT.bat
└── README.md
```

## 二、 目前已完成

* **首頁網頁**（`Code/Web/index/`）：支援深／淺色主題切換、分類篩選（全部／媒體下載／本地管理／暫緩）、關鍵字即時搜尋與卡片狀態標示，可直接雙擊 `index.html` 開啟預覽。
* **共用前端基礎**（`Code/Web/common.css`、`common.js`）：方便後續新增相簿、下載器、標籤編輯等頁面統一風格。
* **Git 同步保護**（`.gitignore`、`updateGIT.bat`）：自動排除 `x.cookie.txt`、`Data/Picture Data/` 與 `tag imgs/`，且 `updateGIT.bat` 已修正為 Windows CRLF 格式並停用盲目強制推送。

## 三、 下一步規劃

- [ ] 建置本機簡易後端（讀取 `Data/Picture Data/` 與 `Data/Tags/tags.json`）
- [ ] 完成 `photo album.html` 縮圖網格與預覽功能
- [ ] 實作 `Code/Tool/Twitter/twitter media downloader.py`
