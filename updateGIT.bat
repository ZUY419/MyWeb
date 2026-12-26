@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem ==========================================
rem  Settings
rem ==========================================
set "REPO_URL=https://github.com/ZUY419/MyWeb.git"
set "BRANCH=main"
set "INCLUDE_FILES=."
rem ==========================================

if not exist ".git" (
    echo [Init] Initializing Git repository...
    git init
    git branch -M %BRANCH%
    git remote add origin %REPO_URL%
) else (
    git remote set-url origin %REPO_URL%
)

echo [1/4] Checking changes...
git status --short
echo.

echo [2/4] Staging files: %INCLUDE_FILES%
git add %INCLUDE_FILES%

git diff --cached --quiet
if %errorlevel%==0 (
    echo [Info] No changes to commit.
    pause
    exit /b 0
)

set "msg=%date% %time% auto update"
set /p input="Commit message (press Enter for default timestamp): "
if not "%input%"=="" set "msg=%input%"

echo [3/4] Committing: %msg%
git commit -m "%msg%"
if %errorlevel% neq 0 (
    echo [Error] git commit failed.
    pause
    exit /b 1
)

echo [4/4] Pushing to %REPO_URL% [%BRANCH%]...
git push origin %BRANCH%
if %errorlevel% neq 0 (
    echo.
    echo [Warning] Push rejected. Remote may have newer commits.
    echo Force push is disabled to avoid overwriting remote history.
    choice /C YN /M "Run git pull --rebase and push again?"
    if errorlevel 2 (
        echo [Cancelled] Push aborted.
        pause
        exit /b 1
    )
    git pull --rebase origin %BRANCH%
    if errorlevel 1 (
        echo [Error] Pull/rebase failed. Resolve conflicts manually.
        pause
        exit /b 1
    )
    git push origin %BRANCH%
    if errorlevel 1 (
        echo [Error] Push failed again.
        pause
        exit /b 1
    )
)

echo.
echo [Done] Successfully updated %REPO_URL% [%BRANCH%]!
pause
