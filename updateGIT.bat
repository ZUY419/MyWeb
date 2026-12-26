@echo off
chcp 65001 >nul
cd /d "%~dp0"

:: ==========================================
:: 【請修改這裡的設定】
:: ==========================================
:: 1. 你的 GitHub 專案網址（例如 https://github.com/你的帳號/專案名稱.git）
set "REPO_URL=https://github.com/ZUY419/MyWeb"

:: 2. 要覆蓋的分支名稱（通常是 main 或 master）
set "BRANCH=main"

:: 3. 要上傳的檔案或資料夾（用空白隔開；若想「全部上傳」請填 . ）
::    例如只上傳規格書、架構圖和腳本：SPEC.md assets architecture.drawio
set "INCLUDE_FILES=."
:: ==========================================

:: 如果資料夾還沒初始化 Git，自動幫你初始化並綁定專案網址
if not exist ".git" (
    echo [初始化] 建立 Git 倉庫...
    git init
    git branch -M %BRANCH%
    git remote add origin %REPO_URL%
) else (
    :: 確保 remote 指向你上面設定的網址
    git remote set-url origin %REPO_URL%
)

echo [1/4] 加入指定檔案到暫存區：%INCLUDE_FILES%
git add %INCLUDE_FILES%

set "msg=%date% %time% 自動更新"
set /p input="請輸入本次更新說明（直接按 Enter 使用預設時間）："
if not "%input%"=="" set "msg=%input%"

echo [2/4] 提交變更：%msg%
git commit -m "%msg%"

echo [3/4] 強制推送並覆蓋 GitHub (%REPO_URL% -> %BRANCH%)...
git push origin %BRANCH% --force

echo [4/4] 完成！
pause