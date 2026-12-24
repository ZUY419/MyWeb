#!/usr/bin/env python3
"""
圖片合併工具（本機版）— 主啟動程式

執行：
    python start_merger.py
"""
import argparse
import json
import mimetypes
import os
import re
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from API import photos as photos_api
from API import twitter as twitter_api
from API.common import (
    DATA_DIR,
    HERE,
    HTML_FILE,
    Image,
    MIME_FIX,
    PICTURE_DIR,
    PICTURE_DIR_NAME,
    STATIC_TYPES,
    TWITTER_DATA_ROOT,
    TWITTER_TARGET_DIR_NAME,
    TagError,
    WEB_DIR,
    file_mtime,
    is_image,
    make_thumb,
    prune_thumb_cache,
    scan_media,
    visible_dirs,
)

CHUNK = 512 * 1024
VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi", ".ogv"}
VIDEO_MIME_FIX = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".m4v": "video/x-m4v",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
    ".ogv": "video/ogg",
}


def is_video(path: Path) -> bool:
    return path.suffix.lower() in VIDEO_EXTS


def media_type(path: Path) -> str:
    return "video" if is_video(path) else "image"


def list_media(folder: Path, recursive: bool = False) -> list[Path]:
    return [p for p, _, _ in scan_media(folder, recursive)]


def _parse_range(range_header: str, size: int):
    m = re.match(r"^bytes=(\d*)-(\d*)$", (range_header or "").strip())
    if not m:
        return None
    start_s, end_s = m.groups()
    if start_s == "" and end_s == "":
        return None
    if start_s == "":
        length = int(end_s)
        if length <= 0:
            return None
        start = max(0, size - length)
        end = size - 1
    else:
        start = int(start_s)
        end = size - 1 if end_s == "" else min(size - 1, int(end_s))
    if start >= size or start > end:
        return None
    return start, end


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 60
    root = HERE
    twitter_root = TWITTER_DATA_ROOT
    twitter_target_dir = TWITTER_TARGET_DIR_NAME

    def _twitter_data_root(self) -> Path:
        return getattr(self, "twitter_root", TWITTER_DATA_ROOT)

    def _twitter_default_target(self) -> str:
        return getattr(self, "twitter_target_dir", TWITTER_TARGET_DIR_NAME)

    def log_message(self, *args):
        pass

    def end_headers(self):
        if self.close_connection:
            self.send_header("Connection", "close")
        super().end_headers()

    def _send(self, code, body, ctype, cache="no-store"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(body)

    def _send_file_stream(self, path: Path, ctype: str, cache: str = "private, max-age=300", etag_extra: str = ""):
        st = path.stat()
        size = st.st_size
        etag = f'W/"{st.st_mtime_ns:x}-{size:x}{etag_extra}"'
        inm = self.headers.get("If-None-Match")
        if inm and (inm == etag or etag in [x.strip() for x in inm.split(",")]):
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        range_header = self.headers.get("Range")
        start, end, status = 0, size - 1, 200
        if range_header:
            parsed = _parse_range(range_header, size)
            if parsed is None:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            start, end = parsed
            status = 206
        length = end - start + 1 if size else 0
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", cache)
        self.send_header("ETag", etag)
        self.end_headers()
        with path.open("rb") as f:
            if start:
                f.seek(start)
            remaining = length
            while remaining > 0:
                chunk = f.read(min(CHUNK, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def _send_bytes_cached(self, body: bytes, ctype: str, etag: str, cache: str):
        inm = self.headers.get("If-None-Match")
        if inm and etag in [x.strip() for x in inm.split(",")]:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("ETag", etag)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code=200):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _err(self, code, msg):
        self._json({"error": msg}, code)

    def _safe(self, rel):
        try:
            p = (self.root / rel).resolve()
            p.relative_to(self.root)
        except (ValueError, OSError):
            return None
        return p

    def _host_ok(self):
        port = self.server.server_address[1]
        if self.headers.get("Host", "") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return False
        origin = self.headers.get("Origin")
        return not origin or origin in (f"http://127.0.0.1:{port}", f"http://localhost:{port}")

    def do_POST(self):
        try:
            if not self._host_ok() or self.headers.get("X-Requested-With") != "image-merger":
                self.close_connection = True
                self._err(403, "不允許的請求")
                return
            n = int(self.headers.get("Content-Length") or 0)
            if n > 60_000_000:
                self.close_connection = True
                self._err(413, "請求太大")
                return
            body = json.loads(self.rfile.read(n) or b"{}")
            if not isinstance(body, dict):
                self._err(400, "請求格式錯誤")
                return

            path = urlparse(self.path).path
            data_root = self._twitter_data_root()
            default_target = self._twitter_default_target()

            if path == "/api/tags/apply":
                self._json(photos_api.handle_tags_apply(self.root, self._safe, body))
            elif path == "/api/tags/rename":
                self._json(photos_api.handle_tags_rename(self.root, body))
            elif path == "/api/tags/delete":
                self._json(photos_api.handle_tags_delete(self.root, body))
            elif path == "/api/tags/image":
                self._json(photos_api.handle_tag_image(self.root, body))
            elif path == "/api/tags/parent":
                self._json(photos_api.handle_tag_parent(self.root, body))
            elif path == "/api/images/rename-seq":
                self._json(photos_api.handle_rename_seq(self.root, self._safe, body))
            elif path == "/api/images/delete":
                self._json(photos_api.handle_delete_image(self.root, self._safe, body))
            elif path == "/api/images/restore":
                self._json(photos_api.handle_restore_images(self.root, self._safe, body))
            elif path == "/api/trash/empty":
                self._json(photos_api.handle_empty_trash(self.root, body))
            elif path == "/api/images/save-merged":
                self._json(photos_api.handle_save_merged(self.root, self._safe, body))
            elif path == "/api/twitter/upsert":
                self._json(twitter_api.handle_upsert(data_root, default_target, body))
            elif path == "/api/twitter/delete":
                self._json(twitter_api.handle_delete(data_root, default_target, body))
            elif path == "/api/twitter/import-xlsx":
                self._json(twitter_api.handle_import_xlsx(data_root, default_target))
            elif path == "/api/twitter/upload-media":
                self._json(twitter_api.handle_upload_media(data_root, default_target, body))
            elif path == "/api/twitter/check":
                self._json(twitter_api.handle_check(data_root, default_target, body))
            elif path == "/api/twitter/preview":
                self._json(twitter_api.handle_preview(data_root, default_target, body))
            elif path == "/api/twitter/fetch-media":
                self._json(twitter_api.handle_fetch_media(data_root, default_target, body))
            elif path == "/api/twitter/download-media":
                self._json(twitter_api.start_download_media_job(data_root, default_target, body))
            else:
                self._err(404, "not found")
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except TagError as e:
            self._err(e.code, str(e))
        except json.JSONDecodeError:
            self._err(400, "請求格式錯誤")
        except Exception as e:
            self.close_connection = True
            try:
                self._err(500, str(e))
            except Exception:
                pass

    def do_GET(self):
        try:
            if not self._host_ok():
                self._err(403, "不允許的請求")
                return
            self._route()
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True
        except Exception as e:
            self.close_connection = True
            try:
                self._send(500, str(e).encode("utf-8"), "text/plain; charset=utf-8")
            except Exception:
                pass

    def _route(self):
        u = urlparse(self.path)
        path = unquote(u.path)
        q = parse_qs(u.query, keep_blank_values=True)
        data_root = self._twitter_data_root()
        default_target = self._twitter_default_target()

        if path in ("/", "/index.html"):
            if not HTML_FILE.exists():
                self._send(
                    500,
                    "找不到 Web/index.html，請確認 Web 資料夾和這個程式在同一層。".encode("utf-8"),
                    "text/plain; charset=utf-8",
                )
                return
            self._send_file_stream(HTML_FILE, "text/html; charset=utf-8", cache="no-cache")

        elif path == "/api/folders":
            folders = []
            n_root = len(scan_media(self.root, False))
            if n_root:
                folders.append({"name": "（這一層的媒體）", "rel": "", "count": n_root})
            names = visible_dirs(self.root)
            if len(names) > 1:
                from concurrent.futures import ThreadPoolExecutor
                with ThreadPoolExecutor(max_workers=min(8, len(names))) as pool:
                    counts = list(pool.map(lambda n: len(scan_media(self.root / n, True)), names))
            else:
                counts = [len(scan_media(self.root / n, True)) for n in names]
            for name, n in zip(names, counts):
                folders.append({"name": name, "rel": name, "count": n})
            trash_count = photos_api.list_trash(self.root)["count"]
            self._json({
                "root": self.root.name or str(self.root),
                "base": self.root.name or PICTURE_DIR_NAME,
                "target_dir": default_target,
                "folders": folders,
                "trash_count": trash_count,
            })

        elif path == "/api/trash":
            self._json(photos_api.list_trash(self.root))

        elif path == "/api/tags":
            try:
                live = photos_api.get_live_tags(self.root, self._safe)
            except TagError as e:
                self._err(e.code, str(e))
                return
            self._json({"tags": live, "file": photos_api.TAG_FILE_NAME})

        elif path == "/api/tags/meta":
            self._json(photos_api.get_tag_images_payload(self.root))

        elif path.startswith("/api/tags/media/"):
            fname = os.path.basename(path)
            p = photos_api.resolve_tag_media(self.root, fname)
            if p is None:
                self._send(404, b"not found", "text/plain")
                return
            ctype = MIME_FIX.get(p.suffix.lower()) or mimetypes.guess_type(p.name)[0] or "image/jpeg"
            self._send_file_stream(p, ctype, cache="no-cache")

        elif path == "/api/twitter":
            try:
                payload = twitter_api.get_twitter_payload(data_root, default_target)
            except TagError as e:
                self._err(e.code, str(e))
                return
            self._json(payload)

        elif path == "/api/twitter/download-status":
            self._json(twitter_api.get_twitter_download_status(data_root))

        elif path.startswith("/api/twitter/media/"):
            fname = os.path.basename(path)
            p = twitter_api.resolve_twitter_media(data_root, fname)
            if p is None:
                self._send(404, b"not found", "text/plain")
                return
            ctype = MIME_FIX.get(p.suffix.lower()) or VIDEO_MIME_FIX.get(p.suffix.lower()) or "image/jpeg"
            self._send_file_stream(p, ctype, cache="no-cache")

        elif path == "/api/images":
            rels = q.get("folder") or [""]
            if len(rels) > 500:
                self._err(400, "一次選太多資料夾")
                return
            imgs, seen = [], set()
            merged_anchors = {}
            for rel in rels:
                if rel == photos_api.TRASH_DIR_NAME:
                    for item in photos_api.list_trash(self.root)["images"]:
                        if item["path"] not in seen:
                            seen.add(item["path"])
                            imgs.append(item)
                    continue
                folder = self._safe(rel)
                if folder is None or not folder.is_dir():
                    self._send(404, b"not found", "text/plain")
                    return
                if hasattr(photos_api, "load_merged_anchors"):
                    merged_anchors.update(photos_api.load_merged_anchors(self.root, self._safe, rel))
                for p, mtime, is_vid in scan_media(folder, bool(rel)):
                    prel = p.relative_to(self.root).as_posix()
                    if prel in seen:
                        continue
                    seen.add(prel)
                    imgs.append({
                        "path": prel,
                        "name": p.name,
                        "sub": p.relative_to(folder).as_posix(),
                        "mtime": mtime,
                        "type": "video" if is_vid else "image",
                    })
            self._json({"images": imgs, "merged_anchors": merged_anchors})

        elif path.startswith("/file/") or path.startswith("/thumb/"):
            is_thumb = path.startswith("/thumb/")
            p = self._safe(path.split("/", 2)[2])
            if p is None or not p.is_file() or not (is_image(p) or is_video(p)):
                self._send(404, b"not found", "text/plain")
                return
            cache = "private, max-age=31536000, immutable" if (q.get("v") or [""])[0] else "private, max-age=300"
            if is_thumb:
                if is_video(p):
                    self._send(404, b"no video thumb", "text/plain")
                    return
                if Image is not None:
                    try:
                        w = max(64, min(800, int((q.get("w") or ["360"])[0])))
                        st = p.stat()
                        etag = f'W/"t{st.st_mtime_ns:x}-{st.st_size:x}-{w}"'
                        inm = self.headers.get("If-None-Match")
                        if inm and etag in [x.strip() for x in inm.split(",")]:
                            self._send_bytes_cached(b"", "image/jpeg", etag, cache)
                            return
                        data = make_thumb(str(p), st.st_mtime_ns, st.st_size, w)
                        self._send_bytes_cached(data, "image/jpeg", etag, cache)
                        return
                    except Exception:
                        pass
            ctype = (
                VIDEO_MIME_FIX.get(p.suffix.lower())
                or MIME_FIX.get(p.suffix.lower())
                or mimetypes.guess_type(p.name)[0]
                or "application/octet-stream"
            )
            self._send_file_stream(p, ctype, cache=cache)

        else:
            p = None
            try:
                p = (WEB_DIR / path.lstrip("/")).resolve()
                p.relative_to(WEB_DIR)
            except (ValueError, OSError):
                p = None
            ctype = STATIC_TYPES.get(p.suffix.lower()) if p is not None else None
            if p is not None and ctype and p.is_file():
                self._send_file_stream(p, ctype, cache="no-cache")
            else:
                self._send(404, b"not found", "text/plain")


def main():
    ap = argparse.ArgumentParser(description="圖片合併工具（本機版）")
    ap.add_argument("--dir", default="", help="已停用，固定掃描 Data/Picture 資料夾")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    picture_dir = PICTURE_DIR.resolve()
    picture_dir.mkdir(parents=True, exist_ok=True)
    if not HTML_FILE.exists():
        sys.exit(f"找不到 {HTML_FILE.relative_to(HERE).as_posix()}，請確認 Web 資料夾和這個程式在同一層。")

    Handler.root = picture_dir
    Handler.twitter_root = TWITTER_DATA_ROOT
    Handler.twitter_target_dir = TWITTER_TARGET_DIR_NAME

    server = None
    for port in range(args.port, args.port + 20):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            break
        except OSError:
            continue
    if server is None:
        sys.exit("找不到可用的埠號，請用 --port 指定其他埠號。")
    server.daemon_threads = True
    threading.Thread(target=prune_thumb_cache, daemon=True).start()

    url = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"掃描資料夾：{picture_dir}")
    print(f"Twitter 資料根目錄：{TWITTER_DATA_ROOT}")
    print(f"請在瀏覽器開啟：{url}")
    if Image is None:
        print("提示：沒有安裝 Pillow，縮圖會直接載入原圖。建議執行 pip install pillow")
    print("按 Ctrl+C 結束。")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已結束。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()