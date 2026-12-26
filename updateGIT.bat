@echo off
chcp 65001 >nul
cd /d "%~dp0"

:: ==========================================
:: 【設定區】
:: ==========================================
set "REPO_URL=https://github.com/ZUY419/MyWeb.git"
set "BRANCH=main"
set "INCLUDE_FILES=."
:: ==========================================

:: 如果資料夾還沒初始化 Git，自動初始化並綁定專案網址
if not exist ".git" (
    echo [初始化] 建立 Git 倉庫...
    git init
    git branch -M %BRANCH%
    git remote add origin %REPO_URL%
) else (
    git remote set-url origin %REPO_URL%
)

echo [1/4] 加入指定檔案到暫存區：%INCLUDE_FILES%
git add %INCLUDE_FILES%

set "msg=%date% %time% 自動更新"
set /p input="請輸入本次更新說明（直接按 Enter 使用預設時間）："
if not "%input%"=="" set "msg=%input%"

echo [2/4] 提交變更：%msg%
git commit -m "%msg%"

echo [3/4] 強制推送並覆蓋 GitHub - %REPO_URL% [%BRANCH%]...
git push origin %BRANCH% --force

echo [4/4] 完成！
pause