"""
Twitter (X) 媒體下載器 (gallery-dl 核心)

路徑配置（自動相對於專案根目錄 MyWeb/）：
- Cookie 路徑：Data/Code Data/x.com_cookies.txt
- 去重資料庫：Data/Code Data/twitter_archives/<account>.sqlite3（每個帳號獨立一顆）
- 帳號清單  ：Data/Code Data/twitter_accounts.json
- 輸出目錄  ：Data/Picture Data/Twitter/
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Callable, Optional
from urllib.parse import quote

BASE_DIR = Path(__file__).resolve().parents[3]
CODE_DATA_DIR = BASE_DIR / "Data" / "Code Data"
COOKIE_PATH = CODE_DATA_DIR / "x.com_cookies.txt"
ARCHIVE_DIR = CODE_DATA_DIR / "twitter_archives"
ACCOUNTS_JSON_PATH = CODE_DATA_DIR / "twitter_accounts.json"
OUTPUT_DIR = BASE_DIR / "Data" / "Picture Data" / "Twitter"


def find_gallery_dl() -> Optional[str]:
    return shutil.which("gallery-dl")


def check_environment() -> dict:
    gd = find_gallery_dl()
    return {
        "gallery_dl_installed": bool(gd),
        "gallery_dl_path": gd or "",
        "cookie_exists": COOKIE_PATH.exists(),
        "cookie_path": str(COOKIE_PATH),
        "archive_dir": str(ARCHIVE_DIR),
        "accounts_json_path": str(ACCOUNTS_JSON_PATH),
        "output_dir": str(OUTPUT_DIR),
    }


def load_accounts() -> list[dict]:
    """讀取本機追蹤帳號清單（Data/Code Data/twitter_accounts.json）。"""
    if not ACCOUNTS_JSON_PATH.exists():
        return []
    try:
        raw = json.loads(ACCOUNTS_JSON_PATH.read_text(encoding="utf-8"))
        if isinstance(raw, list):
            return raw
    except Exception:
        pass
    return []


def save_accounts(accounts: list[dict]) -> None:
    CODE_DATA_DIR.mkdir(parents=True, exist_ok=True)
    ACCOUNTS_JSON_PATH.write_text(
        json.dumps(accounts, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def merge_accounts(new_items: list, source: str = "手動新增") -> dict:
    """
    合併新帳號進清單（自動忽略大小寫去重）。
    new_items 元素可為字串 handle，或包含 {handle, display_name, avatar, banner} 的 dict。
    若帳號已存在且新資料帶有頭貼／背景／顯示名稱，會自動補齊更新。
    """
    existing = load_accounts()
    by_key = {str(item.get("handle", "")).lower(): item for item in existing}
    added = []
    updated = 0
    now = time.strftime("%Y-%m-%d %H:%M")

    for raw in new_items:
        if isinstance(raw, dict):
            handle_raw = str(raw.get("handle", ""))
            display_name = str(raw.get("display_name") or "").strip()
            avatar = str(raw.get("avatar") or "").strip()
            banner = str(raw.get("banner") or "").strip()
        else:
            handle_raw = str(raw)
            display_name = ""
            avatar = ""
            banner = ""

        handle = handle_raw.strip().lstrip("@").strip("/")
        if not handle or not re.match(r"^[A-Za-z0-9_]{1,50}$", handle):
            continue
        key = handle.lower()
        if key in by_key:
            cur = by_key[key]
            changed = False
            if display_name and cur.get("display_name") != display_name:
                cur["display_name"] = display_name
                changed = True
            if avatar and cur.get("avatar") != avatar:
                cur["avatar"] = avatar
                changed = True
            if banner and cur.get("banner") != banner:
                cur["banner"] = banner
                changed = True
            if changed:
                updated += 1
            continue

        entry = {
            "handle": handle,
            "display_name": display_name,
            "avatar": avatar,
            "banner": banner,
            "source": source,
            "added_at": now,
        }
        existing.append(entry)
        by_key[key] = entry
        added.append(entry)

    save_accounts(existing)
    return {
        "added_count": len(added),
        "updated_count": updated,
        "total_count": len(existing),
        "added": added,
        "accounts": existing,
    }


def mark_account_downloaded(target: str) -> Optional[str]:
    """記錄某帳號最後下載時間（last_downloaded_at），供前端排序使用。"""
    raw = (target or "").strip()
    if not raw:
        return None
    if raw.startswith("http://") or raw.startswith("https://"):
        m = re.match(r"https?://(?:www\.)?(?:x|twitter)\.com/([A-Za-z0-9_]{1,50})", raw, re.IGNORECASE)
        if not m or m.group(1).lower() in {"i", "home", "search", "explore"}:
            return None
        handle = m.group(1)
    else:
        handle = raw.lstrip("@").strip("/")
        if not re.match(r"^[A-Za-z0-9_]{1,50}$", handle):
            return None

    accounts = load_accounts()
    key = handle.lower()
    now_ts = time.time()
    now_str = time.strftime("%Y-%m-%d %H:%M")
    found = False
    for item in accounts:
        if str(item.get("handle", "")).lower() == key:
            item["last_downloaded_at"] = now_ts
            item["last_downloaded_text"] = now_str
            found = True
            break
    if found:
        save_accounts(accounts)
    return handle


def remove_account(handle: str) -> list[dict]:
    target = handle.strip().lstrip("@").lower()
    accounts = [a for a in load_accounts() if str(a.get("handle", "")).lower() != target]
    save_accounts(accounts)
    return accounts


def normalize_list_url(list_input: str) -> tuple[str, str]:
    """回傳 (list_id, members_url)。gallery-dl 的追蹤清單成員專用網址為 /i/lists/<id>/members。"""
    raw = (list_input or "").strip()
    if not raw:
        raise ValueError("請輸入 Twitter 追蹤清單（List）網址或 ID。")
    m_id = re.search(r"(\d{6,})", raw)
    if re.match(r"^\d+$", raw):
        lid = raw
        return lid, f"https://x.com/i/lists/{lid}/members"
    m = re.search(r"(?:x|twitter)\.com/i/lists/(\d+)", raw, re.IGNORECASE)
    if m:
        lid = m.group(1)
        return lid, f"https://x.com/i/lists/{lid}/members"
    if raw.startswith("http://") or raw.startswith("https://"):
        base = raw.split("?")[0].rstrip("/")
        if not base.endswith("/members"):
            base = base + "/members"
        return (m_id.group(1) if m_id else ""), base
    raise ValueError("無法辨識的追蹤清單格式，請貼上例如 https://x.com/i/lists/1234567890 的網址或純數字 ID。")


def _upgrade_avatar_url(url: str) -> str:
    """將 Twitter _normal 小頭貼網址升級為較清晰的 _200x200。"""
    u = (url or "").strip()
    if not u:
        return ""
    return re.sub(r"_normal(\.[A-Za-z0-9]+)$", r"_200x200\1", u)


def _extract_profiles_from_json_text(raw_out: str, on_diag: Optional[Callable[[str], None]] = None) -> list[dict]:
    """
    從 gallery-dl --dump-json 輸出精準萃取不重複的帳號資料：
    {handle, display_name, avatar, banner}
    只採信真正的 `screen_name`（避免把 X 職業分類如 {"id": ..., "name": "Artist"} 誤當帳號）。
    """
    RESERVED = {
        "i", "home", "search", "explore", "settings", "messages",
        "notifications", "compose", "login", "intent", "lists", "members",
        "media", "status", "user", "twitter", "x",
    }

    profiles: dict[str, dict] = {}
    fallback_handles: list[str] = []

    def upsert(handle: object, display_name: object = "", avatar: object = "", banner: object = "") -> None:
        if not isinstance(handle, str):
            return
        h = handle.strip().lstrip("@")
        if not h or h.lower() in RESERVED or not re.match(r"^[A-Za-z0-9_]{1,50}$", h):
            return
        key = h.lower()
        dn = display_name.strip() if isinstance(display_name, str) else ""
        av = _upgrade_avatar_url(avatar) if isinstance(avatar, str) else ""
        bn = banner.strip() if isinstance(banner, str) else ""

        if key not in profiles:
            profiles[key] = {
                "handle": h,
                "display_name": dn,
                "avatar": av,
                "banner": bn,
            }
        else:
            cur = profiles[key]
            if dn and not cur["display_name"]:
                cur["display_name"] = dn
            if av and not cur["avatar"]:
                cur["avatar"] = av
            if bn and not cur["banner"]:
                cur["banner"] = bn

    def pull_profile_fields(obj: dict) -> tuple[str, str, str]:
        core = obj.get("core") if isinstance(obj.get("core"), dict) else {}
        legacy = obj.get("legacy") if isinstance(obj.get("legacy"), dict) else {}
        av_obj = obj.get("avatar") if isinstance(obj.get("avatar"), dict) else {}

        dn = (
            obj.get("nick")
            or core.get("name")
            or legacy.get("name")
            or ""
        )
        av = (
            obj.get("profile_image")
            or obj.get("profile_image_url_https")
            or obj.get("profile_image_url")
            or legacy.get("profile_image_url_https")
            or legacy.get("profile_image_url")
            or av_obj.get("image_url")
            or ""
        )
        bn = (
            obj.get("profile_banner")
            or obj.get("profile_banner_url")
            or obj.get("banner")
            or obj.get("header")
            or legacy.get("profile_banner_url")
            or legacy.get("profile_banner")
            or ""
        )
        return (
            dn if isinstance(dn, str) else "",
            av if isinstance(av, str) else "",
            bn if isinstance(bn, str) else "",
        )

    def walk(obj: object) -> None:
        if isinstance(obj, dict):
            # 1) 物件本身就有 screen_name（或 core/legacy 裡有）
            sn = obj.get("screen_name")
            core = obj.get("core") if isinstance(obj.get("core"), dict) else {}
            legacy = obj.get("legacy") if isinstance(obj.get("legacy"), dict) else {}
            if not isinstance(sn, str):
                sn = core.get("screen_name") or legacy.get("screen_name")

            if isinstance(sn, str):
                dn, av, bn = pull_profile_fields(obj)
                upsert(sn, dn, av, bn)

            # 2) author / user 子物件
            for sub_key in ("author", "user"):
                sub = obj.get(sub_key)
                if isinstance(sub, dict):
                    sub_sn = sub.get("screen_name")
                    sub_core = sub.get("core") if isinstance(sub.get("core"), dict) else {}
                    sub_legacy = sub.get("legacy") if isinstance(sub.get("legacy"), dict) else {}
                    if not isinstance(sub_sn, str):
                        sub_sn = sub_core.get("screen_name") or sub_legacy.get("screen_name")
                    if isinstance(sub_sn, str):
                        dn, av, bn = pull_profile_fields(sub)
                        upsert(sub_sn, dn, av, bn)
                    elif isinstance(sub.get("name"), str):
                        fallback_handles.append(sub["name"])

            for v in obj.values():
                if isinstance(v, (dict, list)):
                    walk(v)
        elif isinstance(obj, list):
            if len(obj) >= 2 and isinstance(obj[0], int) and isinstance(obj[1], str):
                m = re.match(r"^https?://(?:www\.)?(?:x|twitter)\.com/([A-Za-z0-9_]{1,50})(?:/status/|/?$)", obj[1].strip(), re.IGNORECASE)
                if m:
                    fallback_handles.append(m.group(1))
            for item in obj:
                walk(item)

    raw_out = (raw_out or "").strip()
    if not raw_out:
        if on_diag:
            on_diag("[診斷] gallery-dl --dump-json 輸出為空")
        return []

    try:
        parsed = json.loads(raw_out)
        if on_diag and isinstance(parsed, list):
            on_diag(f"[診斷] dump-json 共收到 {len(parsed)} 筆資料")
        walk(parsed)
    except json.JSONDecodeError:
        for line in raw_out.splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                walk(json.loads(line))
            except json.JSONDecodeError:
                for m in re.findall(r"(?:x|twitter)\.com/([A-Za-z0-9_]{1,50})(?:/status/|/media|\b)", line):
                    fallback_handles.append(m)

    if profiles:
        result = list(profiles.values())
        with_av = sum(1 for p in result if p.get("avatar"))
        with_bn = sum(1 for p in result if p.get("banner"))
        if on_diag:
            on_diag(f"[診斷] 共萃取 {len(result)} 個真實帳號（含頭貼 {with_av} 個）")
        return result

    # 備援：完全沒有 screen_name 時
    seen_fb: set[str] = set()
    fb_out: list[dict] = []
    for fh in fallback_handles:
        h = fh.strip().lstrip("@")
        if h and h.lower() not in RESERVED and re.match(r"^[A-Za-z0-9_]{1,50}$", h) and h.lower() not in seen_fb:
            seen_fb.add(h.lower())
            fb_out.append({"handle": h, "display_name": "", "avatar": "", "banner": ""})
    if on_diag:
        on_diag(f"[診斷] 未找到 screen_name，使用備援欄位，共 {len(fb_out)} 個帳號")
    return fb_out


def import_accounts_from_list(
    list_input: str,
    on_log: Optional[Callable[[str], None]] = None,
) -> dict:
    """
    透過 gallery-dl --dump-json /i/lists/<id>/members 讀取完整清單成員（含頭貼、背景圖、顯示名稱）；
    若沒有抓到任何帳號，自動備援嘗試清單時間軸 /i/lists/<id>。
    """
    logs: list[str] = []

    def emit(msg: str) -> None:
        logs.append(msg)
        if on_log:
            on_log(msg)

    gd = find_gallery_dl()
    if not gd:
        raise RuntimeError("找不到 gallery-dl，請先執行：pip install -U gallery-dl")

    list_id, members_url = normalize_list_url(list_input)
    timeline_url = f"https://x.com/i/lists/{list_id}" if list_id else members_url.removesuffix("/members")
    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0

    if not COOKIE_PATH.exists():
        emit(f"[提醒] 找不到 Cookie 檔：{COOKIE_PATH}（私人追蹤清單必須提供 x.com_cookies.txt 才能讀取）")

    cookie_args = ["--cookies", str(COOKIE_PATH)] if COOKIE_PATH.exists() else []
    merged_profiles: list[dict] = []
    merged_seen: set[str] = set()
    used_url = members_url
    last_err = ""

    def run_dump(url: str, label: str, extra_args: Optional[list[str]] = None) -> list[dict]:
        nonlocal last_err
        cmd = [gd, "--dump-json", *(extra_args or []), *cookie_args, url]
        emit(f"[{label}] {' '.join(cmd)}")
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=120,
            creationflags=creationflags,
        )
        stderr_text = (proc.stderr or "").strip()
        if stderr_text:
            last_err = stderr_text
            for line in stderr_text.splitlines()[-5:]:
                emit(f"[gallery-dl] {line}")
        return _extract_profiles_from_json_text(proc.stdout or "", on_diag=emit)

    def collect(new_list: list[dict], label: str) -> None:
        for p in new_list:
            key = str(p.get("handle", "")).lower()
            if key and key not in merged_seen:
                merged_seen.add(key)
                merged_profiles.append(p)
        emit(f"[{label}] 萃取到 {len(new_list)} 個帳號（累計 {len(merged_profiles)} 個）")

    found1 = run_dump(members_url, "匯入 /members --dump-json")
    collect(found1, "匯入結果")

    if len(merged_profiles) == 0 and timeline_url != members_url:
        used_url = timeline_url
        found2 = run_dump(timeline_url, "備援 timeline --dump-json", extra_args=["--range", "1-300"])
        collect(found2, "備援結果")

    if not merged_profiles:
        if not COOKIE_PATH.exists():
            raise RuntimeError("未找到 Data/Code Data/x.com_cookies.txt，請先匯出 X 的 Netscape 格式 Cookie 再試。")
        if last_err:
            raise RuntimeError(f"匯入追蹤清單失敗：{last_err.splitlines()[-1]}")
        raise RuntimeError("未從追蹤清單讀到任何帳號（請確認 x.com_cookies.txt 未過期、且該清單確實包含成員）。")

    source_label = f"追蹤清單 #{list_id}" if list_id else "追蹤清單匯入"
    result = merge_accounts(merged_profiles, source=source_label)
    result["list_url"] = used_url
    result["scanned_handles"] = len(merged_profiles)
    result["debug_logs"] = logs
    return result


def normalize_target(target: str, date_from: str = "", date_to: str = "") -> str:
    """將 @帳號 / 帳號 / 貼文網址 轉為 gallery-dl 可接受的網址。"""
    raw = (target or "").strip()
    if not raw:
        raise ValueError("請輸入帳號名稱或貼文網址。")

    if raw.startswith("http://") or raw.startswith("https://"):
        if date_from or date_to:
            m = re.match(r"https?://(?:www\.)?(?:x|twitter)\.com/([^/?#]+)", raw, re.IGNORECASE)
            if m and m.group(1).lower() not in {"i", "home", "search", "explore"}:
                handle = m.group(1)
                return build_search_url(handle, date_from, date_to)
        return raw

    handle = raw.lstrip("@").strip().strip("/")
    if not re.match(r"^[A-Za-z0-9_]{1,50}$", handle):
        raise ValueError(f"無效的 Twitter / X 帳號名稱：{raw}")

    if date_from or date_to:
        return build_search_url(handle, date_from, date_to)
    return f"https://x.com/{handle}/media"


def build_search_url(handle: str, date_from: str = "", date_to: str = "") -> str:
    parts = [f"from:{handle}", "filter:media"]
    if date_from:
        parts.append(f"since:{date_from}")
    if date_to:
        parts.append(f"until:{date_to}")
    query = quote(" ".join(parts))
    return f"https://x.com/search?q={query}&src=typed_query&f=live"


def extract_handle_from_target(target: str) -> str:
    """從 @帳號、網址或搜尋條件中取出小寫帳號名稱，作為 SQLite 檔名。"""
    raw = (target or "").strip()
    if not raw:
        return "_misc"
    if raw.startswith("http://") or raw.startswith("https://"):
        m_from = re.search(r"from(?:%3A|:)([A-Za-z0-9_]{1,50})", raw, re.IGNORECASE)
        if m_from:
            return m_from.group(1).lower()
        m_user = re.match(r"https?://(?:www\.)?(?:x|twitter)\.com/([A-Za-z0-9_]{1,50})", raw, re.IGNORECASE)
        if m_user and m_user.group(1).lower() not in {"i", "home", "search", "explore"}:
            return m_user.group(1).lower()
        return "_misc"
    handle = raw.lstrip("@").strip("/").split("/")[0]
    if re.match(r"^[A-Za-z0-9_]{1,50}$", handle):
        return handle.lower()
    return "_misc"


def resolve_archive_db_path(target: str) -> Path:
    ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
    return ARCHIVE_DIR / f"{extract_handle_from_target(target)}.sqlite3"


def build_command(
    target: str,
    date_from: str = "",
    date_to: str = "",
    sleep_enabled: bool = True,
) -> list[str]:
    gd = find_gallery_dl()
    if not gd:
        raise RuntimeError("找不到 gallery-dl，請先執行：pip install -U gallery-dl")

    url = normalize_target(target, date_from=date_from, date_to=date_to)

    CODE_DATA_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    cmd = [
        gd,
        "--directory",
        str(OUTPUT_DIR),
        "--download-archive",
        str(resolve_archive_db_path(target)),
        "--filename",
        "{author[name]}/{author[name]}_{tweet_id}_{num}.{extension}",
    ]

    if COOKIE_PATH.exists():
        cmd.extend(["--cookies", str(COOKIE_PATH)])

    if sleep_enabled:
        cmd.extend(["--sleep", "0.2-0.5", "--sleep-request", "1.5-3.0"])

    cmd.append(url)
    return cmd


def run_download(
    target: str,
    date_from: str = "",
    date_to: str = "",
    sleep_enabled: bool = True,
    on_log: Optional[Callable[[str], None]] = None,
    on_process: Optional[Callable[[subprocess.Popen], None]] = None,
) -> int:
    def emit(msg: str) -> None:
        if on_log:
            on_log(msg)
        else:
            print(msg, flush=True)

    cmd = build_command(
        target=target,
        date_from=date_from,
        date_to=date_to,
        sleep_enabled=sleep_enabled,
    )
    emit(f"[執行] {' '.join(cmd)}")

    creationflags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
        creationflags=creationflags,
    )
    if on_process:
        on_process(proc)

    assert proc.stdout is not None
    for line in proc.stdout:
        text = line.rstrip()
        if text:
            emit(text)

    return proc.wait()


def main() -> int:
    parser = argparse.ArgumentParser(description="MyWeb Twitter (X) 媒體下載器")
    parser.add_argument("target", nargs="?", help="帳號名稱（例如 @Genshin_7）或貼文網址")
    parser.add_argument("--from", dest="date_from", default="", help="起始日期 YYYY-MM-DD")
    parser.add_argument("--to", dest="date_to", default="", help="結束日期 YYYY-MM-DD")
    parser.add_argument("--no-sleep", action="store_true", help="停用防限流延遲")
    parser.add_argument("--import-list", dest="import_list", default="", help="從 X 追蹤清單網址或 ID 匯入帳號")
    parser.add_argument("--check", action="store_true", help="僅檢查環境與 Cookie 路徑")
    args = parser.parse_args()

    if args.import_list:
        res = import_accounts_from_list(args.import_list)
        print(f"已掃描 {res['scanned_handles']} 個帳號，新增 {res['added_count']} 個（總計 {res['total_count']} 個）。")
        return 0

    if args.check or not args.target:
        info = check_environment()
        print("gallery-dl:", info["gallery_dl_path"] or "未安裝")
        print("Cookie 路徑:", info["cookie_path"], f"(存在: {info['cookie_exists']})")
        print("去重資料庫目錄:", info["archive_dir"])
        print("帳號清單:", info["accounts_json_path"])
        print("輸出目錄:", info["output_dir"])
        return 0

    return run_download(
        target=args.target,
        date_from=args.date_from,
        date_to=args.date_to,
        sleep_enabled=not args.no_sleep,
    )


if __name__ == "__main__":
    raise SystemExit(main())
