import base64
import json
import os
import re
import shutil
import threading
import time
import uuid
from pathlib import Path

from .common import (
    PICTURE_DIR_NAME,
    TagError,
    WEB_DIR,
    atomic_write_json,
    clean_tag,
    file_mtime,
    is_image,
    make_thumb,
    natural_key,
)

TAG_FILE_NAME = "photo_tags.json"
MERGED_ANCHORS_FILE = ".merged_anchors.json"
TRASH_DIR_NAME = ".trash"
TRASH_META_FILE = ".trash_meta.json"
TAG_LOCK = threading.Lock()
ANCHOR_LOCK = threading.Lock()
TRASH_LOCK = threading.Lock()
TAG_MAX_LEN = 40
TAG_MAX_PER_PHOTO = 30

VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi", ".ogv"}


def is_video(path: Path) -> bool:
    return path.suffix.lower() in VIDEO_EXTS


def is_media(path: Path) -> bool:
    return is_image(path) or is_video(path)


_TAG_CACHE = {"sig": None, "photos": None}


def _tag_sig(path: Path):
    try:
        st = os.stat(path)
        return (st.st_mtime_ns, st.st_size)
    except FileNotFoundError:
        return None


def _anchors_path(folder: Path) -> Path:
    return folder / MERGED_ANCHORS_FILE


def _load_folder_anchors(folder: Path) -> dict:
    p = _anchors_path(folder)
    if not p.is_file():
        return {"version": 1, "anchors": {}}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("anchors"), dict):
            return data
    except (OSError, ValueError):
        pass
    return {"version": 1, "anchors": {}}


def _save_folder_anchors(folder: Path, data: dict) -> None:
    anchors = data.get("anchors") if isinstance(data, dict) else None
    if not anchors:
        p = _anchors_path(folder)
        if p.is_file():
            try:
                p.unlink()
            except OSError:
                pass
        return
    atomic_write_json(
        _anchors_path(folder),
        {"version": 1, "anchors": anchors},
        indent=2,
    )


def _save_merged_anchor(folder: Path, dst_rel: str, src_rels: list[str], mtime: float | None) -> None:
    if not src_rels:
        return
    with ANCHOR_LOCK:
        data = _load_folder_anchors(folder)
        anchors = data["anchors"]
        anchors[dst_rel] = {
            "sources": list(src_rels),
            "mtime": mtime,
            "updated_at": time.strftime("%Y-%m-%d %H:%M"),
        }
        _save_folder_anchors(folder, data)


def _remap_folder_anchors(folder: Path, root: Path, old_to_new: dict[str, str]) -> None:
    if not old_to_new:
        return
    with ANCHOR_LOCK:
        data = _load_folder_anchors(folder)
        anchors = data.get("anchors") or {}
        if not anchors:
            return
        new_anchors = {}
        for merged_rel, info in anchors.items():
            if not isinstance(info, dict):
                continue
            mapped_merged = old_to_new.get(merged_rel, merged_rel)
            srcs = [old_to_new.get(s, s) for s in (info.get("sources") or []) if isinstance(s, str)]
            new_anchors[mapped_merged] = {**info, "sources": srcs}
        data["anchors"] = new_anchors
        _save_folder_anchors(folder, data)


def _prune_folder_anchors_for_deleted(root: Path, deleted_rels: list[str]) -> None:
    if not deleted_rels:
        return
    deleted_set = set(deleted_rels)
    folders: set[Path] = set()
    for rel in deleted_rels:
        p = (root / rel).parent
        if p.is_dir():
            folders.add(p)
    for folder in folders:
        with ANCHOR_LOCK:
            data = _load_folder_anchors(folder)
            anchors = data.get("anchors") or {}
            if not anchors:
                continue
            changed = False
            for merged_rel in list(anchors.keys()):
                if merged_rel in deleted_set:
                    anchors.pop(merged_rel, None)
                    changed = True
                    continue
                info = anchors.get(merged_rel) or {}
                srcs = info.get("sources") or []
                filtered = [s for s in srcs if s not in deleted_set]
                if len(filtered) != len(srcs):
                    if filtered:
                        anchors[merged_rel] = {**info, "sources": filtered}
                    else:
                        anchors.pop(merged_rel, None)
                    changed = True
            if changed:
                _save_folder_anchors(folder, data)


def load_merged_anchors(root: Path, safe_resolver=None, folder_rel: str | None = None) -> dict[str, list[str]]:
    """回傳 {merged_rel: [source_rel, ...]}，供 /api/images 併入回應。"""
    target_dirs: list[Path] = []
    if folder_rel:
        p = safe_resolver(folder_rel) if safe_resolver else (root / folder_rel)
        if p is not None and p.is_dir():
            target_dirs.append(p)
    else:
        target_dirs.append(root)
        try:
            for d in root.iterdir():
                if d.is_dir() and not d.name.startswith(".") and d.resolve() != WEB_DIR:
                    target_dirs.append(d)
        except OSError:
            pass

    out: dict[str, list[str]] = {}
    for folder in target_dirs:
        with ANCHOR_LOCK:
            data = _load_folder_anchors(folder)
        anchors = data.get("anchors") or {}
        for merged_rel, info in anchors.items():
            if not isinstance(merged_rel, str) or not isinstance(info, dict):
                continue
            srcs = [s for s in (info.get("sources") or []) if isinstance(s, str) and s]
            if srcs:
                out[merged_rel] = srcs
    return out


def _trash_dir(root: Path) -> Path:
    return root / TRASH_DIR_NAME


def _trash_meta_path(root: Path) -> Path:
    return _trash_dir(root) / TRASH_META_FILE


def _load_trash_meta(root: Path) -> dict:
    p = _trash_meta_path(root)
    if not p.is_file():
        return {"items": {}}
    try:
        with open(p, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("items"), dict):
            return data
    except (OSError, ValueError):
        pass
    return {"items": {}}


def _save_trash_meta(root: Path, meta: dict):
    td = _trash_dir(root)
    td.mkdir(parents=True, exist_ok=True)
    atomic_write_json(_trash_meta_path(root), meta, indent=2)


def load_tags(root: Path):
    path = root / TAG_FILE_NAME
    sig = _tag_sig(path)
    if sig is None:
        _TAG_CACHE.update(sig=None, photos=None)
        return {}
    if _TAG_CACHE["sig"] == sig and _TAG_CACHE["photos"] is not None:
        return _TAG_CACHE["photos"]
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as e:
        raise TagError(500, f"讀不了 {TAG_FILE_NAME}（{e}）。為了不弄丟標籤，程式不會覆蓋它，請修好或改名這個檔案後再試。") from e
    photos = data.get("photos") if isinstance(data, dict) else None
    if not isinstance(photos, dict):
        raise TagError(500, f"{TAG_FILE_NAME} 的格式不正確。為了不弄丟標籤，程式不會覆蓋它，請修好或改名這個檔案後再試。")
    out = {}
    for k, v in photos.items():
        if isinstance(k, str) and isinstance(v, list):
            tags = [t for t in v if isinstance(t, str) and t]
            if tags:
                out[k] = tags
    _TAG_CACHE.update(sig=sig, photos=out)
    return out


def save_tags(root: Path, photos):
    data = {"version": 1, "photos": {k: photos[k] for k in sorted(photos) if photos[k]}}
    path = root / TAG_FILE_NAME
    _TAG_CACHE.update(sig=None, photos=None)
    atomic_write_json(path, data, indent=1)
    _TAG_CACHE.update(sig=_tag_sig(path), photos=data["photos"])


def apply_tags(root: Path, files, add, remove):
    with TAG_LOCK:
        photos = dict(load_tags(root))
        canon = {}
        for tags in photos.values():
            for t in tags:
                canon.setdefault(t.casefold(), t)
        add = [canon.setdefault(t.casefold(), t) for t in add]
        rm = {t.casefold() for t in remove}
        updated = {}
        for rel in files:
            cur = [t for t in photos.get(rel, []) if t.casefold() not in rm]
            have = {t.casefold() for t in cur}
            for t in add:
                if t.casefold() not in have:
                    cur.append(t)
                    have.add(t.casefold())
            if len(cur) > TAG_MAX_PER_PHOTO:
                raise TagError(400, f"每個檔案最多 {TAG_MAX_PER_PHOTO} 個標籤：{rel}")
            cur.sort(key=str.casefold)
            updated[rel] = cur
        if any(updated[r] != photos.get(r, []) for r in updated):
            for rel, cur in updated.items():
                if cur:
                    photos[rel] = cur
                else:
                    photos.pop(rel, None)
            save_tags(root, photos)
        return updated


def handle_tags_apply(root: Path, safe_resolver, body: dict):
    paths = body.get("paths")
    add = body.get("add", [])
    remove = body.get("remove", [])
    if not isinstance(paths, list) or not paths or len(paths) > 5000 or not all(isinstance(x, str) for x in paths):
        raise TagError(400, "請先選取檔案")
    for lst in (add, remove):
        if not isinstance(lst, list) or len(lst) > 50 or not all(isinstance(x, str) for x in lst):
            raise TagError(400, "標籤格式不正確")
    add = [t for t in map(clean_tag, add) if t]
    remove = [t for t in map(clean_tag, remove) if t]
    if not add and not remove:
        raise TagError(400, "請輸入標籤")
    for t in add + remove:
        if len(t) > TAG_MAX_LEN:
            raise TagError(400, f"標籤太長，最多 {TAG_MAX_LEN} 個字：{t[:12]}…")
    files, seen = [], set()
    for rp in paths:
        p = safe_resolver(rp)
        if p is None or not p.is_file() or not is_media(p) or p == WEB_DIR or WEB_DIR in p.parents:
            raise TagError(400, f"不是可以加標籤的媒體檔案：{rp}")
        rel = p.relative_to(root).as_posix()
        if rel not in seen:
            seen.add(rel)
            files.append(rel)
    return {"updated": apply_tags(root, files, add, remove)}


def _collect_all_tag_keys(photos: dict, images: dict, exclude_key: str | None = None) -> set[str]:
    keys: set[str] = set()
    for tag_list in (photos or {}).values():
        if not isinstance(tag_list, list):
            continue
        for t in tag_list:
            k = str(t or "").strip().casefold()
            if k and k != exclude_key:
                keys.add(k)
    for t in (images or {}).keys():
        k = str(t or "").strip().casefold()
        if k and k != exclude_key:
            keys.add(k)
    return keys


def handle_tags_rename(root: Path, body: dict) -> dict:
    """重新命名標籤並同步更新照片標籤、標籤封面圖與垃圾桶中繼資料；預設禁止重複標籤。"""
    old_tag = clean_tag(str(body.get("old_tag") or ""))
    new_tag = clean_tag(str(body.get("new_tag") or ""))
    allow_duplicate = bool(body.get("allow_duplicate", False))

    if not old_tag or not new_tag:
        raise TagError(400, "舊標籤與新標籤名稱不可為空")
    if len(new_tag) > TAG_MAX_LEN:
        raise TagError(400, f"標籤太長，最多 {TAG_MAX_LEN} 個字：{new_tag[:12]}…")

    old_key = old_tag.casefold()
    new_key = new_tag.casefold()

    with TAG_LOCK:
        photos = dict(load_tags(root))
        meta = load_tag_meta(root)
        images = dict(meta.get("images") or {})

        if old_tag == new_tag:
            return {"ok": True, "count": 0, "new_tag": new_tag}

        if not allow_duplicate:
            existing_keys = _collect_all_tag_keys(photos, images, exclude_key=old_key)
            if new_key in existing_keys:
                raise TagError(409, f"標籤「{new_tag}」已存在，禁止重複標籤")

        updated_count = 0
        new_photos = {}
        for rel, tag_list in photos.items():
            if not isinstance(tag_list, list):
                continue
            changed = False
            mapped = []
            for t in tag_list:
                if str(t or "").strip().casefold() == old_key:
                    mapped.append(new_tag)
                    changed = True
                else:
                    mapped.append(t)
            if changed:
                deduped = []
                seen = set()
                for t in mapped:
                    k = str(t or "").strip().casefold()
                    if k and k not in seen:
                        seen.add(k)
                        deduped.append(t)
                deduped.sort(key=str.casefold)
                if len(deduped) > TAG_MAX_PER_PHOTO:
                    raise TagError(400, f"每個檔案最多 {TAG_MAX_PER_PHOTO} 個標籤：{rel}")
                new_photos[rel] = deduped
                updated_count += 1
            else:
                new_photos[rel] = tag_list

        if updated_count:
            save_tags(root, new_photos)

        matched_img_keys = [k for k in images if str(k or "").strip().casefold() == old_key]
        if matched_img_keys:
            for k in matched_img_keys:
                fname = images.pop(k)
                if new_tag not in images:
                    images[new_tag] = fname
            atomic_write_json(_tag_meta_path(root), {"images": images}, indent=2)

    with TRASH_LOCK:
        tmeta = _load_trash_meta(root)
        titems = tmeta.get("items") or {}
        t_changed = False
        for info in titems.values():
            if not isinstance(info, dict):
                continue
            tlist = info.get("tags")
            if not isinstance(tlist, list):
                continue
            if any(str(t or "").strip().casefold() == old_key for t in tlist):
                next_t = [new_tag if str(t or "").strip().casefold() == old_key else t for t in tlist]
                deduped = []
                seen = set()
                for t in next_t:
                    k = str(t or "").strip().casefold()
                    if k and k not in seen:
                        seen.add(k)
                        deduped.append(t)
                deduped.sort(key=str.casefold)
                info["tags"] = deduped
                t_changed = True
        if t_changed:
            _save_trash_meta(root, tmeta)

    return {"ok": True, "count": updated_count, "old_tag": old_tag, "new_tag": new_tag}


def handle_tags_delete(root: Path, body: dict) -> dict:
    """刪除標籤並同步從照片、標籤封面圖（含實體檔案）與垃圾桶中繼資料移除。"""
    target_tag = clean_tag(str(body.get("tag") or ""))
    if not target_tag:
        raise TagError(400, "標籤名稱不可為空")

    target_key = target_tag.casefold()
    img_dir = _tag_images_dir(root)

    with TAG_LOCK:
        photos = dict(load_tags(root))
        removed_count = 0
        new_photos = {}
        for rel, tag_list in photos.items():
            if not isinstance(tag_list, list):
                continue
            filtered = [t for t in tag_list if str(t or "").strip().casefold() != target_key]
            if len(filtered) != len(tag_list):
                removed_count += 1
            if filtered:
                new_photos[rel] = filtered
        if removed_count:
            save_tags(root, new_photos)

        meta = load_tag_meta(root)
        images = dict(meta.get("images") or {})
        matched_keys = [k for k in images if str(k or "").strip().casefold() == target_key]
        if matched_keys:
            for k in matched_keys:
                fname = images.pop(k)
                if fname and (img_dir / fname).is_file():
                    try:
                        (img_dir / fname).unlink()
                    except OSError:
                        pass
            atomic_write_json(_tag_meta_path(root), {"images": images}, indent=2)

    with TRASH_LOCK:
        tmeta = _load_trash_meta(root)
        titems = tmeta.get("items") or {}
        t_changed = False
        for info in titems.values():
            if not isinstance(info, dict):
                continue
            tlist = info.get("tags")
            if not isinstance(tlist, list):
                continue
            filtered = [t for t in tlist if str(t or "").strip().casefold() != target_key]
            if len(filtered) != len(tlist):
                info["tags"] = filtered
                t_changed = True
        if t_changed:
            _save_trash_meta(root, tmeta)

    return {"ok": True, "count": removed_count, "tag": target_tag}


def handle_rename_seq(root: Path, safe_resolver, body: dict):
    folder_rel = str(body.get("folder") or "").strip()
    start_num = int(body.get("start") or 1)
    if start_num < 1 or start_num > 100_000:
        raise TagError(400, "起始編號需在 1 到 100000 之間")

    target_dir = safe_resolver(folder_rel) if folder_rel else root
    if target_dir is None or not target_dir.is_dir():
        raise TagError(404, "找不到目標相簿資料夾")

    raw_prefix = body.get("prefix")
    if raw_prefix is None or str(raw_prefix).strip() == "":
        folder_name = target_dir.name or PICTURE_DIR_NAME
        prefix = f"{folder_name}-"
    else:
        prefix = clean_tag(str(raw_prefix))
        if prefix and not prefix.endswith("-"):
            prefix = f"{prefix}-"

    if re.search(r'[\\/:*?"<>|]', prefix):
        raise TagError(400, "前綴不能包含檔名非法字元")

    items = [p for p in target_dir.iterdir() if p.is_file() and is_media(p)]
    items.sort(key=lambda p: (file_mtime(p), natural_key(p.name)))
    if not items:
        raise TagError(400, "這個相簿沒有可重命名的媒體檔案")

    plans = []
    for idx, src in enumerate(items, start=start_num):
        ext = src.suffix.lower()
        if ext == ".jpeg":
            ext = ".jpg"
        plans.append((src, target_dir / f"{prefix}{idx}{ext}"))

    dst_set = [dst for _, dst in plans]
    if len(dst_set) != len(set(dst_set)):
        raise TagError(400, "目標檔名出現重複，請調整起始編號或前綴")

    staged = []
    try:
        for i, (src, dst) in enumerate(plans):
            tmp = src.parent / f".__tmp_seq_{i}_{os.getpid()}{src.suffix.lower()}"
            os.replace(src, tmp)
            staged.append((tmp, dst, src))

        renamed_pairs = []
        for tmp, dst, orig_src in staged:
            os.replace(tmp, dst)
            old_rel = orig_src.relative_to(root).as_posix()
            new_rel = dst.relative_to(root).as_posix()
            renamed_pairs.append((old_rel, new_rel))
    except Exception as e:
        for tmp, _, orig_src in staged:
            if tmp.exists() and not orig_src.exists():
                try:
                    os.replace(tmp, orig_src)
                except OSError:
                    pass
        raise TagError(500, f"重命名失敗：{e}") from e

    old_to_new = dict(renamed_pairs)
    with TAG_LOCK:
        photos = load_tags(root)
        new_photos = {}
        for rel, tags in photos.items():
            mapped = old_to_new.get(rel, rel)
            if mapped in new_photos:
                merged = list(dict.fromkeys(new_photos[mapped] + tags))
                merged.sort(key=str.casefold)
                new_photos[mapped] = merged
            else:
                new_photos[mapped] = tags
        save_tags(root, new_photos)

    _remap_folder_anchors(target_dir, root, old_to_new)

    make_thumb.cache_clear()
    return {
        "ok": True,
        "count": len(renamed_pairs),
        "prefix": prefix,
        "folder": target_dir.relative_to(root).as_posix() if target_dir != root else "",
        "renamed": [{"from": o, "to": n} for o, n in renamed_pairs],
    }


def handle_save_merged(root: Path, safe_resolver, body: dict) -> dict:
    """儲存合成後的圖片，並沿用來源照片原本的貼文時間（mtime）、標籤與錨點記錄。"""
    folder_rel = str(body.get("folder") or "").strip()
    filename = Path(str(body.get("filename") or "").strip()).name
    data_url = str(body.get("data_url") or "")
    source_paths = body.get("source_paths") or []
    source_mtimes = body.get("source_mtimes") or []

    if not filename:
        raise TagError(400, "缺少輸出檔名")
    target_dir = safe_resolver(folder_rel) if folder_rel else root
    if target_dir is None or not target_dir.is_dir():
        raise TagError(404, "找不到目標相簿資料夾")

    b64 = data_url.split(",", 1)[1] if "," in data_url else data_url
    try:
        raw = base64.b64decode(b64, validate=True)
    except Exception as e:
        raise TagError(400, f"圖片資料解碼失敗：{e}") from e
    if not raw:
        raise TagError(400, "圖片內容為空")

    dst = (target_dir / filename).resolve()
    try:
        dst.relative_to(target_dir.resolve())
    except ValueError as e:
        raise TagError(400, "無效的輸出路徑") from e
    if not is_image(dst):
        raise TagError(400, "不支援的圖片副檔名")

    src_rels: list[str] = []
    server_mtimes: list[float] = []
    fallback_mtimes: list[float] = []

    if isinstance(source_paths, list):
        seen = set()
        for rp in source_paths:
            if not isinstance(rp, str) or not rp.strip():
                continue
            p = safe_resolver(rp.strip())
            if p is None or not p.is_file():
                continue
            rel = p.relative_to(root).as_posix()
            if rel in seen:
                continue
            seen.add(rel)
            src_rels.append(rel)
            try:
                server_mtimes.append(p.stat().st_mtime)
            except OSError:
                pass

    if isinstance(source_mtimes, list):
        for m in source_mtimes:
            if isinstance(m, (int, float)) and m > 0:
                fallback_mtimes.append(float(m))

    tmp = dst.parent / f".__tmp_merge_{os.getpid()}_{dst.name}"
    with open(tmp, "wb") as f:
        f.write(raw)
    os.replace(tmp, dst)

    base_mtime = max(server_mtimes) if server_mtimes else (max(fallback_mtimes) if fallback_mtimes else None)
    orig_mtime = None
    if base_mtime is not None:
        orig_mtime = base_mtime + 0.001
        os.utime(dst, (orig_mtime, orig_mtime))

    dst_rel = dst.relative_to(root).as_posix()
    with TAG_LOCK:
        photos = dict(load_tags(root))
        merged = list(photos.get(dst_rel, []))
        seen_tags = {t.casefold() for t in merged}
        for rel in src_rels:
            for t in photos.get(rel, []):
                k = t.casefold()
                if k not in seen_tags:
                    seen_tags.add(k)
                    merged.append(t)
        if merged:
            merged.sort(key=str.casefold)
            photos[dst_rel] = merged
            save_tags(root, photos)

    if src_rels:
        _save_merged_anchor(target_dir, dst_rel, src_rels, orig_mtime)

    try:
        make_thumb.cache_clear()
    except Exception:
        pass

    return {
        "ok": True,
        "path": dst_rel,
        "mtime": orig_mtime,
        "source_paths": src_rels,
    }


def _collect_paths_from_body(body: dict) -> list[str]:
    raw_paths = body.get("paths")
    if isinstance(raw_paths, list):
        return [str(x).strip() for x in raw_paths if isinstance(x, str) and str(x).strip()]
    single = str(body.get("path") or "").strip()
    return [single] if single else []


def handle_delete_image(root: Path, safe_resolver, body: dict):
    rels = _collect_paths_from_body(body)
    if not rels:
        raise TagError(400, "缺少要移至垃圾桶的檔案路徑")

    td = _trash_dir(root)
    td.mkdir(parents=True, exist_ok=True)
    moved = []
    errors = []

    with TRASH_LOCK, TAG_LOCK:
        meta = _load_trash_meta(root)
        items_meta = meta["items"]
        photos = dict(load_tags(root))
        tags_changed = False
        now_ts = time.time()

        seen = set()
        for rel in rels:
            if rel in seen:
                continue
            seen.add(rel)
            if rel.startswith(TRASH_DIR_NAME + "/"):
                continue
            target = safe_resolver(rel)
            if target is None or not target.is_file() or not is_media(target):
                errors.append(rel)
                continue
            if target == WEB_DIR or WEB_DIR in target.parents:
                errors.append(rel)
                continue

            norm_rel = target.relative_to(root).as_posix()
            safe_ext = target.suffix.lower()
            trash_name = f"{uuid.uuid4().hex[:12]}_{target.name}"
            dst = td / trash_name
            while dst.exists():
                trash_name = f"{uuid.uuid4().hex[:12]}_{target.name}"
                dst = td / trash_name

            try:
                shutil.move(str(target), str(dst))
            except OSError:
                errors.append(norm_rel)
                continue

            trash_rel = f"{TRASH_DIR_NAME}/{trash_name}"
            old_tags = photos.pop(norm_rel, [])
            if old_tags:
                tags_changed = True

            items_meta[trash_name] = {
                "trash_name": trash_name,
                "trash_path": trash_rel,
                "orig_path": norm_rel,
                "orig_name": target.name,
                "deleted_at": now_ts,
                "tags": old_tags,
                "type": "video" if safe_ext in VIDEO_EXTS else "image",
            }
            moved.append(norm_rel)

        if moved:
            _save_trash_meta(root, meta)
            if tags_changed:
                save_tags(root, photos)

    if not moved:
        raise TagError(404, "找不到可移至垃圾桶的媒體檔案")

    _prune_folder_anchors_for_deleted(root, moved)

    try:
        make_thumb.cache_clear()
    except Exception:
        pass

    return {
        "ok": True,
        "deleted": moved[0] if len(moved) == 1 else moved,
        "moved": moved,
        "count": len(moved),
        "errors": errors,
    }


def list_trash(root: Path) -> dict:
    td = _trash_dir(root)
    if not td.is_dir():
        return {"images": [], "count": 0}

    with TRASH_LOCK:
        meta = _load_trash_meta(root)
        items_meta = meta["items"]
        images = []
        dirty = False

        existing_names = {p.name for p in td.iterdir() if p.is_file() and p.name != TRASH_META_FILE}
        for k in list(items_meta.keys()):
            if k not in existing_names:
                items_meta.pop(k, None)
                dirty = True

        for name in sorted(existing_names):
            p = td / name
            if not is_media(p):
                continue
            info = items_meta.get(name) or {}
            try:
                mtime = info.get("deleted_at") or p.stat().st_mtime
            except OSError:
                mtime = 0
            orig_path = info.get("orig_path") or name
            images.append({
                "path": f"{TRASH_DIR_NAME}/{name}",
                "trash_name": name,
                "name": info.get("orig_name") or name,
                "sub": f"[原：{orig_path}]",
                "orig_path": orig_path,
                "mtime": mtime,
                "type": "video" if is_video(p) else "image",
                "tags": info.get("tags") or [],
            })

        if dirty:
            _save_trash_meta(root, meta)

    images.sort(key=lambda x: x.get("mtime", 0), reverse=True)
    return {"images": images, "count": len(images)}


def handle_restore_images(root: Path, safe_resolver, body: dict) -> dict:
    rels = _collect_paths_from_body(body)
    if not rels:
        raise TagError(400, "請先選取要復原的檔案")

    td = _trash_dir(root)
    if not td.is_dir():
        return {"ok": True, "restored": [], "count": 0}

    restored = []
    with TRASH_LOCK, TAG_LOCK:
        meta = _load_trash_meta(root)
        items_meta = meta["items"]
        photos = dict(load_tags(root))
        tags_changed = False

        for rel in rels:
            trash_name = Path(rel).name
            src = (td / trash_name).resolve()
            try:
                src.relative_to(td.resolve())
            except ValueError:
                continue
            if not src.is_file() or not is_media(src):
                continue

            info = items_meta.pop(trash_name, None) or {}
            orig_rel = str(info.get("orig_path") or info.get("orig_name") or trash_name).strip().lstrip("/")
            dst = (root / orig_rel).resolve()
            try:
                dst.relative_to(root.resolve())
            except ValueError:
                dst = root / Path(orig_rel).name

            dst.parent.mkdir(parents=True, exist_ok=True)
            if dst.exists():
                stem, suf = dst.stem, dst.suffix
                idx = 1
                while dst.exists():
                    dst = dst.with_name(f"{stem}_restored{idx}{suf}")
                    idx += 1

            shutil.move(str(src), str(dst))
            new_rel = dst.relative_to(root).as_posix()
            old_tags = info.get("tags") or []
            if old_tags:
                photos[new_rel] = old_tags
                tags_changed = True
            restored.append({"from": f"{TRASH_DIR_NAME}/{trash_name}", "to": new_rel})

        _save_trash_meta(root, meta)
        if tags_changed:
            save_tags(root, photos)

    try:
        make_thumb.cache_clear()
    except Exception:
        pass

    return {"ok": True, "restored": restored, "count": len(restored)}


def handle_empty_trash(root: Path, body: dict) -> dict:
    td = _trash_dir(root)
    if not td.is_dir():
        return {"ok": True, "removed": 0}

    rels = _collect_paths_from_body(body)
    target_names = {Path(r).name for r in rels} if rels else None
    removed = 0

    with TRASH_LOCK:
        meta = _load_trash_meta(root)
        items_meta = meta["items"]
        for p in list(td.iterdir()):
            if not p.is_file() or p.name == TRASH_META_FILE:
                continue
            if target_names is not None and p.name not in target_names:
                continue
            try:
                p.unlink()
                items_meta.pop(p.name, None)
                removed += 1
            except OSError:
                pass
        _save_trash_meta(root, meta)

    try:
        make_thumb.cache_clear()
    except Exception:
        pass

    return {"ok": True, "removed": removed}


def get_live_tags(root: Path, safe_resolver):
    with TAG_LOCK:
        photos = load_tags(root)
    by_dir = {}
    for rel in photos:
        parts = rel.split("/")
        if rel.startswith("/") or ".." in parts or "\\" in rel or ":" in parts[0]:
            continue
        by_dir.setdefault("/".join(parts[:-1]), []).append((rel, parts[-1]))
    live = {}
    root_s = str(root)
    for d, items in by_dir.items():
        try:
            names = set(os.listdir(os.path.join(root_s, d) if d else root_s))
        except OSError:
            continue
        for rel, base in items:
            if base in names or os.path.isfile(os.path.join(root_s, rel)):
                live[rel] = photos[rel]
    return live


TAG_IMAGES_DIR_NAME = ".tag_images"
TAG_META_FILE = "tag_meta.json"


def _tag_images_dir(root: Path) -> Path:
    return root / TAG_IMAGES_DIR_NAME


def _tag_meta_path(root: Path) -> Path:
    return root / TAG_META_FILE


def load_tag_meta(root: Path) -> dict:
    p = _tag_meta_path(root)
    if not p.is_file():
        return {"images": {}}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("images"), dict):
            return {"images": data["images"]}
    except (OSError, ValueError):
        pass
    return {"images": {}}


def get_tag_images_payload(root: Path) -> dict:
    meta = load_tag_meta(root)
    out = {}
    img_dir = _tag_images_dir(root)
    for tag, fname in meta["images"].items():
        if isinstance(tag, str) and isinstance(fname, str) and (img_dir / fname).is_file():
            out[tag] = f"/api/tags/media/{fname}"
    return {"images": out}


def handle_tag_image(root: Path, body: dict) -> dict:
    tag = clean_tag(str(body.get("tag") or ""))
    if not tag:
        raise TagError(400, "缺少標籤名稱")

    img_dir = _tag_images_dir(root)
    with TAG_LOCK:
        meta = load_tag_meta(root)
        images = meta["images"]

        if body.get("remove"):
            old = images.pop(tag, None)
            if old and (img_dir / old).is_file():
                try:
                    (img_dir / old).unlink()
                except OSError:
                    pass
            atomic_write_json(_tag_meta_path(root), {"images": images}, indent=2)
            return {"ok": True, "removed": True}

        data_url = str(body.get("data_url") or "")
        if not data_url.startswith("data:image/") or ";base64," not in data_url:
            raise TagError(400, "圖片資料格式不正確")

        header, b64 = data_url.split(";base64,", 1)
        mime = header.replace("data:", "", 1).lower()
        ext = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}.get(mime)
        if not ext:
            raise TagError(400, "不支援的圖片格式")

        try:
            raw = base64.b64decode(b64, validate=True)
        except Exception as e:
            raise TagError(400, f"圖片解碼失敗：{e}") from e
        if len(raw) > 15_000_000:
            raise TagError(413, "標籤圖片太大（上限 15 MB）")

        img_dir.mkdir(parents=True, exist_ok=True)
        old = images.get(tag)
        if old and (img_dir / old).is_file():
            try:
                (img_dir / old).unlink()
            except OSError:
                pass

        fname = f"tag_{uuid.uuid4().hex[:12]}{ext}"
        (img_dir / fname).write_bytes(raw)
        images[tag] = fname
        atomic_write_json(_tag_meta_path(root), {"images": images}, indent=2)
        return {"ok": True, "url": f"/api/tags/media/{fname}"}


def resolve_tag_media(root: Path, filename: str) -> Path | None:
    safe_name = os.path.basename(filename or "")
    if not safe_name:
        return None
    img_dir = _tag_images_dir(root).resolve()
    p = (img_dir / safe_name).resolve()
    try:
        p.relative_to(img_dir)
    except ValueError:
        return None
    return p if p.is_file() else None