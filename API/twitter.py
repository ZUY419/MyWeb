import base64
import datetime
import html as html_lib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

try:
    from .common import (
        HERE,
        TWITTER_TARGET_DIR_NAME,
        TagError,
        atomic_write_json,
        clean_tag,
        make_thumb,
        natural_key,
    )
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    from API.common import (
        HERE,
        TWITTER_TARGET_DIR_NAME,
        TagError,
        atomic_write_json,
        clean_tag,
        make_thumb,
        natural_key,
    )

TWITTER_FILE_NAME = "twitter_bookmarks.json"
TWITTER_LOCK = threading.Lock()
TWITTER_XLSX_NAME = "twitter 圖片.xlsx"
TWITTER_MEDIA_DIR_NAME = "twitter_media"
TWITTER_PICTURE_DIR_NAME = "Picture"
TWEET_MAP_FILE_NAME = ".tweet_map.json"
TWITTER_MEDIA_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
PHOTO_MEDIA_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
VIDEO_MEDIA_EXTS = {".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi", ".ogv"}
DOWNLOAD_MEDIA_EXTS = PHOTO_MEDIA_EXTS | VIDEO_MEDIA_EXTS
TWITTER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

DOWNLOAD_JOBS: dict[str, dict] = {}
DOWNLOAD_JOBS_LOCK = threading.Lock()
DOWNLOAD_QUEUE: list[tuple[Path, str, str, str, str]] = []
DOWNLOAD_WORKER_RUNNING = False

HISTORY_FILE_NAME = "download_history.json"
_HISTORY_LOCK = threading.Lock()


def _now_str() -> str:
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M")


def _history_path(data_root: Path) -> Path:
    return data_root / HISTORY_FILE_NAME


def _load_download_history(data_root: Path) -> list[dict]:
    p = _history_path(data_root)
    if not p.is_file():
        return []
    try:
        with open(p, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("jobs"), list):
            return data["jobs"]
    except (OSError, ValueError):
        pass
    return []


def _save_download_history(data_root: Path, jobs: list[dict]) -> None:
    atomic_write_json(
        _history_path(data_root),
        {"version": 1, "jobs": jobs},
        indent=2,
    )


def record_download_job(data_root: Path, job: dict) -> None:
    """新增或更新一筆下載紀錄並寫入硬碟（長期保存）。"""
    job_id = str(job.get("id") or job.get("handle") or "")
    if not job_id:
        return
    with _HISTORY_LOCK:
        jobs = _load_download_history(data_root)
        run_id = job.get("run_id")
        idx = next((i for i, j in enumerate(jobs) if run_id and j.get("run_id") == run_id), -1)
        if idx >= 0:
            jobs[idx] = {**jobs[idx], **job}
        else:
            jobs.insert(0, dict(job))
        _save_download_history(data_root, jobs)


def get_twitter_download_status_with_history(data_root: Path, active_jobs: list[dict]) -> dict:
    """回傳目前下載中任務 + 硬碟長期保存的歷史日誌。"""
    with _HISTORY_LOCK:
        history = _load_download_history(data_root)
    active_run_ids = {j.get("run_id") for j in active_jobs if j.get("run_id")}
    past = [j for j in history if j.get("run_id") not in active_run_ids]
    return {
        "ok": True,
        "active": active_jobs,
        "jobs": active_jobs + past,
    }



def _safe_handle_folder_name(handle: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", (handle or "").strip().lstrip("@"))
    cleaned = cleaned.strip(" .")
    return cleaned or "unknown"


def ensure_twitter_picture_dir(data_root: Path, handle: str) -> Path:
    picture_root = (data_root / TWITTER_PICTURE_DIR_NAME).resolve()
    folder_name = _safe_handle_folder_name(handle)
    target_dir = (picture_root / folder_name).resolve()
    try:
        target_dir.relative_to(picture_root)
    except ValueError as e:
        raise TagError(400, "無效的帳號資料夾名稱") from e
    target_dir.mkdir(parents=True, exist_ok=True)
    return target_dir


def normalize_handle(raw_id: str, url: str) -> str:
    h = (raw_id or "").strip().lstrip("@")
    if not h and url:
        m = re.search(r"(?:x\.com|twitter\.com)/([^/?#]+)", url, re.IGNORECASE)
        if m and m.group(1).lower() not in ("home", "explore", "i", "search", "notifications", "messages"):
            h = m.group(1)
    return h


def load_twitter_records(root: Path, default_target_dir: str = TWITTER_TARGET_DIR_NAME):
    p = root / TWITTER_FILE_NAME
    if not p.exists():
        return []
    try:
        with open(p, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError) as e:
        raise TagError(500, f"讀不了 {TWITTER_FILE_NAME}（{e}）。") from e
    items = data.get("accounts") if isinstance(data, dict) else data
    if not isinstance(items, list):
        return []
    out = []
    for x in items:
        if isinstance(x, dict) and x.get("handle"):
            handle = str(x["handle"]).strip().lstrip("@")
            out.append({
                "id": str(x.get("id") or handle).strip().lower(),
                "name": str(x.get("name") or handle).strip(),
                "handle": handle,
                "url": str(x.get("url") or f"https://x.com/{handle}").strip(),
                "last_saved": str(x.get("last_saved") or "尚未開始").strip() or "尚未開始",
                "target_dir": str(x.get("target_dir") or default_target_dir).strip() or default_target_dir,
                "avatar": str(x.get("avatar") or "").strip(),
                "banner": str(x.get("banner") or "").strip(),
                "status": str(x.get("status") or "check").strip(),
                "status_note": str(x.get("status_note") or "").strip(),
                "checked_at": str(x.get("checked_at") or "").strip(),
                "probed_url": str(x.get("probed_url") or "").strip(),
                "last_photo_updated": str(x.get("last_photo_updated") or "尚未更新").strip() or "尚未更新",
            })
    return out


def save_twitter_records(root: Path, accounts):
    atomic_write_json(root / TWITTER_FILE_NAME, {"version": 2, "accounts": accounts}, indent=2)


def parse_twitter_xlsx(xlsx_path: Path, default_target_dir: str = TWITTER_TARGET_DIR_NAME):
    try:
        import openpyxl
    except ImportError as e:
        raise TagError(400, "尚未安裝 openpyxl，無法直接匯入 .xlsx（可改用表單新增或執行 pip install openpyxl）。") from e

    wb = openpyxl.load_workbook(xlsx_path, data_only=True)
    ws = wb.active
    parsed = []
    seen = set()

    for col_label, col_val in ((2, 3), (5, 6)):
        r = 1
        while r <= ws.max_row:
            lbl = str(ws.cell(r, col_label).value or "").strip()
            if lbl == "名稱":
                name = str(ws.cell(r, col_val).value or "").strip()
                handle = str(ws.cell(r + 1, col_val).value or "").strip() if r + 1 <= ws.max_row else ""
                url = str(ws.cell(r + 2, col_val).value or "").strip() if r + 2 <= ws.max_row else ""
                last_saved = str(ws.cell(r + 3, col_val).value or "").strip() if r + 3 <= ws.max_row else ""
                h = normalize_handle(handle, url)
                if h and h.lower() not in seen:
                    seen.add(h.lower())
                    parsed.append({
                        "id": h.lower(),
                        "name": name or h,
                        "handle": h,
                        "url": url or f"https://x.com/{h}",
                        "last_saved": last_saved or "尚未開始",
                        "target_dir": default_target_dir,
                        "avatar": "",
                        "banner": "",
                        "status": "check",
                        "status_note": "從 Excel 匯入，尚未檢查",
                        "checked_at": "",
                        "probed_url": "",
                        "last_photo_updated": "尚未更新",
                    })
                r += 4
            else:
                r += 1
    return parsed


def _probe_url(url: str, timeout: float = 8.0):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": TWITTER_UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            code = resp.getcode()
            final_url = resp.geturl()
            body = resp.read(200_000).decode("utf-8", errors="ignore")
            return code, final_url, body, ""
    except urllib.error.HTTPError as e:
        body = ""
        try:
            body = e.read(80_000).decode("utf-8", errors="ignore")
        except Exception:
            pass
        return e.code, e.geturl() or url, body, str(e)
    except Exception as e:  # noqa: BLE001
        return 0, url, "", str(e)


def _classify_x_response(code: int, body: str, err: str) -> tuple[str, str]:
    low = (body or "").lower()
    if (
        code == 404
        or "this account doesn’t exist" in low
        or "this account doesn't exist" in low
        or "account suspended" in low
    ):
        return "dead", f"疑似失效（HTTP {code or 'ERR'}）"
    if code in (200, 301, 302):
        if "automations" in low and "suspended" in low:
            return "dead", "疑似停權"
        return "alive", f"可連線（HTTP {code}）"
    if code in (403, 429, 401):
        return "check", f"被擋／需登入（HTTP {code}），可能仍活著"
    return "check", err or f"無法判定（HTTP {code or 'ERR'}）"


def _extract_meta(html_text: str):
    def pick(pattern):
        m = re.search(pattern, html_text or "", re.I)
        return html_lib.unescape(m.group(1)).strip() if m else ""

    title = (
        pick(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']')
        or pick(r"<title[^>]*>([^<]+)</title>")
    )
    desc = (
        pick(r'<meta[^>]+property=["\']og:description["\'][^>]+content=["\']([^"\']+)["\']')
        or pick(r'<meta[^>]+name=["\']description["\'][^>]+content=["\']([^"\']+)["\']')
    )
    image = (
        pick(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']')
        or pick(r'<meta[^>]+name=["\']twitter:image["\'][^>]+content=["\']([^"\']+)["\']')
    )
    return title, desc, image


def _resolve_gallery_dl_runner(data_root: Path) -> list[str]:
    candidates = [
        data_root / "TwitterDownloader" / "gallery-dl.exe",
        HERE / "TwitterDownloader" / "gallery-dl.exe",
    ]
    for exe in candidates:
        if exe.is_file():
            return [str(exe)]
    which_exe = shutil.which("gallery-dl")
    if which_exe:
        return [which_exe]
    return [sys.executable, "-m", "gallery_dl"]


def _resolve_downloader_files(data_root: Path):
    config_candidates = [
        data_root / "Web Tool" / "config.json",
        HERE / "Web Tool" / "config.json",
        data_root / "config.json",
        HERE / "config.json",
        data_root / "TwitterDownloader" / "config.json",
        HERE / "TwitterDownloader" / "config.json",
    ]
    cookies_candidates = [
        data_root / "Web Tool" / "x.com_cookies.txt",
        HERE / "Web Tool" / "x.com_cookies.txt",
        data_root / "x.com_cookies.txt",
        HERE / "x.com_cookies.txt",
        data_root / "TwitterDownloader" / "x.com_cookies.txt",
        HERE / "TwitterDownloader" / "x.com_cookies.txt",
    ]
    config_path = next((p for p in config_candidates if p.is_file()), None)
    cookies_path = next((p for p in cookies_candidates if p.is_file()), None)
    return config_path, cookies_path


def _format_sleep_range(raw) -> str:
    if isinstance(raw, (list, tuple)) and len(raw) >= 2:
        return f"{raw[0]}～{raw[1]} 秒"
    if isinstance(raw, (int, float)):
        return f"{raw} 秒"
    text = str(raw or "").strip()
    if not text:
        return ""
    m = re.match(r"^\[?\s*([0-9.]+)\s*[,\-~～]\s*([0-9.]+)\s*\]?$", text)
    if m:
        return f"{m.group(1)}～{m.group(2)} 秒"
    return text if text.endswith("秒") else f"{text} 秒"


def _read_twitter_sleep_label(config_path: Path | None) -> str:
    fallback = "0.2～0.6 秒"
    if config_path is None or not config_path.is_file():
        return fallback
    try:
        cfg = json.loads(config_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return fallback

    extractor = cfg.get("extractor") if isinstance(cfg, dict) else None
    twitter_cfg = extractor.get("twitter") if isinstance(extractor, dict) else None
    if not isinstance(twitter_cfg, dict):
        return fallback

    for key in ("sleep-request", "sleep"):
        label = _format_sleep_range(twitter_cfg.get(key))
        if label:
            return label
    return fallback


def _extract_tweet_id_from_url(url: str) -> int | None:
    m = re.search(r"/status/(\d+)", str(url or ""))
    return int(m.group(1)) if m else None


def _extract_tweet_id_from_name(name: str) -> int | None:
    cleaned = str(name or "").strip().lstrip("#").strip()
    m = re.match(r"^(\d+)", Path(cleaned).name)
    return int(m.group(1)) if m else None


def _load_tweet_map(picture_dir: Path, handle: str) -> dict:
    p = picture_dir / TWEET_MAP_FILE_NAME
    if p.is_file():
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(data, dict) and isinstance(data.get("items"), dict):
                return data
        except (OSError, ValueError):
            pass
    return {
        "handle": handle,
        "updated_at": _now_str(),
        "items": {},
    }


def _update_tweet_map(picture_dir: Path, handle: str, changed_files: list[Path]) -> Path:
    data = _load_tweet_map(picture_dir, handle)
    items = data["items"]
    now = _now_str()

    for path in sorted(changed_files, key=_tweet_sort_key):
        tid = _extract_tweet_id_from_name(path.name)
        if tid is None:
            continue
        key = str(tid)
        entry = items.setdefault(key, {
            "url": f"https://x.com/{handle}/status/{key}",
            "files": [],
        })
        entry["url"] = f"https://x.com/{handle}/status/{key}"
        files = entry.setdefault("files", [])
        if path.name not in files:
            files.append(path.name)

    data["handle"] = handle
    data["updated_at"] = now
    out_path = picture_dir / TWEET_MAP_FILE_NAME
    atomic_write_json(out_path, data, indent=2)
    return out_path


def get_twitter_download_status(data_root: Path | None = None) -> dict:
    with DOWNLOAD_JOBS_LOCK:
        jobs = [dict(v) for v in DOWNLOAD_JOBS.values()]
    running = [j for j in jobs if j.get("status") == "running"]
    queued = [j for j in jobs if j.get("status") == "queued"]
    running.sort(key=lambda x: x.get("run_id", ""))
    queued.sort(key=lambda x: x.get("run_id", ""))
    active = running + queued
    if data_root is not None:
        return get_twitter_download_status_with_history(data_root, active)
    jobs.sort(key=lambda x: x.get("updated_at", ""), reverse=True)
    return {
        "ok": True,
        "active": active,
        "jobs": jobs[:20],
    }


def _set_download_job(key: str, data_root: Path | None = None, **patch):
    now = _now_str()
    with DOWNLOAD_JOBS_LOCK:
        cur = DOWNLOAD_JOBS.get(key, {"handle": key, "status": "idle"})
        cur.update(patch)
        cur["updated_at"] = now
        DOWNLOAD_JOBS[key] = cur
        snapshot = dict(cur)
    if data_root is not None:
        record_download_job(data_root, snapshot)
    return snapshot


def _refresh_queued_messages_locked() -> list[tuple[Path, dict]]:
    updates: list[tuple[Path, dict]] = []
    for idx, (q_root, _q_target, _q_id, q_handle, q_run_id) in enumerate(DOWNLOAD_QUEUE):
        qk = q_handle.lower()
        cur = DOWNLOAD_JOBS.get(qk)
        if cur and cur.get("run_id") == q_run_id and cur.get("status") == "queued":
            ahead = idx + 1
            cur["queue_pos"] = ahead
            cur["message"] = f"排隊中（前面還有 {ahead} 個任務）…"
            cur["updated_at"] = _now_str()
            updates.append((q_root, dict(cur)))
    return updates


def _download_queue_worker() -> None:
    global DOWNLOAD_WORKER_RUNNING
    while True:
        with DOWNLOAD_JOBS_LOCK:
            if not DOWNLOAD_QUEUE:
                DOWNLOAD_WORKER_RUNNING = False
                return
            q_root, q_default_target, q_target_id, q_handle, q_run_id = DOWNLOAD_QUEUE.pop(0)
            q_key = q_handle.lower()
            cur = DOWNLOAD_JOBS.get(q_key)
            sleep_label = (cur or {}).get("sleep_label") or "0.2～0.6 秒"
            now = _now_str()
            if cur and cur.get("run_id") == q_run_id:
                cur["status"] = "running"
                cur["queue_pos"] = 0
                cur["started_at"] = now
                cur["updated_at"] = now
                cur["message"] = f"正在下載 @{q_handle} 的照片與影片（間隔 {sleep_label}）…"
                start_snapshot = dict(cur)
            else:
                start_snapshot = None
            queued_updates = _refresh_queued_messages_locked()

        if start_snapshot is not None:
            record_download_job(q_root, start_snapshot)
        for upd_root, upd_job in queued_updates:
            record_download_job(upd_root, upd_job)

        try:
            res = handle_download_media(q_root, q_default_target, {"id": q_target_id, "handle": q_handle})
            photo_count = int(res.get("photo_count") or 0)
            video_count = int(res.get("video_count") or 0)
            media_summary = (
                f"{photo_count} 張照片、{video_count} 部影片"
                if video_count > 0
                else f"{photo_count} 張照片"
            )
            stopped_info = "，已追平上次紀錄" if res.get("stopped_at_last_saved") else ""
            saved_info = f"，最後儲存：{res.get('last_saved')}" if res.get("last_saved") else ""
            _set_download_job(
                q_key,
                data_root=q_root,
                run_id=q_run_id,
                status="done",
                queue_pos=0,
                photo_count=photo_count,
                video_count=video_count,
                stopped_at_last_saved=bool(res.get("stopped_at_last_saved")),
                last_saved=res.get("last_saved") or "",
                picture_dir=res.get("picture_dir") or "",
                message=f"已完成 @{q_handle} 下載（{media_summary}）{stopped_info}{saved_info}。",
                error="",
            )
        except TagError as e:
            _set_download_job(q_key, data_root=q_root, run_id=q_run_id, status="error", queue_pos=0, message=str(e), error=str(e))
        except Exception as e:  # noqa: BLE001
            msg = f"下載 @{q_handle} 失敗：{e}"
            _set_download_job(q_key, data_root=q_root, run_id=q_run_id, status="error", queue_pos=0, message=msg, error=msg)
        finally:
            snapshot = None
            with DOWNLOAD_JOBS_LOCK:
                cur = DOWNLOAD_JOBS.get(q_key)
                if cur and cur.get("run_id") == q_run_id and cur.get("status") == "running":
                    cur["status"] = "error"
                    cur["queue_pos"] = 0
                    cur["error"] = cur.get("error") or "下載程序已中斷"
                    cur["message"] = cur.get("message") or "下載程序已中斷"
                    cur["updated_at"] = _now_str()
                    snapshot = dict(cur)
            if snapshot is not None:
                record_download_job(q_root, snapshot)


def start_download_media_job(data_root: Path, default_target_dir: str, body: dict) -> dict:
    global DOWNLOAD_WORKER_RUNNING
    target_id = str(body.get("id") or "").strip().lower()
    raw_handle = str(body.get("handle") or "").strip()
    with TWITTER_LOCK:
        accounts = load_twitter_records(data_root, default_target_dir)
    acc = next(
        (x for x in accounts if x["id"] == target_id or x["handle"].lower() == raw_handle.lstrip("@").lower()),
        None,
    )
    handle = normalize_handle(raw_handle or (acc["handle"] if acc else ""), acc["url"] if acc else "")
    if not handle:
        raise TagError(400, "缺少要下載的作者 ID")

    key = handle.lower()
    config_path, _ = _resolve_downloader_files(data_root)
    sleep_label = _read_twitter_sleep_label(config_path)
    run_id = f"{key}-{int(time.time() * 1000)}"
    start_worker = False
    with DOWNLOAD_JOBS_LOCK:
        cur = DOWNLOAD_JOBS.get(key)
        if cur and cur.get("status") in ("running", "queued"):
            return {
                "ok": True,
                "already_running": True,
                "queued": cur.get("status") == "queued",
                "job": dict(cur),
            }
        is_busy = DOWNLOAD_WORKER_RUNNING or any(j.get("status") == "running" for j in DOWNLOAD_JOBS.values())
        ahead = (len(DOWNLOAD_QUEUE) + 1) if is_busy else 0
        status = "queued" if is_busy else "running"
        msg = (
            f"排隊中（前面還有 {ahead} 個任務）…"
            if is_busy
            else f"正在下載 @{handle} 的照片與影片（間隔 {sleep_label}）…"
        )
        job = {
            "id": target_id or key,
            "run_id": run_id,
            "handle": handle,
            "name": (acc["name"] if acc else handle),
            "status": status,
            "queue_pos": ahead,
            "sleep_label": sleep_label,
            "started_at": _now_str(),
            "updated_at": _now_str(),
            "message": msg,
            "photo_count": 0,
            "video_count": 0,
            "stopped_at_last_saved": False,
            "last_saved": acc["last_saved"] if acc else "尚未開始",
            "picture_dir": f"{TWITTER_PICTURE_DIR_NAME}/{_safe_handle_folder_name(handle)}",
            "error": "",
        }
        DOWNLOAD_JOBS[key] = job
        DOWNLOAD_QUEUE.append((data_root, default_target_dir, target_id, handle, run_id))
        if not DOWNLOAD_WORKER_RUNNING:
            DOWNLOAD_WORKER_RUNNING = True
            start_worker = True

    record_download_job(data_root, job)
    if start_worker:
        threading.Thread(target=_download_queue_worker, daemon=True, name="tw-dl-queue").start()
    return {"ok": True, "already_running": False, "queued": (status == "queued"), "job": dict(job)}

def get_twitter_payload(data_root: Path, default_target_dir: str):
    with TWITTER_LOCK:
        accounts = load_twitter_records(data_root, default_target_dir)
    has_xlsx = (data_root / TWITTER_XLSX_NAME).is_file() or (HERE / TWITTER_XLSX_NAME).is_file()
    config_path, _ = _resolve_downloader_files(data_root)
    return {
        "accounts": accounts,
        "file": TWITTER_FILE_NAME,
        "target_dir": default_target_dir,
        "has_xlsx": has_xlsx,
        "sleep_label": _read_twitter_sleep_label(config_path),
    }


def resolve_twitter_media(data_root: Path, fname: str):
    media_dir = (data_root / TWITTER_MEDIA_DIR_NAME).resolve()
    p = (media_dir / fname).resolve()
    try:
        p.relative_to(media_dir)
    except ValueError:
        return None
    if not p.is_file() or p.suffix.lower() not in TWITTER_MEDIA_EXTS:
        return None
    return p


def _snapshot_media_files(folder: Path) -> dict[Path, tuple[int, int]]:
    snap: dict[Path, tuple[int, int]] = {}
    if not folder.is_dir():
        return snap
    stack = [str(folder)]
    while stack:
        cur = stack.pop()
        try:
            it = os.scandir(cur)
        except OSError:
            continue
        with it:
            for e in it:
                if e.name.startswith("."):
                    continue
                try:
                    if e.is_dir(follow_symlinks=False):
                        stack.append(e.path)
                    elif e.is_file() and os.path.splitext(e.name)[1].lower() in DOWNLOAD_MEDIA_EXTS:
                        st = e.stat()
                        snap[Path(e.path)] = (st.st_mtime_ns, st.st_size)
                except OSError:
                    continue
    return snap


def _tweet_sort_key(path: Path):
    m = re.match(r"^(\d+)(?:_.*)?_(\d+)\.[^.]+$", path.name)
    if m:
        return (0, int(m.group(1)), int(m.group(2)), natural_key(path.name))
    m_id = re.match(r"^(\d+)", path.name)
    if m_id:
        return (1, int(m_id.group(1)), 0, natural_key(path.name))
    return (2, 0, 0, natural_key(path.name))


def _collect_changed_files(folder: Path, before_snap: dict[Path, tuple[int, int]]) -> list[Path]:
    after_snap = _snapshot_media_files(folder)
    return [
        p for p, sig in after_snap.items()
        if p not in before_snap or before_snap[p] != sig
    ]


def _reverse_downloaded_mtimes(changed_files: list[Path]) -> int:
    if not changed_files:
        return 0

    ordered_files = sorted(changed_files, key=_tweet_sort_key)
    now_ts = time.time()
    n = len(ordered_files)
    step = 1.0
    start_ts = now_ts - (n - 1) * step

    for idx, path in enumerate(ordered_files):
        ts = start_ts + idx * step
        os.utime(path, (ts, ts))

    return n


def handle_download_media(data_root: Path, default_target_dir: str, body: dict):
    target_id = str(body.get("id") or "").strip().lower()
    raw_handle = str(body.get("handle") or "").strip()

    with TWITTER_LOCK:
        accounts = load_twitter_records(data_root, default_target_dir)

    acc = next(
        (x for x in accounts if x["id"] == target_id or x["handle"].lower() == raw_handle.lstrip("@").lower()),
        None,
    )
    handle = normalize_handle(raw_handle or (acc["handle"] if acc else ""), acc["url"] if acc else "")
    if not handle:
        raise TagError(400, "缺少要下載的作者 ID")

    config_path, cookies_path = _resolve_downloader_files(data_root)
    if config_path is None:
        raise TagError(400, f"找不到 config.json（root={data_root}）")
    if cookies_path is None:
        raise TagError(400, f"找不到 x.com_cookies.txt（root={data_root}）")

    sleep_label = _read_twitter_sleep_label(config_path)
    picture_dir = ensure_twitter_picture_dir(data_root, handle)
    runner = _resolve_gallery_dl_runner(data_root)

    cmd = [
        *runner,
        "--config",
        str(config_path),
        "-o",
        f"extractor.twitter.cookies={cookies_path}",
        "-o",
        "extractor.twitter.sleep-request=[0.2,0.6]",
        "-o",
        "extractor.twitter.sleep=[0.2,0.6]",
        "-d",
        str(picture_dir),
        f"https://x.com/{handle}/media",
    ]

    stop_tweet_id = _extract_tweet_id_from_url(acc["last_saved"] if acc else "")
    max_seen_id: int | None = None
    stopped_early = False
    output_lines: list[str] = []

    before_snap = _snapshot_media_files(picture_dir)
    proc = subprocess.Popen(
        cmd,
        cwd=str(config_path.parent),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )

    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            text = line.strip()
            if not text:
                continue
            output_lines.append(text)
            if len(output_lines) > 50:
                output_lines.pop(0)

            tid = _extract_tweet_id_from_name(text)
            if tid is not None:
                if max_seen_id is None or tid > max_seen_id:
                    max_seen_id = tid
                if stop_tweet_id is not None and tid == stop_tweet_id:
                    stopped_early = True
                    proc.terminate()
                    break
        proc.wait(timeout=15)
    except subprocess.TimeoutExpired as e:
        proc.kill()
        raise TagError(504, "下載逾時，請改用命令列分批下載") from e
    finally:
        if proc.poll() is None:
            proc.kill()

    if proc.returncode != 0 and not stopped_early:
        msg = output_lines[-1] if output_lines else f"gallery-dl 結束碼 {proc.returncode}"
        raise TagError(502, f"下載 @{handle} 失敗：{msg}")

    changed_files = _collect_changed_files(picture_dir, before_snap)
    photo_count = sum(1 for p in changed_files if p.suffix.lower() in PHOTO_MEDIA_EXTS)
    video_count = sum(1 for p in changed_files if p.suffix.lower() in VIDEO_MEDIA_EXTS)

    for p in changed_files:
        tid = _extract_tweet_id_from_name(p.name)
        if tid is not None and (max_seen_id is None or tid > max_seen_id):
            max_seen_id = tid

    _update_tweet_map(picture_dir, handle, changed_files)

    latest_tweet_url = f"https://x.com/{handle}/status/{max_seen_id}" if max_seen_id else ""
    reversed_count = _reverse_downloaded_mtimes(changed_files)
    try:
        make_thumb.cache_clear()
    except Exception:  # noqa: BLE001
        pass

    now = _now_str()
    has_new_media = len(changed_files) > 0
    saved_last_saved = acc["last_saved"] if acc else "尚未開始"
    with TWITTER_LOCK:
        latest = load_twitter_records(data_root, default_target_dir)
        matched = False
        for x in latest:
            if x["id"] == handle.lower() or x["handle"].lower() == handle.lower():
                if latest_tweet_url:
                    x["last_saved"] = latest_tweet_url
                saved_last_saved = x["last_saved"]
                if has_new_media:
                    x["last_photo_updated"] = now
                matched = True
        if not matched:
            saved_last_saved = latest_tweet_url or (acc["last_saved"] if acc else "尚未開始")
            latest.append({
                "id": handle.lower(),
                "name": acc["name"] if acc else handle,
                "handle": handle,
                "url": f"https://x.com/{handle}",
                "last_saved": saved_last_saved,
                "target_dir": default_target_dir,
                "avatar": acc["avatar"] if acc else "",
                "banner": acc["banner"] if acc else "",
                "status": acc["status"] if acc else "check",
                "status_note": acc["status_note"] if acc else "",
                "checked_at": acc["checked_at"] if acc else "",
                "probed_url": acc["probed_url"] if acc else "",
                "last_photo_updated": now if has_new_media else "尚未更新",
            })
        latest.sort(key=lambda x: natural_key(x["name"]))
        save_twitter_records(data_root, latest)

    return {
        "ok": True,
        "handle": handle,
        "picture_dir": f"{TWITTER_PICTURE_DIR_NAME}/{picture_dir.name}",
        "tweet_map_file": f"{TWITTER_PICTURE_DIR_NAME}/{picture_dir.name}/{TWEET_MAP_FILE_NAME}",
        "photo_count": photo_count,
        "video_count": video_count,
        "reversed_count": reversed_count,
        "stopped_at_last_saved": stopped_early,
        "sleep_label": sleep_label,
        "last_saved": saved_last_saved,
        "last_photo_updated": now if has_new_media else (acc["last_photo_updated"] if acc else "尚未更新"),
        "accounts": latest,
    }


def handle_upsert(data_root: Path, default_target_dir: str, body: dict):
    name = clean_tag(str(body.get("name") or ""))
    handle = normalize_handle(str(body.get("handle") or ""), str(body.get("url") or ""))
    last_saved = str(body.get("last_saved") or "尚未開始").strip() or "尚未開始"
    if not handle:
        raise TagError(400, "請填寫 ID")
    url = f"https://x.com/{handle}"
    rec_id = handle.lower()
    with TWITTER_LOCK:
        accounts = load_twitter_records(data_root, default_target_dir)
        idx = next((i for i, x in enumerate(accounts) if x["id"] == rec_id), None)
        is_new = idx is None
        prev = accounts[idx] if idx is not None else {}
        target_dir = clean_tag(str(body.get("target_dir") or prev.get("target_dir") or default_target_dir)) or default_target_dir

        prev_photo_updated = str(prev.get("last_photo_updated") or "尚未更新").strip() or "尚未更新"
        last_photo_updated = "尚未更新" if is_new else prev_photo_updated

        rec = {
            "id": rec_id,
            "name": name or handle,
            "handle": handle,
            "url": url,
            "last_saved": last_saved,
            "target_dir": target_dir,
            "avatar": prev.get("avatar", ""),
            "banner": prev.get("banner", ""),
            "status": prev.get("status", "check"),
            "status_note": prev.get("status_note", ""),
            "checked_at": prev.get("checked_at", ""),
            "probed_url": prev.get("probed_url", ""),
            "last_photo_updated": last_photo_updated,
        }
        if is_new:
            accounts.append(rec)
        else:
            accounts[idx] = rec
        accounts.sort(key=lambda x: natural_key(x["name"]))
        picture_dir = ensure_twitter_picture_dir(data_root, handle)
        save_twitter_records(data_root, accounts)
    return {
        "ok": True,
        "accounts": accounts,
        "file": TWITTER_FILE_NAME,
        "picture_dir": f"{TWITTER_PICTURE_DIR_NAME}/{picture_dir.name}",
    }


def handle_delete(data_root: Path, default_target_dir: str, body: dict):
    target = str(body.get("id") or "").strip().lower()
    if not target:
        raise TagError(400, "缺少要刪除的帳號 ID")
    with TWITTER_LOCK:
        accounts = [x for x in load_twitter_records(data_root, default_target_dir) if x["id"] != target]
        save_twitter_records(data_root, accounts)
    return {"ok": True, "accounts": accounts, "file": TWITTER_FILE_NAME}


def handle_import_xlsx(data_root: Path, default_target_dir: str):
    candidates = [data_root / TWITTER_XLSX_NAME, HERE / TWITTER_XLSX_NAME]
    xlsx_path = next((p for p in candidates if p.is_file()), None)
    if xlsx_path is None:
        raise TagError(404, f"找不到 {TWITTER_XLSX_NAME}")
    imported = parse_twitter_xlsx(xlsx_path, default_target_dir)
    with TWITTER_LOCK:
        accounts = load_twitter_records(data_root, default_target_dir)
        by_id = {x["id"]: x for x in accounts}
        for rec in imported:
            ensure_twitter_picture_dir(data_root, rec["handle"])
            old = by_id.get(rec["id"])
            if old:
                rec["avatar"] = old.get("avatar") or rec["avatar"]
                rec["banner"] = old.get("banner") or rec["banner"]
                rec["target_dir"] = old.get("target_dir") or rec["target_dir"]
                rec["last_photo_updated"] = old.get("last_photo_updated") or rec["last_photo_updated"]
            by_id[rec["id"]] = rec
        merged = sorted(by_id.values(), key=lambda x: natural_key(x["name"]))
        save_twitter_records(data_root, merged)
    return {"ok": True, "imported": len(imported), "accounts": merged, "file": TWITTER_FILE_NAME}


def handle_upload_media(data_root: Path, default_target_dir: str, body: dict):
    handle = normalize_handle(str(body.get("handle") or ""), "")
    kind = str(body.get("kind") or "avatar").strip().lower()
    ext = str(body.get("ext") or "jpg").strip().lower().lstrip(".")
    data_b64 = str(body.get("data_base64") or "")
    if not handle or kind not in ("avatar", "banner"):
        raise TagError(400, "缺少帳號或媒體類型")
    if ext == "jpeg":
        ext = "jpg"
    if f".{ext}" not in TWITTER_MEDIA_EXTS:
        raise TagError(400, "不支援的圖片格式")
    if "," in data_b64:
        data_b64 = data_b64.split(",", 1)[1]
    try:
        raw = base64.b64decode(data_b64, validate=True)
    except Exception as e:
        raise TagError(400, f"圖片解碼失敗：{e}") from e
    if not raw or len(raw) > 4_000_000:
        raise TagError(400, "圖片大小需在 4MB 以內")

    media_dir = data_root / TWITTER_MEDIA_DIR_NAME
    media_dir.mkdir(parents=True, exist_ok=True)
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", handle.lower())
    fname = f"{safe_id}_{kind}.{ext}"
    tmp = media_dir / (fname + ".tmp")
    with open(tmp, "wb") as f:
        f.write(raw)
    os.replace(tmp, media_dir / fname)

    rel_url = f"/api/twitter/media/{fname}"
    with TWITTER_LOCK:
        accounts = load_twitter_records(data_root, default_target_dir)
        for acc in accounts:
            if acc["id"] == handle.lower():
                acc[kind] = rel_url
        save_twitter_records(data_root, accounts)
    return {"ok": True, "url": rel_url, "accounts": accounts}


def handle_check(data_root: Path, default_target_dir: str, body: dict):
    target_id = str(body.get("id") or "").strip().lower()
    now = _now_str()
    with TWITTER_LOCK:
        accounts = load_twitter_records(data_root, default_target_dir)

    def check_one(acc):
        probe_target = acc["last_saved"] if re.match(r"^https?://", acc.get("last_saved", "")) else acc["url"]
        code, final_url, html_text, err = _probe_url(probe_target)
        state, note = _classify_x_response(code, html_text, err)
        if state == "dead" and probe_target != acc["url"]:
            h_code, _, h_html, h_err = _probe_url(acc["url"])
            h_state, h_note = _classify_x_response(h_code, h_html, h_err)
            if h_state != "dead":
                state, note = "check", f"推文可能已刪，但主頁{h_note}"
        acc["status"] = state
        acc["status_note"] = note
        acc["checked_at"] = now
        acc["probed_url"] = final_url
        return acc

    targets = [a for a in accounts if not target_id or a["id"] == target_id]
    if target_id and not targets:
        raise TagError(404, "找不到指定的帳號")
    if len(targets) <= 1:
        for a in targets:
            check_one(a)
    else:
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=min(8, len(targets))) as pool:
            list(pool.map(check_one, targets))

    with TWITTER_LOCK:
        latest = {x["id"]: x for x in load_twitter_records(data_root, default_target_dir)}
        for a in targets:
            if a["id"] in latest:
                latest[a["id"]].update({
                    "status": a["status"],
                    "status_note": a["status_note"],
                    "checked_at": a["checked_at"],
                    "probed_url": a["probed_url"],
                })
        merged = sorted(latest.values(), key=lambda x: natural_key(x["name"]))
        save_twitter_records(data_root, merged)
    return {"ok": True, "accounts": merged, "file": TWITTER_FILE_NAME}


def handle_preview(data_root: Path, default_target_dir: str, body: dict):
    target_id = str(body.get("id") or "").strip().lower()
    raw_url = str(body.get("url") or "").strip()
    acc = None
    if target_id:
        with TWITTER_LOCK:
            accounts = load_twitter_records(data_root, default_target_dir)
        acc = next((x for x in accounts if x["id"] == target_id), None)
    probe_url = raw_url or (
        acc["last_saved"] if acc and re.match(r"^https?://", acc.get("last_saved", "")) else (acc["url"] if acc else "")
    )
    if not re.match(r"^https?://", probe_url):
        raise TagError(400, "沒有可預覽的網址")

    code, final_url, html_text, err = _probe_url(probe_url)
    state, note = _classify_x_response(code, html_text, err)
    title, desc, image = _extract_meta(html_text)
    return {
        "ok": True,
        "url": probe_url,
        "final_url": final_url,
        "status": state,
        "status_note": note,
        "title": title or (acc["name"] if acc else final_url),
        "description": desc or "X / Twitter 未提供公開摘要（可能需要登入或前端渲染）。",
        "image": image if re.match(r"^https?://", image) else "",
        "error": err,
    }


def handle_fetch_media(data_root: Path, default_target_dir: str, body: dict):
    target_id = str(body.get("id") or "").strip().lower()
    kind = str(body.get("kind") or "auto").strip().lower()
    if kind not in ("avatar", "banner", "auto"):
        kind = "auto"
    if not target_id:
        raise TagError(400, "缺少帳號 ID")
    with TWITTER_LOCK:
        accounts = load_twitter_records(data_root, default_target_dir)
    acc = next((x for x in accounts if x["id"] == target_id), None)
    if not acc:
        raise TagError(404, "找不到指定的帳號")

    probe_target = acc["last_saved"] if re.match(r"^https?://", acc.get("last_saved", "")) else acc["url"]
    code, _, html_text, err = _probe_url(probe_target)
    _, _, img_url = _extract_meta(html_text)
    if not img_url or not re.match(r"^https?://", img_url):
        raise TagError(400, f"無法從鏈結直接抓到公開圖片（{err or f'HTTP {code}'}）。X 通常會擋伺服器抓圖，建議改用「換頭像／換橫幅」保留本機快取。")

    req = urllib.request.Request(img_url, headers={"User-Agent": TWITTER_UA})
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            raw = resp.read(4_000_000)
            ctype = (resp.headers.get("Content-Type") or "").lower()
    except Exception as e:  # noqa: BLE001
        raise TagError(400, f"下載抓到的圖片失敗：{e}") from e

    ext = "png" if "png" in ctype else ("webp" if "webp" in ctype else "jpg")
    media_dir = data_root / TWITTER_MEDIA_DIR_NAME
    media_dir.mkdir(parents=True, exist_ok=True)
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", acc["handle"].lower())
    target_kinds = ("avatar", "banner") if kind == "auto" else (kind,)
    saved_urls = {}
    for k in target_kinds:
        fname = f"{safe_id}_{k}_fetched.{ext}"
        tmp = media_dir / (fname + ".tmp")
        with open(tmp, "wb") as f:
            f.write(raw)
        os.replace(tmp, media_dir / fname)
        saved_urls[k] = f"/api/twitter/media/{fname}"

    now = _now_str()
    with TWITTER_LOCK:
        latest = load_twitter_records(data_root, default_target_dir)
        for x in latest:
            if x["id"] == acc["id"]:
                for k, u in saved_urls.items():
                    x[k] = u
                x["status"] = "alive"
                x["status_note"] = "已從鏈結抓到圖片"
                x["checked_at"] = now
        save_twitter_records(data_root, latest)
    return {"ok": True, "urls": saved_urls, "accounts": latest}