import datetime
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PROJECT_ROOT = ROOT.parent
DATA_DIR = PROJECT_ROOT / "Data"
BOOKMARKS_FILE = DATA_DIR / "twitter_bookmarks.json"
CONFIG_FILE = ROOT / "config.json"
COOKIES_FILE = ROOT / "x.com_cookies.txt"
GALLERY_DL = ROOT / "TwitterDownloader" / "gallery-dl.exe"
PICTURE_ROOT = DATA_DIR / "Picture"


def now_str() -> str:
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M")


def normalize_handle(raw: str) -> str:
    h = (raw or "").strip()
    m = re.search(r"(?:x\.com|twitter\.com)/([^/?#]+)", h, re.I)
    if m and m.group(1).lower() not in ("home", "explore", "i", "search", "notifications", "messages"):
        h = m.group(1)
    return h.lstrip("@").strip()


def update_bookmark_time(handle: str, ts: str):
    if not BOOKMARKS_FILE.is_file():
        return
    try:
        data = json.loads(BOOKMARKS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return

    accounts = data.get("accounts") if isinstance(data, dict) else data
    if not isinstance(accounts, list):
        return

    target = handle.lower()
    changed = False
    for acc in accounts:
        if not isinstance(acc, dict):
            continue
        acc_handle = str(acc.get("handle") or acc.get("id") or "").strip().lstrip("@").lower()
        if acc_handle == target:
            acc["last_photo_updated"] = ts
            changed = True

    if changed:
        if isinstance(data, dict):
            data["accounts"] = accounts
        BOOKMARKS_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def build_runner_prefix() -> list[str]:
    for exe in (GALLERY_DL, PROJECT_ROOT / "TwitterDownloader" / "gallery-dl.exe"):
        if exe.is_file():
            return [str(exe)]
    return [sys.executable, "-m", "gallery_dl"]


def main():
    raw = sys.argv[1] if len(sys.argv) > 1 else input("請輸入要下載的作者 ID（或主頁網址）：")
    handle = normalize_handle(raw)
    if not handle:
        print("未輸入有效的作者 ID，已結束。")
        return

    if not CONFIG_FILE.is_file():
        print(f"找不到 config.json：{CONFIG_FILE}")
        return
    if not COOKIES_FILE.is_file():
        print(f"找不到 x.com_cookies.txt：{COOKIES_FILE}")
        return

    runner = build_runner_prefix()
    out_dir = PICTURE_ROOT / handle
    out_dir.mkdir(parents=True, exist_ok=True)

    cmd = [
        *runner,
        "--config",
        str(CONFIG_FILE),
        "-o",
        f"extractor.twitter.cookies={COOKIES_FILE}",
        "-o",
        "extractor.twitter.sleep-request=[0.2,0.6]",
        "-o",
        "extractor.twitter.sleep=[0.2,0.6]",
        "-d",
        str(out_dir),
        f"https://x.com/{handle}/media",
    ]

    print(f"使用 {' '.join(runner)} 開始下載 @{handle} 的照片與影片 → {out_dir}")
    res = subprocess.run(cmd, cwd=str(ROOT), check=False)
    if res.returncode == 0:
        ts = now_str()
        update_bookmark_time(handle, ts)
        print(f"下載完成，已更新 @{handle} 的 last_photo_updated：{ts}")
    else:
        print(f"下載結束（返回碼 {res.returncode}），請檢查 cookies 是否過期或是否遇到限流。")


if __name__ == "__main__":
    main()