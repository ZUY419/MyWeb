"""
MyWeb 本機輕量伺服器 (純 Python 標準函式庫，無需額外安裝套件)

啟動方式：
    python Code/server.py
    python Code/server.py --host 0.0.0.0 --port 8765   # 開放區網/手機連線
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import mimetypes
import re
import shutil
import subprocess
import threading
import time
from collections import deque
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Optional
from urllib.parse import parse_qs, unquote, urlparse

CODE_DIR = Path(__file__).resolve().parent
WEB_DIR = CODE_DIR / "Web"
DOWNLOADER_FILE = CODE_DIR / "Tool" / "Twitter" / "twitter media downloader.py"
BASE_DIR = CODE_DIR.parent
PICTURE_DIR = BASE_DIR / "Data" / "Picture Data"
TRASH_DIR = PICTURE_DIR / "_Trash"
TAGS_FILE = BASE_DIR / "Data" / "Tags" / "tags.json"
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"}
VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v", ".mkv"}


def load_tags_map() -> dict:
    if not TAGS_FILE.exists():
        return {}
    try:
        data = json.loads(TAGS_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_tags_map(tags_map: dict) -> None:
    TAGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    TAGS_FILE.write_text(json.dumps(tags_map, ensure_ascii=False, indent=2), encoding="utf-8")


def resolve_safe_media_path(rel_path: str) -> Optional[Path]:
    raw = (rel_path or "").replace("\\", "/").strip().lstrip("/")
    if not raw:
        return None
    base_resolved = PICTURE_DIR.resolve()
    target = (PICTURE_DIR / raw).resolve()
    try:
        target.relative_to(base_resolved)
    except ValueError:
        return None
    if not target.is_file():
        return None
    return target


def scan_album_items() -> dict:
    PICTURE_DIR.mkdir(parents=True, exist_ok=True)
    tags_map = load_tags_map()
    items = []
    folders = set()
    all_tags = set()

    for p in PICTURE_DIR.rglob("*"):
        if not p.is_file():
            continue
        # 略過垃圾桶與隱藏檔
        try:
            rel = p.relative_to(PICTURE_DIR)
        except ValueError:
            continue
        if rel.parts and rel.parts[0] == "_Trash":
            continue
        if any(part.startswith(".") for part in rel.parts):
            continue

        ext = p.suffix.lower()
        if ext in IMAGE_EXTS:
            mtype = "image"
        elif ext in VIDEO_EXTS:
            mtype = "video"
        else:
            continue

        rel_posix = rel.as_posix()
        folder = rel.parent.as_posix() if rel.parent.as_posix() != "." else "根目錄"
        folders.add(folder)

        stat = p.stat()
        file_tags = tags_map.get(rel_posix, [])
        if not isinstance(file_tags, list):
            file_tags = []
        clean_tags = [str(t).strip() for t in file_tags if str(t).strip()]
        for t in clean_tags:
            all_tags.add(t)

        items.append({
            "path": rel_posix,
            "name": p.name,
            "folder": folder,
            "ext": ext,
            "type": mtype,
            "size": stat.st_size,
            "mtime": stat.st_mtime,
            "tags": clean_tags,
        })

    items.sort(key=lambda x: x["mtime"], reverse=True)
    return {
        "items": items,
        "folders": sorted(folders),
        "all_tags": sorted(all_tags),
        "picture_dir": str(PICTURE_DIR),
        "tags_file": str(TAGS_FILE),
    }


def load_twitter_module():
    spec = importlib.util.spec_from_file_location("twitter_media_downloader", DOWNLOADER_FILE)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"無法載入下載器模組：{DOWNLOADER_FILE}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


TWITTER_MOD = load_twitter_module()


class DownloadState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.running = False
        self.target = ""
        self.started_at: Optional[float] = None
        self.finished_at: Optional[float] = None
        self.return_code: Optional[int] = None
        self.cancelled = False
        self.process: Optional[subprocess.Popen] = None
        self.logs: deque[str] = deque(maxlen=250)
        self.downloaded_files: deque[dict] = deque(maxlen=200)
        self.downloaded_seen: set[str] = set()
        self.active_handle: str = ""

    def add_log(self, line: str) -> None:
        ts = time.strftime("%H:%M:%S")
        with self.lock:
            self.logs.append(f"[{ts}] {line}")
        # 若 gallery-dl 印出的是本機 Data/Picture Data 內的已下載檔案路徑，加入可點擊清單
        clean_line = (line or "").strip().lstrip("#").strip()
        if not clean_line or clean_line.startswith("["):
            return
        try:
            cand = Path(clean_line)
            if cand.suffix.lower() in (IMAGE_EXTS | VIDEO_EXTS):
                resolved = cand.resolve()
                base_res = PICTURE_DIR.resolve()
                rel = resolved.relative_to(base_res).as_posix()
                with self.lock:
                    if rel not in self.downloaded_seen:
                        self.downloaded_seen.add(rel)
                        self.downloaded_files.appendleft({
                            "path": rel,
                            "name": cand.name,
                            "type": "video" if cand.suffix.lower() in VIDEO_EXTS else "image",
                            "time": ts,
                        })
        except Exception:
            pass

    def snapshot(self) -> dict:
        with self.lock:
            return {
                "running": self.running,
                "target": self.target,
                "started_at": self.started_at,
                "finished_at": self.finished_at,
                "return_code": self.return_code,
                "cancelled": self.cancelled,
                "active_handle": self.active_handle,
                "logs": list(self.logs),
                "downloaded_files": list(self.downloaded_files),
            }


STATE = DownloadState()


def start_download_job(
    target: str,
    date_from: str = "",
    date_to: str = "",
    sleep_enabled: bool = True,
) -> tuple[bool, str]:
    with STATE.lock:
        if STATE.running:
            return False, "目前已有下載任務執行中，請等待完成或先取消。"
        STATE.running = True
        STATE.target = target
        STATE.started_at = time.time()
        STATE.finished_at = None
        STATE.return_code = None
        STATE.cancelled = False
        STATE.process = None
        STATE.logs.clear()
        STATE.downloaded_files.clear()
        STATE.downloaded_seen.clear()
        STATE.active_handle = target.lstrip("@").strip().split("/")[0] if not target.startswith("http") else ""

    # 記錄最後下載時間，讓帳號清單依下載順序排列
    try:
        marked = TWITTER_MOD.mark_account_downloaded(target)
        if marked:
            with STATE.lock:
                STATE.active_handle = marked
    except Exception:
        pass

    def worker() -> None:
        try:
            STATE.add_log(f"開始任務：{target}")
            if date_from or date_to:
                STATE.add_log(f"日期區間：{date_from or '不限'} ~ {date_to or '不限'}")

            def on_proc(proc: subprocess.Popen) -> None:
                with STATE.lock:
                    STATE.process = proc

            rc = TWITTER_MOD.run_download(
                target=target,
                date_from=date_from,
                date_to=date_to,
                sleep_enabled=sleep_enabled,
                on_log=STATE.add_log,
                on_process=on_proc,
            )
            with STATE.lock:
                STATE.return_code = rc
                if STATE.cancelled:
                    STATE.logs.append(f"[{time.strftime('%H:%M:%S')}] [已取消] 使用者中止下載任務。")
                elif rc == 0:
                    STATE.logs.append(f"[{time.strftime('%H:%M:%S')}] [完成] 下載任務已結束。")
                else:
                    STATE.logs.append(f"[{time.strftime('%H:%M:%S')}] [失敗] gallery-dl 結束代碼：{rc}")
        except Exception as exc:
            STATE.add_log(f"[錯誤] {exc}")
            with STATE.lock:
                STATE.return_code = -1
        finally:
            with STATE.lock:
                STATE.running = False
                STATE.finished_at = time.time()
                STATE.process = None
                STATE.active_handle = ""

    threading.Thread(target=worker, daemon=True).start()
    return True, "已啟動下載任務。"


def cancel_download_job() -> tuple[bool, str]:
    with STATE.lock:
        if not STATE.running:
            return False, "目前沒有執行中的下載任務。"
        STATE.cancelled = True
        proc = STATE.process
    if proc and proc.poll() is None:
        proc.terminate()
    return True, "已送出取消指令。"


class MyWebHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_DIR), **kwargs)

    def end_headers(self) -> None:
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def log_message(self, format: str, *args) -> None:
        if self.path.startswith("/api/twitter/status") or self.path.startswith("/api/album/media"):
            return
        super().log_message(format, *args)

    def _send_json(self, payload: dict, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8", errors="replace")
        return json.loads(raw) if raw.strip() else {}

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        if path == "/" or path == "":
            self.send_response(302)
            self.send_header("Location", "/index/index.html")
            self.end_headers()
            return

        if path == "/api/twitter/status":
            env = TWITTER_MOD.check_environment()
            job = STATE.snapshot()
            self._send_json({"ok": True, "env": env, "job": job})
            return

        if path == "/api/album/list":
            self._send_json({"ok": True, **scan_album_items()})
            return

        if path == "/api/album/media":
            qs = parse_qs(parsed.query)
            rel_path = (qs.get("path", [""])[0] or "").strip()
            target = resolve_safe_media_path(rel_path)
            if not target:
                self._send_json({"ok": False, "error": "找不到檔案。"}, status=404)
                return

            ctype, _ = mimetypes.guess_type(str(target))
            if not ctype:
                ctype = "application/octet-stream"

            file_size = target.stat().st_size
            range_header = self.headers.get("Range")
            if range_header and range_header.startswith("bytes="):
                try:
                    spec = range_header.replace("bytes=", "").split(",")[0].strip()
                    start_s, end_s = spec.split("-", 1)
                    start = int(start_s) if start_s else 0
                    end = int(end_s) if end_s else file_size - 1
                    end = min(end, file_size - 1)
                    if start > end or start >= file_size:
                        self.send_response(416)
                        self.send_header("Content-Range", f"bytes */{file_size}")
                        self.end_headers()
                        return
                    length = end - start + 1
                    self.send_response(206)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
                    self.send_header("Content-Length", str(length))
                    self.end_headers()
                    with open(target, "rb") as f:
                        f.seek(start)
                        remaining = length
                        while remaining > 0:
                            chunk = f.read(min(65536, remaining))
                            if not chunk:
                                break
                            self.wfile.write(chunk)
                            remaining -= len(chunk)
                    return
                except Exception:
                    pass

            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(file_size))
            self.end_headers()
            with open(target, "rb") as f:
                shutil.copyfileobj(f, self.wfile)
            return

        if path == "/api/twitter/accounts":
            accounts = TWITTER_MOD.load_accounts()
            self._send_json({"ok": True, "accounts": accounts})
            return

        return super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)

        if path == "/api/twitter/download":
            try:
                data = self._read_json()
                target = str(data.get("target", "")).strip()
                date_from = str(data.get("date_from", "")).strip()
                date_to = str(data.get("date_to", "")).strip()
                sleep_enabled = bool(data.get("sleep_enabled", True))
                if not target:
                    self._send_json({"ok": False, "error": "請輸入帳號名稱或貼文網址。"}, status=400)
                    return

                ok, msg = start_download_job(
                    target=target,
                    date_from=date_from,
                    date_to=date_to,
                    sleep_enabled=sleep_enabled,
                )
                self._send_json({"ok": ok, "message": msg}, status=200 if ok else 409)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/twitter/cancel":
            ok, msg = cancel_download_job()
            self._send_json({"ok": ok, "message": msg}, status=200 if ok else 404)
            return

        if path == "/api/twitter/accounts/add":
            try:
                data = self._read_json()
                raw = str(data.get("handles", "")).strip()
                if not raw:
                    self._send_json({"ok": False, "error": "請輸入至少一個帳號名稱。"}, status=400)
                    return
                parts = [p for p in re.split(r"[\s,;，；]+", raw) if p.strip()]
                result = TWITTER_MOD.merge_accounts(parts, source="手動新增")
                self._send_json({"ok": True, **result})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/twitter/accounts/remove":
            try:
                data = self._read_json()
                handle = str(data.get("handle", "")).strip()
                if not handle:
                    self._send_json({"ok": False, "error": "缺少帳號名稱。"}, status=400)
                    return
                accounts = TWITTER_MOD.remove_account(handle)
                self._send_json({"ok": True, "accounts": accounts})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/twitter/accounts/clear":
            try:
                TWITTER_MOD.save_accounts([])
                self._send_json({"ok": True, "accounts": []})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/twitter/list/import":
            try:
                data = self._read_json()
                list_url = str(data.get("list_url", "")).strip()
                if not list_url:
                    self._send_json({"ok": False, "error": "請貼上 X 追蹤清單網址或 List ID。"}, status=400)
                    return
                STATE.add_log(f"開始匯入追蹤清單：{list_url}")
                result = TWITTER_MOD.import_accounts_from_list(list_url, on_log=STATE.add_log)
                STATE.add_log(f"[完成] 掃描 {result['scanned_handles']} 個帳號，新增 {result['added_count']} 個，更新 {result.get('updated_count', 0)} 個。")
                self._send_json({"ok": True, **result})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/album/tags":
            try:
                data = self._read_json()
                rel_path = str(data.get("path", "")).replace("\\", "/").strip().lstrip("/")
                raw_tags = data.get("tags", [])
                if not rel_path:
                    self._send_json({"ok": False, "error": "缺少檔案路徑。"}, status=400)
                    return
                if not resolve_safe_media_path(rel_path):
                    self._send_json({"ok": False, "error": "找不到該檔案。"}, status=404)
                    return
                clean_tags = []
                seen_t = set()
                for t in (raw_tags if isinstance(raw_tags, list) else []):
                    ts = str(t).strip()
                    if ts and ts.lower() not in seen_t:
                        seen_t.add(ts.lower())
                        clean_tags.append(ts)

                tags_map = load_tags_map()
                if clean_tags:
                    tags_map[rel_path] = clean_tags
                else:
                    tags_map.pop(rel_path, None)
                save_tags_map(tags_map)
                all_tags = sorted({str(t).strip() for lst in tags_map.values() if isinstance(lst, list) for t in lst if str(t).strip()})
                self._send_json({"ok": True, "path": rel_path, "tags": clean_tags, "all_tags": all_tags})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/album/delete":
            try:
                data = self._read_json()
                rel_path = str(data.get("path", "")).replace("\\", "/").strip().lstrip("/")
                target = resolve_safe_media_path(rel_path)
                if not target:
                    self._send_json({"ok": False, "error": "找不到該檔案。"}, status=404)
                    return
                dest = TRASH_DIR / rel_path
                dest.parent.mkdir(parents=True, exist_ok=True)
                if dest.exists():
                    stem, suffix = dest.stem, dest.suffix
                    dest = dest.with_name(f"{stem}_{int(time.time())}{suffix}")
                shutil.move(str(target), str(dest))
                tags_map = load_tags_map()
                if rel_path in tags_map:
                    tags_map.pop(rel_path, None)
                    save_tags_map(tags_map)
                self._send_json({"ok": True, "moved_to": str(dest)})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        self._send_json({"ok": False, "error": "找不到指定的 API 路徑。"}, status=404)


def main() -> None:
    mimetypes.add_type("application/javascript", ".js")
    parser = argparse.ArgumentParser(description="啟動 MyWeb 本機伺服器")
    parser.add_argument("--host", default="127.0.0.1", help="監聽位址（預設 127.0.0.1）")
    parser.add_argument("--port", type=int, default=8765, help="監聽連接埠（預設 8765）")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), MyWebHandler)
    print(f"MyWeb 伺服器已啟動：http://{args.host}:{args.port}/index/index.html")
    print("按 Ctrl+C 可停止伺服器。")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n正在關閉伺服器...")
        server.server_close()


if __name__ == "__main__":
    main()
