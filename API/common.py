import hashlib
import io
import json
import os
import re
import threading
from functools import lru_cache
from pathlib import Path

try:
    from PIL import Image, ImageOps
except ImportError:  # 沒裝 Pillow 就直接送原圖當縮圖
    Image = None

HERE = Path(__file__).resolve().parent.parent
WEB_DIR = HERE / "Web"
HTML_FILE = WEB_DIR / "index.html"

DATA_DIR_NAME = "Data"
DATA_DIR = HERE / DATA_DIR_NAME

PICTURE_DIR_NAME = "Picture"
PICTURE_DIR = DATA_DIR / PICTURE_DIR_NAME
TWITTER_DATA_ROOT = DATA_DIR
TWITTER_TARGET_DIR_NAME = "Picture"

STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
}
IMG_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"}
SKIP_DIRS = {"__pycache__", "node_modules", "twitter_media"}
VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi", ".ogv"}
THUMB_CACHE_DIR = DATA_DIR / ".thumb_cache"   # 縮圖的磁碟快取，可隨時整個刪掉
THUMB_CACHE_MAX_BYTES = 400 * 1024 * 1024
_NATURAL_SPLIT = re.compile(r"(\d+)")
MIME_FIX = {
    ".webp": "image/webp",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
}


class TagError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code = code


def natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in _NATURAL_SPLIT.split(s)]


def file_mtime(p: Path):
    try:
        return p.stat().st_mtime
    except OSError:
        return 0


def is_image(p: Path):
    return p.suffix.lower() in IMG_EXTS and not p.name.startswith(".")


def clean_tag(s):
    s = re.sub(r"[\x00-\x1f\x7f]", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def visible_dirs(folder: Path):
    try:
        names = [
            d.name
            for d in folder.iterdir()
            if d.is_dir()
            and not d.name.startswith(".")
            and d.name not in SKIP_DIRS
            and d.resolve() != WEB_DIR
        ]
    except OSError:
        return []
    return sorted(names, key=natural_key)


def scan_media(folder: Path, recursive: bool, videos: bool = True):
    """一次走完資料夾，回傳 [(Path, mtime, is_video)]。

    用 os.scandir：DirEntry 已帶著檔案類型（Windows 連修改時間都不用再多呼叫一次系統），
    比舊版「走一遍圖片、再 rglob 一遍影片、每個檔案再 resolve()」少很多磁碟存取。
    不排序：前端本來就會自己排序。
    """
    out = []
    stack = [str(folder)]
    while stack:
        cur = stack.pop()
        try:
            it = os.scandir(cur)
        except OSError:
            continue
        with it:
            for e in it:
                name = e.name
                if name.startswith("."):
                    continue
                try:
                    if e.is_dir(follow_symlinks=False):
                        if recursive and name not in SKIP_DIRS:
                            stack.append(e.path)
                        continue
                    ext = os.path.splitext(name)[1].lower()
                    is_vid = ext in VIDEO_EXTS
                    if ext not in IMG_EXTS and not (videos and is_vid):
                        continue
                    if not e.is_file():
                        continue
                    out.append((Path(e.path), e.stat().st_mtime, is_vid))
                except OSError:
                    continue
    return out


def list_images(folder: Path, recursive: bool):
    """舊介面（只回圖片、依自然排序），其他程式碼若還在用就維持相容。"""
    out = [p for p, _, v in scan_media(folder, recursive, videos=False)]
    out.sort(key=lambda p: natural_key(p.relative_to(folder).as_posix()))
    return out


def _thumb_cache_path(path_str, mtime_ns, size, width):
    key = hashlib.sha1(f"{path_str}|{mtime_ns}|{size}|{width}".encode("utf-8", "surrogatepass")).hexdigest()
    return THUMB_CACHE_DIR / key[:2] / (key + ".jpg")


def _render_thumb(path_str, width):
    with Image.open(path_str) as im:
        if im.format == "JPEG":
            # JPEG 解碼時直接縮小（1/2、1/4、1/8），大張照片的縮圖會快好幾倍
            im.draft("RGB", (width, width))
        im = ImageOps.exif_transpose(im)
        im.thumbnail((width, width))
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA")
            bg = Image.new("RGB", im.size, (255, 255, 255))
            bg.paste(im, mask=im.split()[-1])
            im = bg
        buf = io.BytesIO()
        im.convert("RGB").save(buf, "JPEG", quality=82)
        return buf.getvalue()


@lru_cache(maxsize=2048)
def make_thumb(path_str, mtime_ns, size, width):
    """先看記憶體，再看磁碟快取，最後才真的縮圖。檔案改過（mtime/大小變了）會自動換新的。"""
    cp = _thumb_cache_path(path_str, mtime_ns, size, width)
    try:
        return cp.read_bytes()
    except OSError:
        pass
    data = _render_thumb(path_str, width)
    try:
        cp.parent.mkdir(parents=True, exist_ok=True)
        tmp = cp.with_name(f"{cp.name}.{os.getpid()}.{threading.get_ident()}.tmp")
        tmp.write_bytes(data)
        os.replace(tmp, cp)
    except OSError:
        pass  # 寫不進快取不影響功能
    return data


def prune_thumb_cache(max_bytes=THUMB_CACHE_MAX_BYTES):
    """超過上限就從最舊的開始刪（啟動時在背景執行一次）。"""
    try:
        files = []
        total = 0
        for dp, _, fns in os.walk(THUMB_CACHE_DIR):
            for fn in fns:
                fp = os.path.join(dp, fn)
                try:
                    st = os.stat(fp)
                except OSError:
                    continue
                files.append((st.st_mtime, st.st_size, fp))
                total += st.st_size
        if total <= max_bytes:
            return
        files.sort()
        for _, sz, fp in files:
            if total <= max_bytes * 0.8:
                break
            try:
                os.remove(fp)
                total -= sz
            except OSError:
                pass
    except Exception:  # noqa: BLE001
        pass


def atomic_write_json(path: Path, payload, indent=2):
    tmp = path.parent / (path.name + ".tmp")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=indent)
        os.replace(tmp, path)
    except OSError as e:
        raise TagError(500, f"無法儲存 {path.name}：{e}") from e