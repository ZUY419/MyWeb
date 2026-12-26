"""
MyWeb 本機輕量伺服器 (純 Python 標準函式庫，無需額外安裝套件)

啟動方式：
    python Code/server.py
    python Code/server.py --host 0.0.0.0 --port 8765   # 開放區網/手機連線
"""

from __future__ import annotations

import argparse
import base64
import hashlib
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
TAG_IMGS_DIR = BASE_DIR / "Data" / "Tags" / "tag imgs"
TAGS_META_KEY = "__tags__"


def make_tag_key(name: str, t_type: str = "parent", parent: str = "") -> str:
    n = str(name or "").strip()
    par = str(parent or "").strip()
    if t_type == "child" and par:
        return f"{par}/{n}"
    return n


def migrate_legacy_tags_data(data: dict) -> tuple[dict, bool]:
    """相容舊版：若舊的 __tags__ 中有子標籤尚未採用「父/子」複合鍵，自動在記憶體轉為複合鍵。"""
    changed = False
    meta = data.get(TAGS_META_KEY)
    if not isinstance(meta, dict):
        data[TAGS_META_KEY] = {}
        return data, True

    key_remap: dict[str, str] = {}
    new_meta: dict[str, dict] = {}

    for raw_k, raw_v in list(meta.items()):
        k = str(raw_k).strip()
        if not k:
            changed = True
            continue
        info = raw_v if isinstance(raw_v, dict) else {}
        t_type = str(info.get("type", "parent")).strip().lower()
        if t_type not in {"parent", "child"}:
            t_type = "parent"
        parent_name = str(info.get("parent", "")).strip() if t_type == "child" else ""
        if t_type == "child" and not parent_name:
            if "/" in k:
                parent_name, _ = k.split("/", 1)
                parent_name = parent_name.strip()
            else:
                t_type = "parent"
        display_name = str(info.get("name", "")).strip()
        if not display_name:
            display_name = k.split("/", 1)[1].strip() if (t_type == "child" and "/" in k) else k
        img_name = str(info.get("image", "")).strip()

        target_key = make_tag_key(display_name, t_type, parent_name)
        if target_key != k:
            key_remap[k] = target_key
            changed = True

        new_meta[target_key] = {
            "type": t_type,
            "name": display_name,
            "parent": parent_name if t_type == "child" else "",
            "image": img_name,
        }

    data[TAGS_META_KEY] = new_meta

    if key_remap:
        for rel_path, tlist in list(data.items()):
            if rel_path == TAGS_META_KEY or not isinstance(tlist, list):
                continue
            updated = []
            seen = set()
            for raw_t in tlist:
                ts = str(raw_t).strip()
                mapped = key_remap.get(ts, ts)
                if mapped and mapped.lower() not in seen:
                    seen.add(mapped.lower())
                    updated.append(mapped)
            if updated != tlist:
                data[rel_path] = updated
                changed = True

    return data, changed


def load_tags_data() -> dict:
    if not TAGS_FILE.exists():
        return {TAGS_META_KEY: {}}
    try:
        data = json.loads(TAGS_FILE.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return {TAGS_META_KEY: {}}
        data, _ = migrate_legacy_tags_data(data)
        return data
    except Exception:
        return {TAGS_META_KEY: {}}


def save_tags_data(data: dict) -> None:
    TAGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    if TAGS_META_KEY not in data or not isinstance(data.get(TAGS_META_KEY), dict):
        data[TAGS_META_KEY] = {}
    TAGS_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def get_tag_meta(data: dict) -> dict:
    meta = data.get(TAGS_META_KEY)
    if not isinstance(meta, dict):
        meta = {}
        data[TAGS_META_KEY] = meta
    return meta


def resolve_safe_tag_image(filename: str) -> Optional[Path]:
    raw = (filename or "").replace("\\", "/").strip()
    if not raw or "/" in raw or raw in {".", ".."}:
        return None
    base = TAG_IMGS_DIR.resolve()
    target = (base / raw).resolve()
    try:
        target.relative_to(base)
    except ValueError:
        return None
    if not target.is_file():
        return None
    return target


def make_tag_image_filename(tag_key: str, ext: str) -> str:
    clean_ext = ext.lower() if ext.lower() in {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"} else ".jpg"
    safe = re.sub(r'[\\/:*?"<>|]+', "_", tag_key).strip(" ._") or "tag"
    safe = safe[:40]
    digest = hashlib.sha1(f"{tag_key}:{time.time_ns()}".encode("utf-8")).hexdigest()[:8]
    return f"{safe}_{digest}{clean_ext}"


def remove_tag_image_file(filename: str) -> None:
    target = resolve_safe_tag_image(filename)
    if target:
        try:
            target.unlink()
        except Exception:
            pass


def normalize_tag_meta_entry(info: object, key_hint: str = "") -> dict:
    if not isinstance(info, dict):
        info = {}
    t_type = str(info.get("type", "parent")).strip().lower()
    if t_type not in {"parent", "child"}:
        t_type = "parent"
    parent_name = str(info.get("parent", "")).strip() if t_type == "child" else ""
    if t_type == "child" and not parent_name and "/" in key_hint:
        parent_name = key_hint.split("/", 1)[0].strip()
    if t_type == "child" and not parent_name:
        t_type = "parent"
    display_name = str(info.get("name", "")).strip()
    if not display_name:
        display_name = key_hint.split("/", 1)[1].strip() if (t_type == "child" and "/" in key_hint) else key_hint
    cand = str(info.get("image", "")).strip()
    img_name = cand if (cand and resolve_safe_tag_image(cand)) else ""
    raw_aliases = info.get("aliases", [])
    clean_aliases = []
    seen_a = set()
    if isinstance(raw_aliases, list):
        for a in raw_aliases:
            sa = str(a).strip()
            if sa and sa.lower() not in seen_a:
                seen_a.add(sa.lower())
                clean_aliases.append(sa)
    return {
        "type": t_type,
        "name": display_name,
        "parent": parent_name if t_type == "child" else "",
        "image": img_name,
        "aliases": clean_aliases,
    }


def build_tag_meta_payload(meta: dict) -> tuple[dict, list[str], list[dict]]:
    normalized: dict[str, dict] = {}
    for tk, tv in meta.items():
        key = str(tk).strip()
        if not key:
            continue
        normalized[key] = normalize_tag_meta_entry(tv, key)
    parent_tags = sorted(
        [v["name"] for v in normalized.values() if v["type"] == "parent"],
        key=lambda s: s.lower(),
    )
    tag_items = sorted(
        [{"key": k, **v} for k, v in normalized.items()],
        key=lambda x: (x["parent"].lower(), x["name"].lower()),
    )
    return normalized, parent_tags, tag_items


def build_tags_summary() -> dict:
    data = load_tags_data()
    meta = get_tag_meta(data)
    stats: dict[str, dict] = {}
    tagged_files = 0

    for tkey, info in meta.items():
        tk = str(tkey).strip()
        if not tk:
            continue
        norm = normalize_tag_meta_entry(info, tk)
        stats[tk] = {
            "key": tk,
            "name": norm["name"],
            "count": 0,
            "samples": [],
            "image": norm["image"],
            "type": norm["type"],
            "parent": norm["parent"],
            "aliases": norm["aliases"],
            "children_count": 0,
        }

    for rel_path, tlist in data.items():
        if rel_path == TAGS_META_KEY or not isinstance(tlist, list):
            continue
        clean_list = [str(x).strip() for x in tlist if str(x).strip()]
        if clean_list:
            tagged_files += 1
        for tk in clean_list:
            if tk not in stats:
                norm = normalize_tag_meta_entry({}, tk)
                stats[tk] = {
                    "key": tk,
                    "name": norm["name"],
                    "count": 0,
                    "samples": [],
                    "image": "",
                    "type": norm["type"],
                    "parent": norm["parent"],
                    "aliases": [],
                    "children_count": 0,
                }
            stats[tk]["count"] += 1
            if len(stats[tk]["samples"]) < 12:
                stats[tk]["samples"].append(rel_path)

    for info in stats.values():
        if info["type"] == "child" and info["parent"] in stats:
            stats[info["parent"]]["children_count"] += 1

    tag_items = sorted(stats.values(), key=lambda x: (-x["count"], x["parent"].lower(), x["name"].lower()))
    parent_tags = sorted(
        [x["name"] for x in stats.values() if x["type"] == "parent"],
        key=lambda s: s.lower(),
    )
    return {
        "tags": tag_items,
        "parent_tags": parent_tags,
        "total_tagged_files": tagged_files,
        "tags_file": str(TAGS_FILE),
        "tag_imgs_dir": str(TAG_IMGS_DIR),
    }


THUMB_CACHE_DIR = BASE_DIR / "Data" / "Code Data" / "thumb_cache"

try:
    from PIL import Image, ImageOps
    HAS_PILLOW = True
except Exception:
    HAS_PILLOW = False
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"}
VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v", ".mkv"}


def load_tags_map() -> dict:
    data = load_tags_data()
    return {k: v for k, v in data.items() if k != TAGS_META_KEY and isinstance(v, list)}


def save_tags_map(tags_map: dict) -> None:
    data = load_tags_data()
    meta = get_tag_meta(data)
    updated = {TAGS_META_KEY: meta}
    for k, v in tags_map.items():
        if k != TAGS_META_KEY and isinstance(v, list):
            updated[k] = v
    save_tags_data(updated)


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


def infer_media_and_account(rel: Path, filename: str) -> tuple[str, str]:
    """
    從相對路徑推斷 (媒體資料夾, 帳號資料夾)：
    - Twitter/honkaistarrail/abc.jpg -> ("Twitter", "honkaistarrail")
    - Twitter/honkaistarrail_12345_1.jpg (舊版扁平檔案) -> ("Twitter", "honkaistarrail")
    - 其他/abc.jpg -> ("其他", "未分類")
    """
    parts = rel.parts
    if len(parts) >= 3:
        return parts[0], parts[1]
    if len(parts) == 2:
        media = parts[0]
        if media.lower() == "twitter":
            m = re.match(r"^([A-Za-z0-9_]{1,50})_\d+_\d+\.", filename)
            if m:
                return media, m.group(1)
        return media, "未分類"
    return "未分類", "未分類"


def get_account_profile_map() -> dict:
    """從 twitter_accounts.json 取得頭貼與顯示名稱對照表。"""
    out = {}
    try:
        for acc in TWITTER_MOD.load_accounts():
            h = str(acc.get("handle", "")).strip()
            if h:
                out[h.lower()] = {
                    "display_name": str(acc.get("display_name") or "").strip(),
                    "avatar": str(acc.get("avatar") or "").strip(),
                }
    except Exception:
        pass
    return out


def get_or_create_thumb(target: Path, max_size: int = 360) -> tuple[Path, str]:
    """產生並快取 JPEG 縮圖（需安裝 Pillow）；若無 Pillow 或失敗則回傳原檔。"""
    ext = target.suffix.lower()
    if not HAS_PILLOW or ext not in IMAGE_EXTS:
        ctype, _ = mimetypes.guess_type(str(target))
        return target, ctype or "application/octet-stream"

    try:
        stat = target.stat()
        key_src = f"{target.resolve()}|{stat.st_size}|{stat.st_mtime_ns}|{max_size}"
        digest = hashlib.sha1(key_src.encode("utf-8")).hexdigest()
        THUMB_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cache_file = THUMB_CACHE_DIR / f"{digest}.jpg"
        if cache_file.exists():
            return cache_file, "image/jpeg"

        with Image.open(target) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode in ("RGBA", "LA", "P"):
                bg = Image.new("RGB", img.size, (20, 26, 38))
                rgba = img.convert("RGBA")
                bg.paste(rgba, mask=rgba.split()[-1])
                img = bg
            elif img.mode != "RGB":
                img = img.convert("RGB")
            img.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
            img.save(cache_file, format="JPEG", quality=82, optimize=True)
        return cache_file, "image/jpeg"
    except Exception:
        ctype, _ = mimetypes.guess_type(str(target))
        return target, ctype or "application/octet-stream"


def organize_twitter_flat_files() -> dict:
    """將 Data/Picture Data/Twitter/ 下舊的扁平檔案自動歸入 <account>/ 子資料夾，並同步更新 tags.json。"""
    tw_dir = PICTURE_DIR / "Twitter"
    if not tw_dir.exists():
        return {"moved": 0, "skipped": 0}

    tags_map = load_tags_map()
    tags_changed = False
    moved = 0
    skipped = 0

    for p in list(tw_dir.iterdir()):
        if not p.is_file():
            continue
        if p.suffix.lower() not in (IMAGE_EXTS | VIDEO_EXTS):
            continue
        m = re.match(r"^([A-Za-z0-9_]{1,50})_\d+_\d+\.", p.name)
        if not m:
            skipped += 1
            continue
        handle = m.group(1)
        dest_dir = tw_dir / handle
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / p.name
        if dest.exists():
            skipped += 1
            continue
        old_rel = p.relative_to(PICTURE_DIR).as_posix()
        shutil.move(str(p), str(dest))
        new_rel = dest.relative_to(PICTURE_DIR).as_posix()
        if old_rel in tags_map:
            tags_map[new_rel] = tags_map.pop(old_rel)
            tags_changed = True
        moved += 1

    if tags_changed:
        save_tags_map(tags_map)
    return {"moved": moved, "skipped": skipped}


def scan_album_items() -> dict:
    PICTURE_DIR.mkdir(parents=True, exist_ok=True)
    tags_data = load_tags_data()
    tags_map = {k: v for k, v in tags_data.items() if k != TAGS_META_KEY and isinstance(v, list)}
    raw_tag_meta = get_tag_meta(tags_data)
    tag_meta, parent_tags, tag_items = build_tag_meta_payload(raw_tag_meta)
    profiles = get_account_profile_map()

    items = []
    media_stats: dict[str, dict] = {}
    account_stats: dict[tuple[str, str], dict] = {}
    all_tags = set(raw_tag_meta.keys())
    flat_twitter_count = 0

    for p in PICTURE_DIR.rglob("*"):
        if not p.is_file():
            continue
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
        media, account = infer_media_and_account(rel, p.name)
        if len(rel.parts) == 2 and media.lower() == "twitter" and re.match(r"^([A-Za-z0-9_]{1,50})_\d+_\d+\.", p.name):
            flat_twitter_count += 1

        stat = p.stat()
        file_tags = tags_map.get(rel_posix, [])
        if not isinstance(file_tags, list):
            file_tags = []
        clean_tags = [str(t).strip() for t in file_tags if str(t).strip()]
        for t in clean_tags:
            all_tags.add(t)

        m_tid = re.search(r"_(\d{10,25})_(\d+)\.", p.name)
        tweet_id = m_tid.group(1) if m_tid else ""
        post_index = int(m_tid.group(2)) if m_tid else 0

        item = {
            "path": rel_posix,
            "name": p.name,
            "media": media,
            "account": account,
            "folder": f"{media} / {account}",
            "ext": ext,
            "type": mtype,
            "size": stat.st_size,
            "mtime": stat.st_mtime,
            "tweet_id": tweet_id,
            "post_index": post_index,
            "tags": clean_tags,
        }
        items.append(item)

        # 統計第一層：媒體資料夾
        ms = media_stats.get(media)
        if not ms:
            ms = {"name": media, "count": 0, "accounts": set(), "cover": "", "cover_type": "", "latest_mtime": 0}
            media_stats[media] = ms
        ms["count"] += 1
        ms["accounts"].add(account)
        if mtype == "image" and (not ms["cover"] or stat.st_mtime > ms["latest_mtime"]):
            ms["cover"] = rel_posix
            ms["cover_type"] = mtype
            ms["latest_mtime"] = stat.st_mtime

        # 統計第二層：帳號資料夾
        akey = (media, account)
        ast = account_stats.get(akey)
        if not ast:
            prof = profiles.get(account.lower(), {}) if media.lower() == "twitter" else {}
            ast = {
                "media": media,
                "account": account,
                "display_name": prof.get("display_name", ""),
                "avatar": prof.get("avatar", ""),
                "count": 0,
                "image_count": 0,
                "video_count": 0,
                "cover": "",
                "latest_mtime": 0,
            }
            account_stats[akey] = ast
        ast["count"] += 1
        if mtype == "image":
            ast["image_count"] += 1
            if not ast["cover"] or stat.st_mtime > ast["latest_mtime"]:
                ast["cover"] = rel_posix
                ast["latest_mtime"] = stat.st_mtime
        else:
            ast["video_count"] += 1
            if stat.st_mtime > ast["latest_mtime"]:
                ast["latest_mtime"] = stat.st_mtime

    items.sort(key=lambda x: x["mtime"], reverse=True)
    media_folders = [
        {
            "name": v["name"],
            "count": v["count"],
            "account_count": len(v["accounts"]),
            "cover": v["cover"],
        }
        for v in sorted(media_stats.values(), key=lambda x: (-x["count"], x["name"]))
    ]
    account_folders = sorted(account_stats.values(), key=lambda x: (-x["count"], x["account"].lower()))

    return {
        "items": items,
        "media_folders": media_folders,
        "account_folders": account_folders,
        "all_tags": sorted(all_tags),
        "tag_meta": tag_meta,
        "tag_items": tag_items,
        "parent_tags": parent_tags,
        "flat_twitter_count": flat_twitter_count,
        "has_pillow": HAS_PILLOW,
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


def tweet_id_to_date_str(filename: str) -> tuple[Optional[float], str]:
    """從 Twitter Snowflake tweet_id 反推該篇貼文的真實日期（YYYY-MM-DD）。"""
    m = re.search(r"_(\d{15,20})_\d+\.", filename)
    if not m:
        return None, ""
    try:
        tid = int(m.group(1))
        ts_ms = (tid >> 22) + 1288834974657
        ts = ts_ms / 1000.0
        # 合理範圍檢查（2010 ~ 2040）
        if 1262304000 <= ts <= 2208988800:
            return ts, time.strftime("%Y-%m-%d", time.localtime(ts))
    except Exception:
        pass
    return None, ""



RATE_LIMIT_FILE = BASE_DIR / "Data" / "Code Data" / "twitter_rate_limit.json"
RATE_WINDOW_SEC = 15 * 60
DEFAULT_API_LIMIT_EST = 50
_RL_LOCK = threading.Lock()


def _default_rl_data() -> dict:
    return {
        "last_429_ts": 0.0,
        "last_429_text": "",
        "cooldown_until_ts": 0.0,
        "total_429_count": 0,
        "window_started_ts": 0.0,
        "window_scanned_items": 0,
        "window_api_est": 0,
        "history_api_before_429": [],
        "estimated_limit": DEFAULT_API_LIMIT_EST,
    }


def load_rl_data() -> dict:
    if not RATE_LIMIT_FILE.exists():
        return _default_rl_data()
    try:
        raw = json.loads(RATE_LIMIT_FILE.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            base = _default_rl_data()
            base.update(raw)
            return base
    except Exception:
        pass
    return _default_rl_data()


def save_rl_data(data: dict) -> None:
    try:
        RATE_LIMIT_FILE.parent.mkdir(parents=True, exist_ok=True)
        RATE_LIMIT_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def record_rl_scan_item() -> None:
    now = time.time()
    with _RL_LOCK:
        data = load_rl_data()
        ws = float(data.get("window_started_ts") or 0.0)
        if not ws or (now - ws) >= RATE_WINDOW_SEC:
            data["window_started_ts"] = now
            data["window_scanned_items"] = 0
            data["window_api_est"] = 0
        scanned = int(data.get("window_scanned_items") or 0) + 1
        data["window_scanned_items"] = scanned
        data["window_api_est"] = max(1, (scanned + 19) // 20)
        save_rl_data(data)


def record_rl_429(raw_line: str = "") -> None:
    now = time.time()
    cooldown_until = now + RATE_WINDOW_SEC
    m_wait = re.search(r"Waiting until\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})", raw_line, re.IGNORECASE)
    if m_wait:
        try:
            t_struct = time.strptime(m_wait.group(1), "%Y-%m-%d %H:%M:%S")
            parsed_ts = time.mktime(t_struct)
            if parsed_ts > now:
                cooldown_until = parsed_ts
        except Exception:
            pass
    with _RL_LOCK:
        data = load_rl_data()
        last_ts = float(data.get("last_429_ts") or 0.0)
        is_new_event = (now - last_ts) >= 20.0
        data["last_429_ts"] = now
        data["last_429_text"] = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(now))
        data["cooldown_until_ts"] = max(float(data.get("cooldown_until_ts") or 0.0), cooldown_until) if not is_new_event else cooldown_until
        data["total_429_count"] = int(data.get("total_429_count") or 0) + 1
        if is_new_event:
            est = int(data.get("window_api_est") or 0)
            if est >= 5:
                hist = list(data.get("history_api_before_429") or [])
                hist.append(est)
                hist = hist[-10:]
                data["history_api_before_429"] = hist
                avg = round(sum(hist) / len(hist))
                data["estimated_limit"] = max(10, min(200, int(avg)))
        save_rl_data(data)


def get_rate_limit_snapshot() -> dict:
    now = time.time()
    with _RL_LOCK:
        data = load_rl_data()
        ws = float(data.get("window_started_ts") or 0.0)
        if ws and (now - ws) >= RATE_WINDOW_SEC:
            window_api = 0
            window_scanned = 0
        else:
            window_api = int(data.get("window_api_est") or 0)
            window_scanned = int(data.get("window_scanned_items") or 0)
        cooldown_until = float(data.get("cooldown_until_ts") or 0.0)
        remaining_sec = max(0, int(round(cooldown_until - now)))
        est_limit = int(data.get("estimated_limit") or DEFAULT_API_LIMIT_EST)
        hist = data.get("history_api_before_429") or []
        return {
            "last_429_ts": float(data.get("last_429_ts") or 0.0),
            "last_429_text": str(data.get("last_429_text") or ""),
            "cooldown_until_ts": cooldown_until,
            "cooldown_remaining_sec": remaining_sec,
            "total_429_count": int(data.get("total_429_count") or 0),
            "window_api_est": window_api,
            "window_scanned_items": window_scanned,
            "estimated_limit": est_limit,
            "remaining_api_est": max(0, est_limit - window_api),
            "sample_count": len(hist),
            "server_now_ts": now,
        }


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
        self.date_from: str = ""
        self.date_to: str = ""
        self.count_downloaded: int = 0
        self.count_skipped: int = 0
        self.count_images: int = 0
        self.count_videos: int = 0
        self.consecutive_skipped: int = 0
        self.current_post_date: str = ""
        self.current_post_ts: Optional[float] = None
        self.last_file_at: Optional[float] = None
        self.rate_limited_count: int = 0

    def add_log(self, line: str) -> None:
        ts = time.strftime("%H:%M:%S")
        with self.lock:
            self.logs.append(f"[{ts}] {line}")
        raw_line = (line or "").strip()
        if not raw_line:
            return
        if "429" in raw_line or "Too Many Requests" in raw_line or "rate limit" in raw_line.lower() or "waiting until" in raw_line.lower():
            if "waiting until" not in raw_line.lower():
                with self.lock:
                    self.rate_limited_count += 1
            record_rl_429(raw_line)
        is_skipped = raw_line.startswith("#")
        clean_line = raw_line.lstrip("#").strip()
        if not clean_line or clean_line.startswith("["):
            return
        try:
            cand = Path(clean_line)
            ext = cand.suffix.lower()
            if ext in (IMAGE_EXTS | VIDEO_EXTS):
                post_ts, post_date = tweet_id_to_date_str(cand.name)
                resolved = cand.resolve()
                base_res = PICTURE_DIR.resolve()
                rel = resolved.relative_to(base_res).as_posix()
                now_ts = time.time()
                record_rl_scan_item()
                with self.lock:
                    if post_date:
                        self.current_post_date = post_date
                        self.current_post_ts = post_ts
                    if is_skipped:
                        self.count_skipped += 1
                        self.consecutive_skipped += 1
                    else:
                        if rel not in self.downloaded_seen:
                            self.downloaded_seen.add(rel)
                            self.count_downloaded += 1
                            self.consecutive_skipped = 0
                            self.last_file_at = now_ts
                            if ext in VIDEO_EXTS:
                                self.count_videos += 1
                            else:
                                self.count_images += 1
                            self.downloaded_files.appendleft({
                                "path": rel,
                                "name": cand.name,
                                "type": "video" if ext in VIDEO_EXTS else "image",
                                "time": ts,
                                "post_date": post_date,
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
                "progress": {
                    "downloaded": self.count_downloaded,
                    "skipped": self.count_skipped,
                    "images": self.count_images,
                    "videos": self.count_videos,
                    "total_seen": self.count_downloaded + self.count_skipped,
                    "consecutive_skipped": self.consecutive_skipped,
                    "current_post_date": self.current_post_date,
                    "current_post_ts": self.current_post_ts,
                    "date_from": self.date_from,
                    "date_to": self.date_to,
                    "started_at": self.started_at,
                    "finished_at": self.finished_at,
                    "last_file_at": self.last_file_at,
                    "rate_limited_count": self.rate_limited_count,
                },
            }


STATE = DownloadState()


def start_download_job(
    target: str,
    date_from: str = "",
    date_to: str = "",
    sleep_enabled: bool = True,
    mode: str = "auto",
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
        STATE.date_from = date_from
        STATE.date_to = date_to
        STATE.count_downloaded = 0
        STATE.count_skipped = 0
        STATE.count_images = 0
        STATE.count_videos = 0
        STATE.consecutive_skipped = 0
        STATE.current_post_date = ""
        STATE.current_post_ts = None
        STATE.last_file_at = None
        STATE.rate_limited_count = 0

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
            eff_date_from = date_from
            eff_date_to = date_to
            eff_mode = (mode or "auto").strip().lower()
            abort_after = 0
            is_backfill_run = False

            created_at = TWITTER_MOD.get_account_created_at(target)
            if created_at:
                STATE.add_log(f"[帳號資訊] 建立日期：{created_at}（不會抓取早於此日期的貼文）")
                if eff_date_from and eff_date_from < created_at:
                    eff_date_from = created_at
                    STATE.add_log(f"[安全限制] 開始日期已自動修正為帳號建立日：{created_at}")

            if eff_mode == "auto" and not eff_date_from and not eff_date_to:
                acc_list = TWITTER_MOD.load_accounts()
                handle_key = TWITTER_MOD.extract_handle_from_target(target)
                acc_obj = next((a for a in acc_list if str(a.get("handle", "")).lower() == handle_key), None)
                reached_oldest = bool(acc_obj.get("reached_oldest")) if acc_obj else False
                if reached_oldest:
                    eff_mode = "update"
                    abort_after = 30
                    STATE.add_log("[模式] 此帳號已抓到最舊貼文 → 切換為「更新最新貼文」（連續略過 30 筆自動停止）")
                else:
                    eff_mode = "backfill"
                    is_backfill_run = True
                    arch_stats = TWITTER_MOD.get_archive_date_stats(target)
                    if arch_stats.get("resume_until_date"):
                        eff_date_to = arch_stats["resume_until_date"]
                        STATE.add_log(f"[模式] 往回補抓舊貼文 → 直接從 {eff_date_to} 往更舊接續（跳過已抓較新貼文）")
                    else:
                        STATE.add_log("[模式] 往回補抓舊貼文 → 從最新開始抓到最舊貼文")
            elif eff_mode == "update":
                abort_after = 30
                STATE.add_log("[模式] 手動選擇「更新最新貼文」（連續略過 30 筆自動停止）")
            elif eff_mode == "backfill" and not eff_date_from:
                is_backfill_run = True

            if eff_date_from or eff_date_to:
                STATE.add_log(f"日期區間：{eff_date_from or '不限'} ~ {eff_date_to or '不限'}")

            def on_proc(proc: subprocess.Popen) -> None:
                with STATE.lock:
                    STATE.process = proc

            rc = TWITTER_MOD.run_download(
                target=target,
                date_from=eff_date_from,
                date_to=eff_date_to,
                sleep_enabled=sleep_enabled,
                abort_after=abort_after,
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
        if self.path.startswith("/api/twitter/status") or self.path.startswith("/api/album/media") or self.path.startswith("/api/album/thumb"):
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
            self._send_json({"ok": True, "env": env, "job": job, "rate_limit": get_rate_limit_snapshot()})
            return

        if path == "/api/tags/photos":
            qs = parse_qs(parsed.query)
            tag_key = (qs.get("key", [""])[0] or "").strip()
            if not tag_key:
                self._send_json({"ok": False, "error": "缺少標籤鍵值。"}, status=400)
                return
            data = load_tags_data()
            matched = []
            for rel_path, tlist in data.items():
                if rel_path == TAGS_META_KEY or not isinstance(tlist, list):
                    continue
                if tag_key in [str(x).strip() for x in tlist if str(x).strip()]:
                    target = resolve_safe_media_path(rel_path)
                    if target and target.suffix.lower() in IMAGE_EXTS:
                        matched.append(rel_path)
            self._send_json({"ok": True, "key": tag_key, "photos": matched})
            return

        if path == "/api/tags/list":
            self._send_json({"ok": True, **build_tags_summary()})
            return

        if path == "/api/tags/image":
            qs = parse_qs(parsed.query)
            fname = (qs.get("name", [""])[0] or "").strip()
            target = resolve_safe_tag_image(fname)
            if not target:
                self._send_json({"ok": False, "error": "找不到標籤封面圖片。"}, status=404)
                return
            ctype, _ = mimetypes.guess_type(str(target))
            file_size = target.stat().st_size
            self.send_response(200)
            self.send_header("Content-Type", ctype or "application/octet-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(file_size))
            self.end_headers()
            with open(target, "rb") as f:
                shutil.copyfileobj(f, self.wfile)
            return

        if path == "/api/album/list":
            self._send_json({"ok": True, **scan_album_items()})
            return

        if path == "/api/album/thumb":
            qs = parse_qs(parsed.query)
            rel_path = (qs.get("path", [""])[0] or "").strip()
            target = resolve_safe_media_path(rel_path)
            if not target:
                self._send_json({"ok": False, "error": "找不到檔案。"}, status=404)
                return
            thumb_file, ctype = get_or_create_thumb(target, max_size=360)
            file_size = thumb_file.stat().st_size
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "public, max-age=86400")
            self.send_header("Content-Length", str(file_size))
            self.end_headers()
            with open(thumb_file, "rb") as f:
                shutil.copyfileobj(f, self.wfile)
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
            self.send_header("Cache-Control", "public, max-age=3600")
            self.send_header("Content-Length", str(file_size))
            self.end_headers()
            with open(target, "rb") as f:
                shutil.copyfileobj(f, self.wfile)
            return

        if path == "/api/twitter/accounts":
            accounts = TWITTER_MOD.load_accounts()
            enriched = []
            for acc in accounts:
                item = dict(acc)
                item["reached_oldest"] = bool(acc.get("reached_oldest", False))
                item["archive_stats"] = TWITTER_MOD.get_archive_date_stats(acc.get("handle", ""))
                enriched.append(item)
            self._send_json({"ok": True, "accounts": enriched})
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
                mode = str(data.get("mode", "auto")).strip().lower()
                if not target:
                    self._send_json({"ok": False, "error": "請輸入帳號名稱或貼文網址。"}, status=400)
                    return

                ok, msg = start_download_job(
                    target=target,
                    date_from=date_from,
                    date_to=date_to,
                    sleep_enabled=sleep_enabled,
                    mode=mode,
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

        if path == "/api/twitter/accounts/toggle-reached":
            try:
                data = self._read_json()
                handle = str(data.get("handle", "")).strip()
                reached = bool(data.get("reached", False))
                if not handle:
                    self._send_json({"ok": False, "error": "缺少帳號名稱。"}, status=400)
                    return
                TWITTER_MOD.set_account_reached_oldest(handle, reached)
                accounts = TWITTER_MOD.load_accounts()
                enriched = []
                for acc in accounts:
                    item = dict(acc)
                    item["reached_oldest"] = bool(acc.get("reached_oldest", False))
                    item["archive_stats"] = TWITTER_MOD.get_archive_date_stats(acc.get("handle", ""))
                    enriched.append(item)
                self._send_json({"ok": True, "accounts": enriched})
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

        if path == "/api/album/organize":
            try:
                res = organize_twitter_flat_files()
                self._send_json({"ok": True, **res})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/tags/import":
            try:
                req = self._read_json()
                raw_payload = req.get("data")
                if isinstance(raw_payload, str):
                    text = raw_payload.strip()
                    if not text:
                        self._send_json({"ok": False, "error": "請貼上 JSON 內容。"}, status=400)
                        return
                    # 允許使用者直接貼上片段（未包外層 {} 且可能結尾有逗號）
                    if not text.startswith("{"):
                        text = "{" + text.rstrip().rstrip(",") + "}"
                    else:
                        text = re.sub(r",\s*}$", "}", text)
                    raw_payload = json.loads(text)
                if not isinstance(raw_payload, dict):
                    self._send_json({"ok": False, "error": "JSON 格式必須為物件（Key-Value）。"}, status=400)
                    return

                # 若使用者貼上整個 tags.json，取其中的 __tags__
                source_map = raw_payload.get(TAGS_META_KEY) if (TAGS_META_KEY in raw_payload and isinstance(raw_payload.get(TAGS_META_KEY), dict)) else raw_payload

                data = load_tags_data()
                meta = get_tag_meta(data)
                added = 0
                updated = 0

                for raw_k, raw_v in source_map.items():
                    if raw_k == TAGS_META_KEY or not isinstance(raw_v, dict):
                        continue
                    k = str(raw_k).strip()
                    if not k:
                        continue

                    raw_parent = raw_v.get("parent")
                    parent_name = str(raw_parent).strip() if raw_parent else ""
                    raw_type = str(raw_v.get("type", "")).strip().lower()
                    if raw_type in {"parent", "child"}:
                        t_type = raw_type
                    else:
                        t_type = "child" if parent_name else "parent"
                    if t_type == "child" and not parent_name:
                        t_type = "parent"

                    display_name = str(raw_v.get("name", "")).strip()
                    if not display_name:
                        display_name = k.split("/", 1)[1].strip() if (t_type == "child" and "/" in k) else k

                    if t_type == "child" and parent_name and parent_name not in meta:
                        meta[parent_name] = {
                            "type": "parent",
                            "name": parent_name,
                            "parent": "",
                            "image": "",
                            "aliases": [],
                        }
                        added += 1

                    tkey = make_tag_key(display_name, t_type, parent_name)
                    incoming_aliases = raw_v.get("aliases", [])
                    clean_in_aliases = []
                    seen_in = set()
                    if isinstance(incoming_aliases, list):
                        for a in incoming_aliases:
                            sa = str(a).strip()
                            if sa and sa.lower() not in seen_in:
                                seen_in.add(sa.lower())
                                clean_in_aliases.append(sa)

                    if tkey in meta:
                        cur = normalize_tag_meta_entry(meta[tkey], tkey)
                        cur_lower = {a.lower() for a in cur["aliases"]}
                        merged = list(cur["aliases"])
                        changed = False
                        for a in clean_in_aliases:
                            if a.lower() not in cur_lower:
                                merged.append(a)
                                cur_lower.add(a.lower())
                                changed = True
                        cur["aliases"] = merged
                        meta[tkey] = cur
                        if changed:
                            updated += 1
                    else:
                        meta[tkey] = {
                            "type": t_type,
                            "name": display_name,
                            "parent": parent_name if t_type == "child" else "",
                            "image": "",
                            "aliases": clean_in_aliases,
                        }
                        added += 1

                save_tags_data(data)
                self._send_json({"ok": True, "added": added, "updated": updated, **build_tags_summary()})
            except json.JSONDecodeError as exc:
                self._send_json({"ok": False, "error": f"JSON 解析失敗：{exc}"}, status=400)
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/tags/add":
            try:
                req = self._read_json()
                name = str(req.get("name", "")).strip()
                t_type = str(req.get("type", "parent")).strip().lower()
                parent_name = str(req.get("parent", "")).strip()
                if not name:
                    self._send_json({"ok": False, "error": "請輸入標籤名稱。"}, status=400)
                    return
                if "/" in name:
                    self._send_json({"ok": False, "error": "標籤名稱請勿包含斜線「/」。"}, status=400)
                    return
                if t_type not in {"parent", "child"}:
                    t_type = "parent"
                if t_type == "child" and not parent_name:
                    self._send_json({"ok": False, "error": "子標籤請選擇要加入的父標籤。"}, status=400)
                    return
                if t_type == "child" and parent_name.lower() == name.lower():
                    self._send_json({"ok": False, "error": "子標籤不能將自己設為父標籤。"}, status=400)
                    return

                data = load_tags_data()
                meta = get_tag_meta(data)
                if t_type == "child" and parent_name not in meta:
                    meta[parent_name] = {"type": "parent", "name": parent_name, "parent": "", "image": ""}
                tkey = make_tag_key(name, t_type, parent_name)
                if tkey.lower() not in {x.lower() for x in meta.keys()}:
                    meta[tkey] = {
                        "type": t_type,
                        "name": name,
                        "parent": parent_name if t_type == "child" else "",
                        "image": "",
                    }
                    save_tags_data(data)
                self._send_json({"ok": True, "key": tkey, **build_tags_summary()})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/tags/aliases":
            try:
                req = self._read_json()
                tag_key = str(req.get("key") or req.get("tag") or "").strip()
                raw_aliases = req.get("aliases", [])
                if not tag_key:
                    self._send_json({"ok": False, "error": "缺少標籤鍵值。"}, status=400)
                    return
                if isinstance(raw_aliases, str):
                    parts = re.split(r"[\r\n,，;；]+", raw_aliases)
                elif isinstance(raw_aliases, list):
                    parts = [str(x) for x in raw_aliases]
                else:
                    parts = []
                clean_aliases = []
                seen = set()
                for x in parts:
                    s = x.strip()
                    if s and s.lower() not in seen:
                        seen.add(s.lower())
                        clean_aliases.append(s)

                data = load_tags_data()
                meta = get_tag_meta(data)
                cur = normalize_tag_meta_entry(meta.get(tag_key), tag_key)
                cur["aliases"] = clean_aliases
                meta[tag_key] = cur
                save_tags_data(data)
                self._send_json({"ok": True, "key": tag_key, "aliases": clean_aliases, **build_tags_summary()})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/tags/rename":
            try:
                req = self._read_json()
                old_key = str(req.get("key") or req.get("old_name") or "").strip()
                new_name = str(req.get("new_name", "")).strip()
                if not old_key or not new_name:
                    self._send_json({"ok": False, "error": "請輸入原本與新的標籤名稱。"}, status=400)
                    return
                if "/" in new_name:
                    self._send_json({"ok": False, "error": "標籤名稱請勿包含斜線「/」。"}, status=400)
                    return

                data = load_tags_data()
                meta = get_tag_meta(data)
                old_entry = normalize_tag_meta_entry(meta.pop(old_key, None), old_key)
                if old_entry["type"] == "child":
                    new_key = make_tag_key(new_name, "child", old_entry["parent"])
                    key_map = {old_key: new_key}
                    new_entry = {
                        "type": "child",
                        "name": new_name,
                        "parent": old_entry["parent"],
                        "image": old_entry["image"],
                    }
                else:
                    new_key = make_tag_key(new_name, "parent", "")
                    key_map = {old_key: new_key}
                    new_entry = {
                        "type": "parent",
                        "name": new_name,
                        "parent": "",
                        "image": old_entry["image"],
                    }
                    for tk, tv in list(meta.items()):
                        entry = normalize_tag_meta_entry(tv, tk)
                        if entry["type"] == "child" and entry["parent"] == old_entry["name"]:
                            meta.pop(tk, None)
                            nk = make_tag_key(entry["name"], "child", new_name)
                            key_map[tk] = nk
                            entry["parent"] = new_name
                            if nk in meta:
                                existing = normalize_tag_meta_entry(meta[nk], nk)
                                if entry["image"] and not existing["image"]:
                                    existing["image"] = entry["image"]
                                elif entry["image"]:
                                    remove_tag_image_file(entry["image"])
                                meta[nk] = existing
                            else:
                                meta[nk] = entry

                if new_key not in meta:
                    meta[new_key] = new_entry
                else:
                    target_meta = normalize_tag_meta_entry(meta[new_key], new_key)
                    if new_entry.get("image"):
                        if not target_meta.get("image"):
                            target_meta["image"] = new_entry["image"]
                        else:
                            remove_tag_image_file(new_entry["image"])
                    meta[new_key] = target_meta

                changed_files = 0
                for rel_path, tlist in list(data.items()):
                    if rel_path == TAGS_META_KEY or not isinstance(tlist, list):
                        continue
                    updated = []
                    seen = set()
                    hit = False
                    for raw_t in tlist:
                        ts = str(raw_t).strip()
                        mapped = key_map.get(ts, ts)
                        if mapped != ts:
                            hit = True
                        if mapped and mapped.lower() not in seen:
                            seen.add(mapped.lower())
                            updated.append(mapped)
                    if hit:
                        data[rel_path] = updated
                        changed_files += 1

                save_tags_data(data)
                self._send_json({"ok": True, "changed_files": changed_files, **build_tags_summary()})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/tags/delete":
            try:
                req = self._read_json()
                del_key = str(req.get("key") or req.get("name") or "").strip()
                if not del_key:
                    self._send_json({"ok": False, "error": "缺少標籤鍵值。"}, status=400)
                    return
                data = load_tags_data()
                meta = get_tag_meta(data)
                old_raw = meta.pop(del_key, None)
                old_entry = normalize_tag_meta_entry(old_raw, del_key)
                if old_entry.get("image"):
                    remove_tag_image_file(old_entry["image"])

                key_map: dict[str, str] = {}
                if old_entry["type"] == "parent":
                    for tk, tv in list(meta.items()):
                        entry = normalize_tag_meta_entry(tv, tk)
                        if entry["type"] == "child" and entry["parent"] == old_entry["name"]:
                            meta.pop(tk, None)
                            promoted_key = entry["name"]
                            key_map[tk] = promoted_key
                            entry["type"] = "parent"
                            entry["parent"] = ""
                            if promoted_key not in meta:
                                meta[promoted_key] = entry
                            elif entry.get("image"):
                                target_meta = normalize_tag_meta_entry(meta[promoted_key], promoted_key)
                                if not target_meta.get("image"):
                                    target_meta["image"] = entry["image"]
                                    meta[promoted_key] = target_meta
                                else:
                                    remove_tag_image_file(entry["image"])

                changed_files = 0
                for rel_path in list(data.keys()):
                    if rel_path == TAGS_META_KEY:
                        continue
                    tlist = data.get(rel_path, [])
                    if not isinstance(tlist, list):
                        continue
                    updated = []
                    seen = set()
                    hit = False
                    for raw_t in tlist:
                        ts = str(raw_t).strip()
                        if ts == del_key:
                            hit = True
                            continue
                        mapped = key_map.get(ts, ts)
                        if mapped != ts:
                            hit = True
                        if mapped and mapped.lower() not in seen:
                            seen.add(mapped.lower())
                            updated.append(mapped)
                    if hit:
                        changed_files += 1
                        if updated:
                            data[rel_path] = updated
                        else:
                            data.pop(rel_path, None)
                save_tags_data(data)
                self._send_json({"ok": True, "changed_files": changed_files, **build_tags_summary()})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/tags/upload-image":
            try:
                req = self._read_json()
                tag_key = str(req.get("key") or req.get("tag") or "").strip()
                orig_name = str(req.get("filename", "")).strip()
                data_url = str(req.get("data_url", "")).strip()
                if not tag_key or not data_url:
                    self._send_json({"ok": False, "error": "缺少標籤鍵值或圖片資料。"}, status=400)
                    return
                if "," not in data_url or not data_url.startswith("data:image/"):
                    self._send_json({"ok": False, "error": "不支援的圖片格式。"}, status=400)
                    return
                header, b64 = data_url.split(",", 1)
                raw_bytes = base64.b64decode(b64)
                if len(raw_bytes) > 15 * 1024 * 1024:
                    self._send_json({"ok": False, "error": "圖片檔案過大（上限 15 MB）。"}, status=400)
                    return
                ext = Path(orig_name).suffix.lower() if orig_name else ""
                if not ext:
                    if "png" in header:
                        ext = ".png"
                    elif "webp" in header:
                        ext = ".webp"
                    elif "gif" in header:
                        ext = ".gif"
                    else:
                        ext = ".jpg"

                TAG_IMGS_DIR.mkdir(parents=True, exist_ok=True)
                fname = make_tag_image_filename(tag_key, ext)
                (TAG_IMGS_DIR / fname).write_bytes(raw_bytes)

                data = load_tags_data()
                meta = get_tag_meta(data)
                cur_entry = normalize_tag_meta_entry(meta.get(tag_key), tag_key)
                if cur_entry.get("image"):
                    remove_tag_image_file(cur_entry["image"])
                cur_entry["image"] = fname
                meta[tag_key] = cur_entry
                save_tags_data(data)
                self._send_json({"ok": True, "key": tag_key, "image": fname, **build_tags_summary()})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/tags/set-image-from-album":
            try:
                req = self._read_json()
                tag_key = str(req.get("key") or req.get("tag") or "").strip()
                rel_path = str(req.get("path", "")).replace("\\", "/").strip().lstrip("/")
                if not tag_key or not rel_path:
                    self._send_json({"ok": False, "error": "缺少標籤鍵值或照片路徑。"}, status=400)
                    return
                src = resolve_safe_media_path(rel_path)
                if not src or src.suffix.lower() not in IMAGE_EXTS:
                    self._send_json({"ok": False, "error": "只能選擇相簿中的圖片作為標籤封面。"}, status=400)
                    return
                TAG_IMGS_DIR.mkdir(parents=True, exist_ok=True)
                fname = make_tag_image_filename(tag_key, src.suffix)
                shutil.copy2(str(src), str(TAG_IMGS_DIR / fname))

                data = load_tags_data()
                meta = get_tag_meta(data)
                cur_entry = normalize_tag_meta_entry(meta.get(tag_key), tag_key)
                if cur_entry.get("image"):
                    remove_tag_image_file(cur_entry["image"])
                cur_entry["image"] = fname
                meta[tag_key] = cur_entry
                save_tags_data(data)
                self._send_json({"ok": True, "key": tag_key, "image": fname, **build_tags_summary()})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/tags/remove-image":
            try:
                req = self._read_json()
                tag_key = str(req.get("key") or req.get("tag") or "").strip()
                if not tag_key:
                    self._send_json({"ok": False, "error": "缺少標籤鍵值。"}, status=400)
                    return
                data = load_tags_data()
                meta = get_tag_meta(data)
                cur_entry = normalize_tag_meta_entry(meta.get(tag_key), tag_key)
                if cur_entry.get("image"):
                    remove_tag_image_file(cur_entry["image"])
                    cur_entry["image"] = ""
                    meta[tag_key] = cur_entry
                    save_tags_data(data)
                self._send_json({"ok": True, **build_tags_summary()})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, status=500)
            return

        if path == "/api/album/tags":
            try:
                req = self._read_json()
                rel_path = str(req.get("path", "")).replace("\\", "/").strip().lstrip("/")
                raw_tags = req.get("tags", [])
                new_tag_meta = req.get("new_tag_meta", {})
                if not isinstance(new_tag_meta, dict):
                    new_tag_meta = {}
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

                data = load_tags_data()
                meta = get_tag_meta(data)
                existing_lower = {str(k).strip().lower() for k in meta.keys()}
                for k, v in data.items():
                    if k != TAGS_META_KEY and isinstance(v, list):
                        for t in v:
                            existing_lower.add(str(t).strip().lower())

                created_tags = []
                for tk in clean_tags:
                    if tk.lower() not in existing_lower:
                        supplied = new_tag_meta.get(tk)
                        entry = normalize_tag_meta_entry(supplied, tk)
                        if entry["type"] == "child" and entry["parent"] and entry["parent"] not in meta:
                            meta[entry["parent"]] = {
                                "type": "parent",
                                "name": entry["parent"],
                                "parent": "",
                                "image": "",
                            }
                        meta[tk] = entry
                        existing_lower.add(tk.lower())
                        created_tags.append({"key": tk, "name": entry["name"], "parent": entry["parent"], "type": entry["type"]})
                    elif tk not in meta:
                        meta[tk] = normalize_tag_meta_entry({}, tk)

                if clean_tags:
                    data[rel_path] = clean_tags
                else:
                    data.pop(rel_path, None)
                save_tags_data(data)

                tag_meta, parent_tags, tag_items = build_tag_meta_payload(meta)
                all_tags = sorted(
                    set(meta.keys())
                    | {
                        str(t).strip()
                        for k, lst in data.items()
                        if k != TAGS_META_KEY and isinstance(lst, list)
                        for t in lst
                        if str(t).strip()
                    }
                )

                self._send_json({
                    "ok": True,
                    "path": rel_path,
                    "tags": clean_tags,
                    "created_tags": created_tags,
                    "all_tags": all_tags,
                    "tag_meta": tag_meta,
                    "tag_items": tag_items,
                    "parent_tags": parent_tags,
                })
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
