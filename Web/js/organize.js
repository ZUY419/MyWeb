/* 相簿整理頁：多選批次加標籤／移至垃圾桶、獨立垃圾桶獨占模式（支援復原與清空）、標籤與 18+／無標籤／關鍵字搜尋篩選、標籤圖片懸停預覽、單檔檢視（支援未放大拖移與放大捲動）。 */
(function () {
  "use strict";
  const { $, getJSON, post, enc, fmtDate } = Tool;

  const numericCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const textCollator = new Intl.Collator(undefined, { sensitivity: "base" });
  const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi", ".ogv"]);
  const NSFW_TAGS = new Set(["18+", "nsfw", "r18", "r-18"]);
  const TRASH_REL = ".trash";

  let tagMap = {};
  let tagImages = {};
  let tagGroupImages = {};
  let tagParents = {};
  let tagParentTags = [];

  function getParentTagSet() {
    const s = new Set();
    (tagParentTags || []).forEach((par) => {
      const k = String(par || "").trim().toLowerCase();
      if (k) s.add(k);
    });
    Object.values(tagParents || {}).forEach((val) => {
      const arr = Array.isArray(val) ? val : [val];
      arr.forEach((par) => {
        const k = String(par || "").trim().toLowerCase();
        if (k) s.add(k);
      });
    });
    return s;
  }

  function isParentTag(tag) {
    return getParentTagSet().has(String(tag || "").trim().toLowerCase());
  }

  function getDirectParents(tag) {
    const raw = tagParents && tagParents[tag];
    if (Array.isArray(raw)) return raw.map((x) => String(x || "").trim()).filter(Boolean);
    if (typeof raw === "string" && raw.trim()) return [raw.trim()];
    const tk = String(tag || "").trim().toLowerCase();
    for (const [k, v] of Object.entries(tagParents || {})) {
      if (String(k || "").trim().toLowerCase() === tk) {
        if (Array.isArray(v)) return v.map((x) => String(x || "").trim()).filter(Boolean);
        if (typeof v === "string" && v.trim()) return [v.trim()];
      }
    }
    return [];
  }

  function getAncestors(tag) {
    const out = [];
    const seen = new Set([String(tag || "").trim().toLowerCase()]);
    const queue = [String(tag || "").trim()];
    while (queue.length) {
      const cur = queue.shift();
      getDirectParents(cur).forEach((par) => {
        const pk = par.toLowerCase();
        if (seen.has(pk)) return;
        seen.add(pk);
        out.push(par);
        queue.push(par);
      });
    }
    return out;
  }

  function promptSelectParents(childTag, directParents) {
    return new Promise((resolve) => {
      const backdrop = document.createElement("div");
      backdrop.style.cssText = "position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,0.62);display:flex;align-items:center;justify-content:center;padding:16px;";
      const card = document.createElement("div");
      card.style.cssText = "width:100%;max-width:360px;background:#161b22;border:1px solid rgba(251,191,36,0.4);border-radius:12px;padding:16px;color:#f3f4f6;box-shadow:0 16px 40px rgba(0,0,0,0.5);";
      const h = document.createElement("h3");
      h.style.cssText = "margin:0 0 8px;font-size:16px;";
      h.textContent = `選擇「${childTag}」的母標籤`;
      const desc = document.createElement("p");
      desc.style.cssText = "margin:0 0 12px;font-size:13px;color:#cbd5e1;line-height:1.45;";
      desc.textContent = `「${childTag}」同時屬於多個母標籤，請勾選要一併加到這張照片的母標籤：`;

      const listBox = document.createElement("div");
      listBox.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px;";
      directParents.forEach((par) => {
        const lbl = document.createElement("label");
        lbl.style.cssText = "display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:1px solid rgba(251,191,36,0.5);background:rgba(251,191,36,0.14);color:#fef3c7;font-size:13px;cursor:pointer;";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = par;
        cb.checked = true;
        cb.style.accentColor = "#fbbf24";
        const span = document.createElement("span");
        span.textContent = par;
        lbl.append(cb, span);
        listBox.append(lbl);
      });

      const ops = document.createElement("div");
      ops.style.cssText = "display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = "取消";
      const onlyBtn = document.createElement("button");
      onlyBtn.type = "button";
      onlyBtn.className = "btn";
      onlyBtn.textContent = `只加「${childTag}」`;
      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "btn primary";
      okBtn.textContent = "套用";

      const done = (val) => { backdrop.remove(); resolve(val); };
      cancelBtn.addEventListener("click", () => done(null));
      onlyBtn.addEventListener("click", () => done([]));
      okBtn.addEventListener("click", () => {
        const picked = Array.from(listBox.querySelectorAll('input[type="checkbox"]:checked')).map((el) => el.value);
        done(picked);
      });
      backdrop.addEventListener("click", (ev) => { if (ev.target === backdrop) done(null); });

      ops.append(cancelBtn, onlyBtn, okBtn);
      card.append(h, desc, listBox, ops);
      backdrop.append(card);
      document.body.append(backdrop);
    });
  }

  function splitParentTags(list) {
    const childTags = [];
    const parentTags = [];
    list.forEach((item) => {
      const t = Array.isArray(item) ? item[0] : item;
      if (isParentTag(t)) parentTags.push(item);
      else childTags.push(item);
    });
    return { childTags, parentTags };
  }

  function makeParentSep() {
    const sep = document.createElement("div");
    sep.className = "tag-parent-sep";
    sep.textContent = "母標籤";
    return sep;
  }
  let twitterMap = new Map();
  let trashCount = 0;
  let trashViewActive = false;

  const filterSel = new Set();
  const pickSel = new Set();
  const tagEls = new Map();
  let untaggedOnly = false;
  let showNsfw = false;
  let tagSearchQuery = "";
  let pickMode = false;
  let lastCur = null;
  let busy = false;
  let pendingModalResolver = null;
  let activeFolderRel = "";

  let inDetail = false, dlist = [], dindex = 0, listDirty = false, savedScroll = 0;

  let hoverPreviewEl = null;
  let hoverPreviewImg = null;
  let hoverPreviewLabel = null;
  let hoverAnchorEl = null;

  function ensureHoverPreview() {
    if (hoverPreviewEl) return hoverPreviewEl;
    const box = document.createElement("div");
    box.id = "tagHoverPreview";
    box.className = "tag-hover-preview";
    box.hidden = true;

    const img = document.createElement("img");
    img.alt = "";
    const label = document.createElement("div");
    label.className = "tag-hover-preview-label";

    box.append(img, label);
    document.body.append(box);

    hoverPreviewEl = box;
    hoverPreviewImg = img;
    hoverPreviewLabel = label;
    return box;
  }

  function positionHoverPreview(anchor) {
    if (!hoverPreviewEl || hoverPreviewEl.hidden || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const boxRect = hoverPreviewEl.getBoundingClientRect();
    const gap = 8;
    const pad = 10;

    let left = rect.left;
    if (left + boxRect.width > window.innerWidth - pad) {
      left = window.innerWidth - boxRect.width - pad;
    }
    if (left < pad) left = pad;

    let top = rect.bottom + gap;
    if (top + boxRect.height > window.innerHeight - pad) {
      top = rect.top - boxRect.height - gap;
    }
    if (top < pad) top = pad;

    hoverPreviewEl.style.left = Math.round(left) + "px";
    hoverPreviewEl.style.top = Math.round(top) + "px";
  }

  function getGroupTagImageUrl(tag, group) {
    if (group && tagGroupImages) {
      const gMap = tagGroupImages[group];
      if (gMap && gMap[tag]) return gMap[tag];
      const gk = String(group).trim().toLowerCase();
      for (const [k, m] of Object.entries(tagGroupImages)) {
        if (String(k).trim().toLowerCase() === gk && m && m[tag]) return m[tag];
      }
    }
    return tagImages[tag] || "";
  }

  function getTagPreviewEntries(tag, anchor) {
    const entries = [];
    const directParents = getDirectParents(tag);
    const inAppliedTags = !!(anchor && anchor.closest && anchor.closest("#dtags"));

    if (inAppliedTags && inDetail && dlist[dindex] && directParents.length) {
      // 目前標籤區：依這張照片實際選到的母標籤顯示對應圖片
      const photoTagsLower = new Set(tagsOf(dlist[dindex].path).map((x) => String(x || "").trim().toLowerCase()));
      const matched = directParents.filter((par) => photoTagsLower.has(String(par).trim().toLowerCase()));
      if (matched.length) {
        matched.forEach((par) => {
          const u = getGroupTagImageUrl(tag, par);
          if (u) {
            entries.push({
              url: u,
              label: matched.length > 1 ? `${par} · ${tag}` : `${tag}（${par}）`,
            });
          }
        });
      }
    } else if (!inAppliedTags && directParents.length) {
      // 選擇標籤區：不看這張照片選到哪個母標籤，顯示該標籤所有的圖片
      const seenUrls = new Set();
      directParents.forEach((par) => {
        const u = getGroupTagImageUrl(tag, par);
        if (u && !seenUrls.has(u)) {
          seenUrls.add(u);
          entries.push({
            url: u,
            label: directParents.length > 1 ? `${par} · ${tag}` : `${tag}（${par}）`,
          });
        }
      });
      if (tagImages[tag] && !seenUrls.has(tagImages[tag])) {
        entries.push({ url: tagImages[tag], label: tag });
      }
    }

    if (!entries.length && tagImages[tag]) {
      entries.push({ url: tagImages[tag], label: tag });
    }
    return entries;
  }

  function showTagHoverPreview(tag, anchor) {
    const entries = getTagPreviewEntries(tag, anchor);
    if (!entries.length || !anchor) {
      hideTagHoverPreview();
      return;
    }
    const box = ensureHoverPreview();
    hoverAnchorEl = anchor;
    box.replaceChildren();
    if (entries.length === 1) {
      box.style.display = "";
      box.style.flexDirection = "";
      box.style.gap = "";
      box.style.maxWidth = "";
      const img = document.createElement("img");
      img.src = entries[0].url;
      img.alt = `${entries[0].label} 的標籤圖片`;
      const label = document.createElement("div");
      label.className = "tag-hover-preview-label";
      label.textContent = entries[0].label;
      box.append(img, label);
    } else {
      box.style.display = "flex";
      box.style.flexDirection = "row";
      box.style.gap = "10px";
      box.style.maxWidth = "min(92vw, 720px)";
      entries.forEach((item) => {
        const card = document.createElement("div");
        card.style.cssText = "display:flex;flex-direction:column;min-width:0;flex:1 1 220px;";
        const img = document.createElement("img");
        img.src = item.url;
        img.alt = `${item.label} 的標籤圖片`;
        img.style.cssText = "width:100%;aspect-ratio:16/10;object-fit:cover;border-radius:8px;display:block;";
        const label = document.createElement("div");
        label.className = "tag-hover-preview-label";
        label.textContent = item.label;
        card.append(img, label);
        box.append(card);
      });
    }
    box.hidden = false;
    requestAnimationFrame(() => positionHoverPreview(anchor));
  }

  function hideTagHoverPreview(targetAnchor) {
    if (!hoverPreviewEl) return;
    if (targetAnchor && hoverAnchorEl && hoverAnchorEl !== targetAnchor) return;
    hoverAnchorEl = null;
    hoverPreviewEl.hidden = true;
  }

  function normalizeHandle(val) {
    return String(val || "")
      .trim()
      .split("/")
      .pop()
      .replace(/^@+/, "")
      .toLowerCase();
  }

  function extractTweetUrl(e) {
    if (!e) return "";
    const direct = String(e.tweet_url || e.source_url || e.post_url || e.url || "").trim();
    if (/^https?:\/\/(?:x\.com|twitter\.com)\/[^/]+\/status\/\d+/i.test(direct)) {
      return direct;
    }

    const rel = String(e.path || "");
    const parts = rel.split("/").filter(Boolean);
    const filename = parts[parts.length - 1] || String(e.sub || e.name || "");
    const idMatch = filename.match(/(?:^|[^0-9])(\d{15,20})(?:[^0-9]|$)/);
    if (!idMatch) return "";

    const tweetId = idMatch[1];
    let handle = "";
    if (parts.length >= 2 && parts[0] !== TRASH_REL) {
      handle = normalizeHandle(parts[0]);
    } else if (e.handle) {
      handle = normalizeHandle(e.handle);
    }

    if (handle) {
      return `https://x.com/${encodeURIComponent(handle)}/status/${tweetId}`;
    }
    return `https://x.com/i/web/status/${tweetId}`;
  }

  function isVideoEntry(e) {
    if (!e) return false;
    if (e.type === "video" || e.kind === "video") return true;
    if (typeof e.mime === "string" && e.mime.startsWith("video/")) return true;
    const target = String(e.path || e.sub || "").toLowerCase();
    const dot = target.lastIndexOf(".");
    return dot >= 0 && VIDEO_EXTS.has(target.slice(dot));
  }

  function mediaLabel(e) {
    return isVideoEntry(e) ? "影片" : "照片";
  }

  function isTrashView() {
    if (trashViewActive) return true;
    const cur = fb.state && fb.state.cur;
    if (!cur) return false;
    const rel = typeof cur === "string" ? cur : String(cur.rel || "");
    return rel.trim() === TRASH_REL;
  }

  function matchTwitterAccount(f) {
    const candidates = [f && f.rel, f && f.name]
      .map(normalizeHandle)
      .filter(Boolean);
    for (const key of candidates) {
      if (twitterMap.has(key)) return twitterMap.get(key);
    }
    return null;
  }

  const authorCache = new Map();
  function getAuthorKey(e) {
    const rel = String((e && e.path) || "");
    if (rel.startsWith(TRASH_REL + "/")) return "垃圾桶";
    const slash = rel.indexOf("/");
    const folder = slash > 0 ? rel.slice(0, slash) : "";
    let key = authorCache.get(folder);
    if (key === undefined) {
      const acc = folder ? twitterMap.get(normalizeHandle(folder)) : null;
      key = (acc && (acc.name || acc.handle)) || folder || "未分類";
      authorCache.set(folder, key);
    }
    return key;
  }

  function tileSortComparator(a, b, mode) {
    if (mode === "author") {
      const byAuthor = numericCollator.compare(getAuthorKey(a), getAuthorKey(b));
      if (byAuthor !== 0) return byAuthor;
      return (b.mtime - a.mtime) || numericCollator.compare(String(a.sub || ""), String(b.sub || ""));
    }
    const dir = mode === "mtime-asc" ? 1 : -1;
    return ((a.mtime - b.mtime) * dir) || numericCollator.compare(String(a.sub || ""), String(b.sub || ""));
  }

  function renderFolderChip(f, { isAll }) {
    const acc = isAll ? null : matchTwitterAccount(f);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip tw-fcard" + (isAll ? " all" : "");
    b.setAttribute("aria-pressed", "false");
    if (f && typeof f.rel === "string") b.dataset.rel = f.rel;

    if (acc && acc.avatar) {
      const img = document.createElement("img");
      img.className = "tw-fcard-avatar";
      img.src = acc.avatar;
      img.alt = (acc.name || acc.handle) + " 頭像";
      img.loading = "lazy";
      b.append(img);
    } else {
      const ph = document.createElement("span");
      ph.className = "tw-fcard-ph";
      ph.textContent = isAll ? "ALL" : (acc && acc.name ? acc.name : f.name || "#").slice(0, 1).toUpperCase();
      b.append(ph);
    }

    const info = document.createElement("span");
    info.className = "tw-fcard-info";

    const title = document.createElement("span");
    title.className = "tw-fcard-name cn";
    title.textContent = acc ? (acc.name || acc.handle) : f.name;

    const sub = document.createElement("span");
    sub.className = "tw-fcard-sub";
    sub.textContent = isAll ? "全部子相簿" : (acc ? "@" + acc.handle : (f.rel || "Picture"));

    info.append(title, sub);

    const badge = document.createElement("span");
    badge.className = "tw-fcard-count cc";
    badge.textContent = f.count;

    b.append(info, badge);
    return b;
  }

  const fb = Tool.folderBrowser({
    multi: true,
    tileSortId: "msort",
    tileSortComparator,
    onChange,
    decorate,
    filter,
    renderFolderChip,
    onAppend: () => syncPickClasses(),
  });

  function getViewedFolderRels() {
    const rels = new Set();
    const st = fb && fb.state;
    if (st && st.selected && typeof st.selected[Symbol.iterator] === "function") {
      for (const v of st.selected) {
        const rel = typeof v === "string" ? v : String((v && v.rel) || "");
        if (rel) rels.add(rel);
      }
    }
    if (st && st.cur) {
      const curRel = typeof st.cur === "string" ? st.cur : String(st.cur.rel || "");
      if (curRel) rels.add(curRel);
    }
    if (activeFolderRel) rels.add(activeFolderRel);
    rels.delete(TRASH_REL);
    return rels;
  }

  function extractActiveHandles(detail) {
    const d = detail || {};
    const set = new Set();
    if (Array.isArray(d.activeHandles)) {
      d.activeHandles.forEach((h) => {
        const n = normalizeHandle(h);
        if (n) set.add(n);
      });
    }
    if (Array.isArray(d.active)) {
      d.active.forEach((job) => {
        const n = normalizeHandle((job && (job.handle || job.id)) || "");
        if (n) set.add(n);
      });
    }
    return set;
  }

  function isViewingDownloadingAccount(handlesSet) {
    if (!handlesSet || !handlesSet.size) return false;
    const viewedRels = getViewedFolderRels();
    for (const rel of viewedRels) {
      const h = normalizeHandle(rel);
      if (h && handlesSet.has(h)) return true;
    }
    return false;
  }

  function clearMediaGrid() {
    tagEls.clear();
    const grid = $("grid");
    if (!grid) return;
    grid.replaceChildren();
  }

  function syncTrashButton() {
    const btn = $("trashBtn");
    const label = $("trashBtnLabel");
    const badge = $("trashCount");
    const active = isTrashView();
    document.body.classList.toggle("trash-mode", active);
    if (label) label.textContent = active ? "← 返回相簿" : "垃圾桶";
    if (badge) {
      badge.textContent = String(Math.max(0, Number(trashCount) || 0));
      badge.hidden = active;
    }
    if (btn) btn.setAttribute("aria-pressed", active ? "true" : "false");
  }

  function clearSearchInput() {
    tagSearchQuery = "";
    const inp = $("tagSearchInput");
    if (inp) inp.value = "";
  }

  async function exitTrashView() {
    trashViewActive = false;
    lastCur = null;
    pickSel.clear();
    filterSel.clear();
    untaggedOnly = false;
    clearSearchInput();
    hideTagHoverPreview();
    setNote("");
    syncTrashButton();
    if (fb && fb.state) {
      fb.state.cur = null;
      if (fb.state.selected && typeof fb.state.selected.clear === "function") {
        fb.state.selected.clear();
      }
    }
    await fb.load();
  }

  async function openTrashView() {
    trashViewActive = true;
    lastCur = TRASH_REL;
    pickSel.clear();
    filterSel.clear();
    untaggedOnly = false;
    clearSearchInput();
    pickMode = false;
    hideTagHoverPreview();
    setNote("");

    const foldersEl = $("folders");
    if (foldersEl) {
      foldersEl.querySelectorAll(".chip").forEach((c) => {
        c.setAttribute("aria-pressed", "false");
        c.classList.remove("active");
      });
    }
    syncTrashButton();

    if (fb && fb.state) {
      fb.state.cur = TRASH_REL;
      if (fb.state.selected && typeof fb.state.selected.clear === "function") {
        fb.state.selected.clear();
      }
      fb.state.raw = [];
      fb.state.sorted = [];
    }

    clearMediaGrid();
    if ($("gtitle")) $("gtitle").textContent = "垃圾桶";
    if ($("gempty")) {
      $("gempty").textContent = "讀取中…";
      $("gempty").hidden = false;
    }
    syncUI();

    try {
      const data = await getJSON("/api/trash");
      if (!trashViewActive) return;
      const imgs = Array.isArray(data.images) ? data.images : [];
      trashCount = Number(data.count ?? imgs.length) || imgs.length;
      syncTrashButton();

      if (fb && fb.state) {
        fb.state.raw = imgs;
        fb.state.sorted = imgs.slice();
      }

      clearMediaGrid();
      if (!imgs.length) {
        if ($("gempty")) {
          $("gempty").textContent = "垃圾桶是空的。";
          $("gempty").hidden = false;
        }
      } else {
        fb.rerender(true);
        if ($("gempty")) {
          $("gempty").textContent = "";
          $("gempty").hidden = true;
        }
      }
      syncUI();
    } catch (_) {
      if (fb && fb.state) {
        fb.state.raw = [];
        fb.state.sorted = [];
      }
      clearMediaGrid();
      if ($("gempty")) {
        $("gempty").textContent = "讀取垃圾桶失敗。";
        $("gempty").hidden = false;
      }
      syncUI();
    }
  }

  const tagsOf = (path) => tagMap[path] || [];
  const isNsfwPath = (path) => tagsOf(path).some((t) => NSFW_TAGS.has(String(t || "").trim().toLowerCase()));
  const normQuery = (s) => String(s || "").trim().toLowerCase();
  const byText = textCollator.compare;
  const quote = (arr) => arr.map((t) => "「" + t + "」").join("");

  function matchesSearch(e, q) {
    if (!q) return true;
    const mine = tagsOf(e.path);
    if (mine.some((t) => String(t).toLowerCase().includes(q))) return true;
    const hay = `${e.sub || ""} ${e.path || ""} ${getAuthorKey(e) || ""}`.toLowerCase();
    return hay.includes(q);
  }

  function setNote(msg, err) {
    ["note", "dnote"].forEach((id) => {
      const n = $(id);
      if (!n) return;
      n.textContent = msg || "";
      n.classList.toggle("err", !!err);
    });
  }

  function parseTags(text) {
    return String(text || "")
      .split(/[,，、;；\s\n]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .filter((t, i, a) => a.findIndex((u) => u.toLowerCase() === t.toLowerCase()) === i);
  }

  function setDetailLock(locked) {
    document.body.classList.toggle("detail-open", locked);
    document.documentElement.classList.toggle("detail-open", locked);
  }

  function stopVideoPlayback() {
    const vid = $("dvideo");
    if (!vid) return;
    vid.pause();
    vid.removeAttribute("src");
    vid.load();
  }

  let zoomScale = 1;
  let panX = 0;
  let panY = 0;
  let dragState = null;

  function resetDetailPan() {
    panX = 0;
    panY = 0;
    const dimg = $("dimg");
    if (dimg) dimg.style.transform = "";
  }

  function resetDetailZoom() {
    const dimg = $("dimg");
    const dvideo = $("dvideo");
    const photoBox = (dimg && dimg.closest(".dphoto")) || (dvideo && dvideo.closest(".dphoto"));
    zoomScale = 1;
    dragState = null;
    resetDetailPan();
    if (photoBox) {
      photoBox.classList.remove("is-zoomed", "is-dragging");
      photoBox.style.removeProperty("--zoom");
      photoBox.style.removeProperty("--zoom-base-w");
      photoBox.scrollTop = 0;
      photoBox.scrollLeft = 0;
    }
  }

  function applyZoom(photoBox, img, nextScale, clientX, clientY) {
    if (!photoBox || !img) return;
    const clamped = Math.max(1, Math.min(4, Number(nextScale) || 1));
    const prevScale = zoomScale;

    if (clamped <= 1.01) {
      resetDetailZoom();
      return;
    }

    resetDetailPan();
    const baseW = photoBox.clientWidth - 48;
    const rect = img.getBoundingClientRect();
    const relX = clientX != null && rect.width ? (clientX - rect.left) / rect.width : 0.5;
    const relY = clientY != null && rect.height ? (clientY - rect.top) / rect.height : 0.5;

    zoomScale = clamped;
    photoBox.classList.add("is-zoomed");
    photoBox.style.setProperty("--zoom-base-w", Math.max(200, baseW) + "px");
    photoBox.style.setProperty("--zoom", String(zoomScale));

    requestAnimationFrame(() => {
      const nextRect = img.getBoundingClientRect();
      const boxRect = photoBox.getBoundingClientRect();
      const targetLeft = relX * nextRect.width - (clientX != null ? clientX - boxRect.left : photoBox.clientWidth / 2);
      const targetTop = relY * nextRect.height - (clientY != null ? clientY - boxRect.top : photoBox.clientHeight / 2);
      photoBox.scrollLeft = Math.max(0, targetLeft);
      photoBox.scrollTop = Math.max(0, targetTop);
      if (prevScale === 1) {
        photoBox.scrollLeft = Math.max(0, (photoBox.scrollWidth - photoBox.clientWidth) * relX);
        photoBox.scrollTop = Math.max(0, (photoBox.scrollHeight - photoBox.clientHeight) * relY);
      }
    });
  }

  function closeOrgModal(result) {
    const modal = $("orgModal");
    if (modal) {
      modal.hidden = true;
      modal.setAttribute("aria-hidden", "true");
    }
    if (pendingModalResolver) {
      const resolve = pendingModalResolver;
      pendingModalResolver = null;
      resolve(!!result);
    }
  }

  function openOrgModal(title, desc, confirmText, danger) {
    const modal = $("orgModal");
    const confirmBtn = $("orgModalConfirm");
    const cancelBtn = $("orgModalCancel");
    if (!modal || !confirmBtn || !cancelBtn) return Promise.resolve(false);
    if (pendingModalResolver) closeOrgModal(false);

    if ($("orgModalTitle")) $("orgModalTitle").textContent = title;
    if ($("orgModalDesc")) $("orgModalDesc").textContent = desc;
    confirmBtn.textContent = confirmText || "確認";
    confirmBtn.classList.toggle("danger", !!danger);

    modal.hidden = false;
    modal.setAttribute("aria-hidden", "false");
    cancelBtn.focus();
    return new Promise((resolve) => {
      pendingModalResolver = resolve;
    });
  }

  function visibleRawEntries() {
    const raw = (fb.state && fb.state.raw) || [];
    if (isTrashView() || showNsfw) return raw;
    return raw.filter((e) => !isNsfwPath(e.path));
  }

  function countTags(paths) {
    const counts = new Map();
    paths.forEach((p) => tagsOf(p).forEach((t) => counts.set(t, (counts.get(t) || 0) + 1)));
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || byText(a[0], b[0]));
  }
  const folderTagCounts = () => countTags(visibleRawEntries().map((e) => e.path));
  const folderUntaggedCount = () => visibleRawEntries().filter((e) => !tagsOf(e.path).length).length;

  function filter(e) {
    if (!isTrashView() && !showNsfw && isNsfwPath(e.path)) return false;
    const q = normQuery(tagSearchQuery);
    if (q && !matchesSearch(e, q)) return false;
    if (untaggedOnly) return tagsOf(e.path).length === 0;
    if (!filterSel.size) return true;
    const mine = new Set(tagsOf(e.path));
    const want = Array.from(filterSel);
    const mode = $("fmode") ? $("fmode").value : "any";
    return mode === "all" ? want.every((t) => mine.has(t)) : want.some((t) => mine.has(t));
  }

  function pruneFilter() {
    const known = new Set(folderTagCounts().map((c) => c[0]));
    Array.from(filterSel).forEach((t) => { if (!known.has(t)) filterSel.delete(t); });
    if (untaggedOnly && folderUntaggedCount() === 0) untaggedOnly = false;
  }

  function fillTagRow(row, path) {
    row.replaceChildren();
    const { childTags, parentTags } = splitParentTags(tagsOf(path));
    const ordered = [...childTags, ...parentTags];
    ordered.slice(0, 3).forEach((t) => {
      const s = document.createElement("span");
      s.className = "tg" + (isParentTag(t) ? " is-parent-tag" : "");
      s.textContent = t;
      row.append(s);
    });
    if (ordered.length > 3) {
      const m = document.createElement("span");
      m.className = "tg more";
      m.textContent = "+" + (ordered.length - 3);
      row.append(m);
    }
  }

  function syncPickClasses() {
    const grid = $("grid");
    if (!grid) return;
    grid.classList.toggle("pickable", pickMode);
    grid.querySelectorAll(".tile").forEach((tile) => {
      const p = tile.dataset.path;
      const on = p && pickSel.has(p);
      tile.classList.toggle("on", !!on);
      const pickBtn = tile.querySelector(".pick");
      if (pickBtn) pickBtn.textContent = on ? "✓" : "";
    });
  }

  function decorate(el, e) {
    el.dataset.path = e.path;
    const isVid = isVideoEntry(e);
    el.classList.toggle("is-video", isVid);

    if (isVid) {
      const vBadge = document.createElement("span");
      vBadge.className = "video-badge";
      vBadge.textContent = "▶ 影片";
      el.append(vBadge);
    }

    const row = document.createElement("span");
    row.className = "tags";
    fillTagRow(row, e.path);
    tagEls.set(e.path, row);

    const pick = document.createElement("button");
    pick.type = "button";
    pick.className = "pick";
    pick.hidden = !pickMode;
    pick.setAttribute("aria-label", "選取 " + e.sub);
    pick.textContent = pickSel.has(e.path) ? "✓" : "";
    pick.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (pickSel.has(e.path)) pickSel.delete(e.path);
      else pickSel.add(e.path);
      syncPickClasses();
      syncUI();
    });

    const open = document.createElement("button");
    open.type = "button";
    open.className = "open";
    open.setAttribute("aria-label", "查看這則" + mediaLabel(e) + "：" + e.sub);
    open.addEventListener("click", () => {
      if (pickMode) {
        if (pickSel.has(e.path)) pickSel.delete(e.path);
        else pickSel.add(e.path);
        syncPickClasses();
        syncUI();
        return;
      }
      openDetail(e);
    });

    el.append(row, pick, open);
    const tags = tagsOf(e.path);
    el.title = "[" + mediaLabel(e) + "] " + e.sub + "\n作者：" + getAuthorKey(e) + "\n" + fmtDate(e.mtime) + (tags.length ? "\n標籤：" + tags.join("、") : "\n標籤：無");
    if (pickSel.has(e.path)) el.classList.add("on");
  }

  function makeChip(text, count, pressed, onClick, label, extraClass, hoverTag) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip" + (extraClass ? " " + extraClass : "");
    if (pressed !== null) b.setAttribute("aria-pressed", pressed ? "true" : "false");
    if (label) b.setAttribute("aria-label", label);
    const nm = document.createElement("span");
    nm.className = "cn";
    nm.textContent = text;
    b.append(nm);
    if (count !== null) {
      const ct = document.createElement("span");
      ct.className = "cc";
      ct.textContent = count;
      b.append(ct);
    }
    if (hoverTag) {
      b.addEventListener("mouseenter", () => showTagHoverPreview(hoverTag, b));
      b.addEventListener("focus", () => showTagHoverPreview(hoverTag, b));
      b.addEventListener("mouseleave", () => hideTagHoverPreview(b));
      b.addEventListener("blur", () => hideTagHoverPreview(b));
    }
    b.addEventListener("click", onClick);
    return b;
  }

  function updateDatalist() {
    const dl = $("taglist");
    if (!dl) return;
    const all = new Set();
    Object.values(tagMap).forEach((arr) => arr.forEach((t) => all.add(t)));
    Object.keys(tagImages || {}).forEach((t) => { if (t) all.add(t); });
    dl.replaceChildren(...Array.from(all).sort(byText).map((t) => {
      const o = document.createElement("option");
      o.value = t;
      return o;
    }));
  }

  function renderBatchTagQuick() {
    const box = $("batchTagQuick");
    if (!box) return;
    box.replaceChildren();
    const used = folderTagCounts();
    used.forEach(([t, c]) => {
      box.append(makeChip("+ " + t, c, null, () => batchAddTags([t]), "批次加上標籤「" + t + "」", "", t));
    });
  }

  function syncUI() {
    const raw = (fb.state && fb.state.raw) || [];
    const visRaw = visibleRawEntries();
    const inTrash = isTrashView();
    if ($("tagpanel")) $("tagpanel").hidden = inTrash || !raw.length;

    syncTrashButton();

    const nsfwBtn = $("nsfwFilterBtn");
    if (nsfwBtn) {
      nsfwBtn.setAttribute("aria-pressed", showNsfw ? "true" : "false");
    }

    const pickBtn = $("pickModeBtn");
    if (pickBtn) {
      pickBtn.setAttribute("aria-pressed", pickMode ? "true" : "false");
      pickBtn.textContent = pickMode ? "完成多選" : "多選";
    }

    const grid = $("grid");
    if (grid) {
      grid.querySelectorAll(".pick").forEach((p) => { p.hidden = !pickMode; });
    }
    syncPickClasses();

    const pickAllBtn = $("pickAllBtn");
    if (pickAllBtn) {
      pickAllBtn.hidden = !pickMode || !visRaw.length;
      const allPicked = visRaw.length > 0 && visRaw.every((e) => pickSel.has(e.path));
      pickAllBtn.textContent = allPicked ? "取消全選" : "全選";
    }

    const batchTrashBtn = $("batchTrashBtn");
    if (batchTrashBtn) {
      batchTrashBtn.hidden = inTrash || !pickMode || pickSel.size === 0;
      batchTrashBtn.textContent = `移至垃圾桶 (${pickSel.size})`;
    }

    const batchRestoreBtn = $("batchRestoreBtn");
    if (batchRestoreBtn) {
      batchRestoreBtn.hidden = !inTrash || !pickMode || pickSel.size === 0;
      batchRestoreBtn.textContent = `復原所選 (${pickSel.size})`;
    }

    const emptyTrashBtn = $("emptyTrashBtn");
    if (emptyTrashBtn) {
      emptyTrashBtn.hidden = !inTrash || raw.length === 0;
    }

    const batchTagBar = $("batchTagBar");
    if (batchTagBar) {
      const showBatchTag = !inTrash && pickMode && pickSel.size > 0;
      batchTagBar.hidden = !showBatchTag;
      if ($("batchTagInput")) $("batchTagInput").disabled = busy || !showBatchTag;
      if ($("batchTagAddBtn")) $("batchTagAddBtn").disabled = busy || !showBatchTag;
      if (showBatchTag) renderBatchTagQuick();
    }

    const selcount = $("selcount");
    if (selcount) {
      if (pickMode) {
        selcount.textContent = pickSel.size
          ? `已選取 ${pickSel.size} 個檔案（可批次加標籤或移至垃圾桶）`
          : (inTrash ? "請勾選要復原的檔案" : "請勾選要加標籤或移至垃圾桶的檔案");
      } else {
        selcount.textContent = inTrash
          ? "垃圾桶中的檔案可復原回原相簿，或按「清空垃圾桶」永久刪除；再點一次「垃圾桶」返回相簿"
          : "點縮圖進入單檔檢視，或按「多選」批次操作";
      }
    }

    pruneFilter();
    const counts = folderTagCounts();
    const untaggedCnt = folderUntaggedCount();
    const q = normQuery(tagSearchQuery);

    const searchInput = $("tagSearchInput");
    if (searchInput && searchInput.value !== tagSearchQuery) searchInput.value = tagSearchQuery;
    const searchClear = $("tagSearchClear");
    if (searchClear) searchClear.hidden = !q;

    const visibleCounts = q
      ? counts.filter(([t]) => String(t).toLowerCase().includes(q) || filterSel.has(t))
      : counts;

    const fbox = $("filterchips");
    if (fbox) {
      fbox.replaceChildren();
      if ((untaggedCnt > 0 || untaggedOnly) && (!q || "無標籤".includes(q))) {
        fbox.append(makeChip(
          "無標籤",
          untaggedCnt,
          untaggedOnly,
          () => {
            untaggedOnly = !untaggedOnly;
            if (untaggedOnly) filterSel.clear();
            fb.rerender();
          },
          "只顯示沒有標籤的檔案",
          "untagged-chip"
        ));
      }
      visibleCounts.forEach(([t, n]) => {
        fbox.append(makeChip(t, n, !untaggedOnly && filterSel.has(t), () => {
          untaggedOnly = false;
          if (filterSel.has(t)) filterSel.delete(t); else filterSel.add(t);
          fb.rerender();
        }, "", "", t));
      });
    }
    if ($("nofilter")) {
      $("nofilter").hidden = inTrash || counts.length > 0 || untaggedCnt > 0 || untaggedOnly;
    }
    const hasFilter = untaggedOnly || filterSel.size > 0 || !!q;
    if ($("fclear")) $("fclear").hidden = !hasFilter;
    if ($("fmode")) $("fmode").disabled = untaggedOnly || counts.length === 0;
    fb.updateCount();
    updateDatalist();
  }

  async function batchAddTags(tags) {
    if (Tool.isFile || isTrashView() || busy) return;
    const paths = Array.from(pickSel);
    if (!paths.length) { setNote("請先勾選至少一張照片。", true); return; }
    const clean = Array.isArray(tags) ? tags : parseTags(tags);
    if (!clean.length) { setNote("請輸入至少一個標籤。", true); return; }
    if (await applyTags(paths, clean, [])) {
      if ($("batchTagInput")) $("batchTagInput").value = "";
      setNote(`已把${quote(clean)}加到 ${paths.length} 個檔案。`);
    }
  }

  function onChange(st) {
    const curRel = typeof st.cur === "string" ? st.cur : String((st.cur && st.cur.rel) || "");
    if (curRel && curRel !== TRASH_REL) {
      trashViewActive = false;
      activeFolderRel = curRel;
    }
    if (st.cur !== lastCur) {
      lastCur = st.cur;
      filterSel.clear();
      untaggedOnly = false;
      clearSearchInput();
      pickSel.clear();
      hideTagHoverPreview();
      setNote("");
    }
    syncUI();
  }

  function openDetail(e) {
    hideTagHoverPreview();
    dlist = (fb.state.sorted || []).slice();
    dindex = Math.max(0, dlist.findIndex((x) => x.path === e.path));
    savedScroll = window.scrollY;
    inDetail = true;
    listDirty = false;
    setNote("");
    $("gallery").hidden = true;
    $("detail").hidden = false;
    setDetailLock(true);
    resetDetailZoom();
    renderDetail();
    window.scrollTo(0, 0);
    $("dback").focus();
  }

  function closeDetail() {
    if (!inDetail) return;
    inDetail = false;
    stopVideoPlayback();
    resetDetailZoom();
    setDetailLock(false);
    $("detail").hidden = true;
    $("gallery").hidden = false;
    setNote("");
    syncTrashButton();
    if (listDirty) { pruneFilter(); fb.rerender(true); } else syncUI();
    listDirty = false;
    window.scrollTo(0, savedScroll);
  }

  function go(d) {
    const j = dindex + d;
    if (j < 0 || j >= dlist.length) return;
    dindex = j;
    setNote("");
    resetDetailZoom();
    renderDetail();
  }

  function renderDetail() {
    const e = dlist[dindex];
    if (!e) return;
    const isVid = isVideoEntry(e);
    const inTrash = isTrashView() || String(e.path || "").startsWith(TRASH_REL + "/");
    const src = "/file/" + enc(e.path) + "?v=" + encodeURIComponent(String(e.mtime || 0));
    const dimg = $("dimg");
    const dvideo = $("dvideo");

    if (isVid) {
      if (dimg) { dimg.hidden = true; dimg.removeAttribute("src"); }
      if (dvideo) {
        dvideo.hidden = false;
        if (dvideo.getAttribute("src") !== src) { dvideo.src = src; dvideo.load(); }
      }
    } else {
      stopVideoPlayback();
      if (dvideo) dvideo.hidden = true;
      if (dimg) {
        dimg.hidden = false;
        if (dimg.getAttribute("src") !== src) dimg.src = src;
        dimg.alt = e.sub;
      }
    }

    const capEl = $("dcap");
    if (capEl) capEl.hidden = true;

    let linkEl = $("dtweetlink");
    if (!linkEl) {
      const actionsBox = $("ddelete") && $("ddelete").parentElement;
      if (actionsBox) {
        linkEl = document.createElement("a");
        linkEl.id = "dtweetlink";
        linkEl.className = "btn primary-lite dtweetlink-btn";
        linkEl.target = "_blank";
        linkEl.rel = "noopener noreferrer";
        actionsBox.prepend(linkEl);
      }
    }
    if (linkEl) {
      const tweetUrl = extractTweetUrl(e);
      if (tweetUrl) {
        linkEl.href = tweetUrl;
        linkEl.textContent = "開啟原貼文 ↗";
        linkEl.hidden = false;
      } else {
        linkEl.removeAttribute("href");
        linkEl.hidden = true;
      }
    }

    $("dpos").textContent = (dindex + 1) + " / " + dlist.length;
    $("dprev").disabled = dindex === 0;
    $("dnext").disabled = dindex === dlist.length - 1;
    $("dadd").disabled = busy || inTrash;
    $("drestore").hidden = !inTrash;
    $("drestore").disabled = busy;
    $("ddelete").textContent = inTrash ? "永久刪除" : "移至垃圾桶";
    $("ddelete").disabled = busy;

    const mine = tagsOf(e.path);
    const tbox = $("dtags");
    tbox.replaceChildren();
    const mineSplit = splitParentTags(mine);
    mineSplit.childTags.forEach((t) => tbox.append(makeChip(t + " ×", null, null, () => detailToggle(t), "從這個檔案拿掉標籤「" + t + "」", "", t)));
    if (mineSplit.parentTags.length) {
      tbox.append(makeParentSep());
      mineSplit.parentTags.forEach((t) => tbox.append(makeChip(t + " ×", null, null, () => detailToggle(t), "從這個檔案拿掉母標籤「" + t + "」", "is-parent-tag", t)));
    }
    $("dnotag").hidden = mine.length > 0;

    // 常用標籤：包含目前資料夾既有標籤，並確保 18+ 永遠可點選切換
    const rawFolderPaths = (fb.state && fb.state.raw ? fb.state.raw : []).map((x) => x.path);
    const usedMap = new Map(countTags(rawFolderPaths));
    const nsfwKey = Array.from(usedMap.keys()).find((t) => NSFW_TAGS.has(String(t || "").trim().toLowerCase())) || "18+";
    if (!usedMap.has(nsfwKey)) usedMap.set(nsfwKey, 0);

    const used = Array.from(usedMap.entries()).sort((a, b) => {
      if (a[0] === nsfwKey) return -1;
      if (b[0] === nsfwKey) return 1;
      return b[1] - a[1] || byText(a[0], b[0]);
    });

    const ubox = $("dused");
    ubox.replaceChildren();
    const usedSplit = splitParentTags(used);
    usedSplit.childTags.forEach(([t, c]) => {
      const on = mine.includes(t);
      const anc = getAncestors(t);
      const tip = "「" + t + "」" + (on ? "已加上，點一下拿掉" : (anc.length ? "點一下加上（會一併加上：" + anc.join("、") + "）" : "點一下加上"));
      ubox.append(makeChip(t, c, on, () => detailToggle(t), tip, t === nsfwKey ? "nsfw-chip" : "", t));
    });
    if (usedSplit.parentTags.length) {
      ubox.append(makeParentSep());
      usedSplit.parentTags.forEach(([t, c]) => {
        const on = mine.includes(t);
        const cls = (t === nsfwKey ? "nsfw-chip " : "") + "is-parent-tag";
        ubox.append(makeChip(t, c, on, () => detailToggle(t), "母標籤「" + t + "」" + (on ? "已加上，點一下拿掉" : "點一下加上"), cls, t));
      });
    }
    $("dnoused").hidden = used.length > 0;
    updateDatalist();
  }

  async function detailToggle(t) {
    const e = dlist[dindex];
    if (!e || isTrashView()) return;
    const has = tagsOf(e.path).includes(t);
    if (has) {
      if (await applyTags([e.path], [], [t], false)) {
        setNote("已從這個檔案拿掉「" + t + "」。");
      }
      return;
    }
    const directParents = getDirectParents(t);
    let chosenParents = [];
    let expandParents = true;
    if (directParents.length > 1) {
      const picked = await promptSelectParents(t, directParents);
      if (picked === null) return;
      chosenParents = picked;
      expandParents = false;
    } else if (directParents.length === 1) {
      chosenParents = getAncestors(t);
    }
    const addList = [t, ...chosenParents];
    if (await applyTags([e.path], addList, [], expandParents)) {
      if (addList.length > 1) setNote("已把「" + t + "」及母標籤（" + addList.slice(1).join("、") + "）加到這個檔案。");
      else setNote("已把「" + t + "」加到這個檔案。");
    }
  }

  async function detailAdd(ev) {
    ev.preventDefault();
    const e = dlist[dindex];
    if (!e || isTrashView()) return;
    const tags = parseTags($("dinput").value);
    if (!tags.length) { setNote("請輸入至少一個標籤。", true); return; }
    if (await applyTags([e.path], tags, [])) {
      $("dinput").value = "";
      setNote("已把" + quote(tags) + "加到這個檔案。");
    }
  }

  async function refreshTrashCount() {
    try {
      const data = await getJSON("/api/trash");
      trashCount = Number(data.count ?? (Array.isArray(data.images) ? data.images.length : 0)) || 0;
      syncTrashButton();
    } catch (_) {}
  }

  async function detailRestore() {
    if (Tool.isFile || busy || !inDetail) return;
    const e = dlist[dindex];
    if (!e) return;
    busy = true;
    renderDetail();
    try {
      const { ok, data } = await post("/api/images/restore", { paths: [e.path] });
      if (!ok) { setNote((data && data.error) || "復原失敗。", true); return; }
      dlist.splice(dindex, 1);
      await loadTags();
      await refreshTrashCount();
      if (!dlist.length) {
        closeDetail();
        await openTrashView();
        setNote("已復原檔案。");
        return;
      }
      if (dindex >= dlist.length) dindex = dlist.length - 1;
      renderDetail();
      setNote("已復原檔案回原相簿。");
    } finally {
      busy = false;
      if (inDetail) renderDetail(); else syncUI();
    }
  }

  async function detailDelete() {
    if (Tool.isFile || busy || !inDetail) return;
    const e = dlist[dindex];
    if (!e) return;

    const inTrash = isTrashView() || String(e.path || "").startsWith(TRASH_REL + "/");
    const kind = mediaLabel(e);
    const confirmed = await openOrgModal(
      inTrash ? `永久刪除${kind}` : "移至垃圾桶",
      inTrash
        ? `確定要永久刪除「${e.name}」嗎？此操作無法復原。`
        : `確定要將「${e.path}」移至垃圾桶嗎？可在「垃圾桶」復原或清空。`,
      inTrash ? "永久刪除" : "移至垃圾桶",
      true
    );
    if (!confirmed) return;

    busy = true;
    syncUI();
    try {
      stopVideoPlayback();
      const { ok, data } = inTrash
        ? await post("/api/trash/empty", { paths: [e.path] })
        : await post("/api/images/delete", { paths: [e.path] });
      if (!ok) {
        setNote((data && data.error) || "操作失敗。", true);
        return;
      }
      if (!inTrash) {
        delete tagMap[e.path];
        tagEls.delete(e.path);
      }
      dlist.splice(dindex, 1);
      listDirty = true;
      await refreshTrashCount();

      if (!dlist.length) {
        closeDetail();
        if (inTrash) {
          trashCount = 0;
          syncTrashButton();
          if (fb && fb.state) {
            fb.state.raw = [];
            fb.state.sorted = [];
          }
          clearMediaGrid();
          if ($("gempty")) {
            $("gempty").textContent = "垃圾桶是空的。";
            $("gempty").hidden = false;
          }
          syncUI();
        } else {
          await fb.load();
        }
        setNote(inTrash ? "已永久刪除。" : "已移至垃圾桶。");
        return;
      }
      if (dindex >= dlist.length) dindex = dlist.length - 1;
      resetDetailZoom();
      renderDetail();
      setNote(inTrash ? "已永久刪除。" : "已移至垃圾桶。");
      if (!inTrash) fb.load();
    } finally {
      busy = false;
      if (inDetail) renderDetail(); else syncUI();
    }
  }

  async function applyTags(paths, add, remove, expandParents = true) {
    if (busy || !paths.length) return false;
    busy = true;
    syncUI();
    const { ok, data } = await post("/api/tags/apply", { paths, add, remove, expand_parents: expandParents });
    busy = false;
    if (!ok) {
      setNote((data && data.error) || "儲存標籤失敗。", true);
      if (inDetail) renderDetail(); else syncUI();
      return false;
    }
    const touchedNsfw = [...add, ...remove].some((t) => NSFW_TAGS.has(String(t || "").trim().toLowerCase()));
    Object.entries((data && data.updated) || {}).forEach(([p, tags]) => {
      if (tags.length) tagMap[p] = tags; else delete tagMap[p];
      const row = tagEls.get(p);
      if (row) fillTagRow(row, p);
    });
    const hadFilter = untaggedOnly || filterSel.size > 0 || !!normQuery(tagSearchQuery);
    pruneFilter();
    if (inDetail) {
      if (hadFilter || touchedNsfw) listDirty = true;
      renderDetail();
    } else if (hadFilter || !showNsfw) {
      fb.rerender();
    } else {
      syncUI();
    }
    return true;
  }

  async function loadTwitterLookup() {
    authorCache.clear();
    try {
      const data = await getJSON("/api/twitter");
      const list = Array.isArray(data.accounts) ? data.accounts : [];
      twitterMap = new Map(
        list.map((acc) => [
          normalizeHandle(acc.handle || acc.id || ""),
          acc,
        ])
      );
    } catch (_) {
      twitterMap = new Map();
    }
  }

  async function loadTagImages() {
    try {
      const data = await getJSON("/api/tags/meta");
      tagImages = (data && data.images) || {};
      tagGroupImages = (data && data.group_images) || {};
      tagParents = (data && data.parents) || {};
      tagParentTags = Array.isArray(data && data.parent_tags) ? data.parent_tags : [];
    } catch (_) {
      tagImages = {};
      tagGroupImages = {};
      tagParents = {};
      tagParentTags = [];
    }
  }

  async function loadTags() {
    try {
      const data = await getJSON("/api/tags");
      tagMap = (data && data.tags) || {};
      setNote("");
    } catch (err) {
      tagMap = {};
      setNote((err && err.message) || "讀取標籤失敗。", true);
    }
    pruneFilter();
    if (!trashViewActive && (fb.state.raw || []).length) fb.rerender(); else syncUI();
    if (inDetail) renderDetail();
  }

  // 事件綁定：標籤／檔名／作者搜尋
  const tagSearchInput = $("tagSearchInput");
  if (tagSearchInput) {
    tagSearchInput.addEventListener("input", () => {
      tagSearchQuery = tagSearchInput.value;
      fb.rerender();
    });
    tagSearchInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        clearSearchInput();
        fb.rerender();
      } else if (ev.key === "Enter") {
        const q = normQuery(tagSearchInput.value);
        if (!q) return;
        const match = folderTagCounts().find(([t]) => String(t).toLowerCase().includes(q));
        if (match) {
          ev.preventDefault();
          untaggedOnly = false;
          if (filterSel.has(match[0])) filterSel.delete(match[0]);
          else filterSel.add(match[0]);
          fb.rerender();
        }
      }
    });
  }

  const tagSearchClear = $("tagSearchClear");
  if (tagSearchClear) {
    tagSearchClear.addEventListener("click", () => {
      clearSearchInput();
      fb.rerender();
    });
  }

  // 事件綁定：18+ 顯示開關
  const nsfwFilterBtn = $("nsfwFilterBtn");
  if (nsfwFilterBtn) {
    nsfwFilterBtn.addEventListener("click", () => {
      showNsfw = !showNsfw;
      if (!showNsfw) {
        for (const p of Array.from(pickSel)) {
          if (isNsfwPath(p)) pickSel.delete(p);
        }
        for (const t of Array.from(filterSel)) {
          if (NSFW_TAGS.has(String(t || "").trim().toLowerCase())) filterSel.delete(t);
        }
      }
      hideTagHoverPreview();
      fb.rerender();
    });
  }

  // 事件綁定：獨立垃圾桶按鈕（切換獨占垃圾桶 / 返回相簿）
  const trashBtn = $("trashBtn");
  if (trashBtn) {
    trashBtn.addEventListener("click", async () => {
      if (busy) return;
      if (trashViewActive) {
        await exitTrashView();
      } else {
        await openTrashView();
      }
    });
  }

  // 從垃圾桶切回一般相簿資料夾
  const foldersEl = $("folders");
  if (foldersEl) {
    foldersEl.addEventListener("click", (ev) => {
      if (!trashViewActive) return;
      const clickedChip = ev.target && ev.target.closest ? ev.target.closest(".chip") : null;
      if (!clickedChip) return;

      const targetRel = clickedChip.dataset.rel;
      trashViewActive = false;
      lastCur = null;
      pickSel.clear();
      filterSel.clear();
      untaggedOnly = false;
      clearSearchInput();
      hideTagHoverPreview();
      syncTrashButton();

      if (fb && fb.state) {
        fb.state.cur = null;
        if (fb.state.selected && typeof fb.state.selected.clear === "function") {
          fb.state.selected.clear();
        }
      }

      if (targetRel !== undefined && targetRel === activeFolderRel) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        foldersEl.querySelectorAll(".chip").forEach((c) => {
          const on = c === clickedChip;
          c.setAttribute("aria-pressed", on ? "true" : "false");
          c.classList.toggle("active", on);
        });
        fb.load();
      }
    }, true);
  }

  // 只在目前正在看該下載中帳號的相簿時，才自動即時更新
  let autoRefreshTimer = null;
  let autoRefreshInFlight = false;
  let lastWatchedHandles = new Set();

  function scheduleAccountRefresh(delayMs = 3500) {
    if (Tool.isFile || trashViewActive || inDetail || pickMode || busy) return;
    if (autoRefreshTimer) clearTimeout(autoRefreshTimer);
    autoRefreshTimer = setTimeout(async () => {
      autoRefreshTimer = null;
      if (Tool.isFile || trashViewActive || inDetail || pickMode || busy || autoRefreshInFlight) return;
      autoRefreshInFlight = true;
      try {
        await Promise.all([loadTags(), loadTagImages(), refreshTrashCount()]);
        if (fb && typeof fb.load === "function") {
          await fb.load();
        }
      } catch (_) {
        // 背景輪詢失敗不干擾目前畫面
      } finally {
        autoRefreshInFlight = false;
      }
    }, delayMs);
  }

  window.addEventListener("twitter:download-status", (ev) => {
    const activeHandles = extractActiveHandles(ev && ev.detail);
    if (isViewingDownloadingAccount(activeHandles)) {
      lastWatchedHandles = activeHandles;
      scheduleAccountRefresh(3500);
    } else if (lastWatchedHandles.size && isViewingDownloadingAccount(lastWatchedHandles)) {
      lastWatchedHandles = new Set();
      scheduleAccountRefresh(800);
    }
  });

  window.addEventListener("twitter:download-finished", (ev) => {
    const finishedHandles = extractActiveHandles(ev && ev.detail);
    const matched = finishedHandles.size
      ? isViewingDownloadingAccount(finishedHandles)
      : (lastWatchedHandles.size && isViewingDownloadingAccount(lastWatchedHandles));
    lastWatchedHandles = new Set();
    if (matched) scheduleAccountRefresh(500);
  });

  window.addEventListener("scroll", () => {
    if (hoverAnchorEl) positionHoverPreview(hoverAnchorEl);
  }, true);
  window.addEventListener("resize", () => {
    if (hoverAnchorEl) positionHoverPreview(hoverAnchorEl);
  });

  const dimg = $("dimg");
  const dphoto = dimg && dimg.closest(".dphoto");
  if (dimg && dphoto) {
    dphoto.addEventListener("mousedown", (ev) => {
      if (ev.button !== 0 || dimg.hidden) return;
      const canScrollX = dphoto.scrollWidth > dphoto.clientWidth + 1;
      const canScrollY = dphoto.scrollHeight > dphoto.clientHeight + 1;
      dragState = {
        startX: ev.clientX,
        startY: ev.clientY,
        scrollLeft: dphoto.scrollLeft,
        scrollTop: dphoto.scrollTop,
        basePanX: panX,
        basePanY: panY,
        useElastic: zoomScale <= 1 && !canScrollX && !canScrollY,
        moved: false,
      };
      dphoto.classList.add("is-dragging");
      ev.preventDefault();
    });

    window.addEventListener("mousemove", (ev) => {
      if (!dragState) return;
      const dx = ev.clientX - dragState.startX;
      const dy = ev.clientY - dragState.startY;
      if (Math.hypot(dx, dy) > 4) dragState.moved = true;

      if (dragState.useElastic) {
        const maxPull = 48;
        panX = Math.max(-maxPull, Math.min(maxPull, dragState.basePanX + dx * 0.35));
        panY = Math.max(-maxPull, Math.min(maxPull, dragState.basePanY + dy * 0.35));
        dimg.style.transform = `translate3d(${Math.round(panX)}px, ${Math.round(panY)}px, 0)`;
      } else {
        dphoto.scrollLeft = dragState.scrollLeft - dx;
        dphoto.scrollTop = dragState.scrollTop - dy;
      }
    });

    window.addEventListener("mouseup", () => {
      if (!dragState) return;
      const wasElastic = dragState.useElastic;
      dphoto.classList.remove("is-dragging");
      if (wasElastic) resetDetailPan();
      setTimeout(() => { dragState = null; }, 0);
    });

    dimg.addEventListener("click", (ev) => {
      if (dragState && dragState.moved) return;
      resetDetailPan();
      if (zoomScale > 1) resetDetailZoom();
      else applyZoom(dphoto, dimg, 2, ev.clientX, ev.clientY);
    });

    dphoto.addEventListener("wheel", (ev) => {
      if (dimg.hidden) return;
      if (zoomScale <= 1 && !ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      resetDetailPan();
      const factor = ev.deltaY < 0 ? 1.2 : 1 / 1.2;
      const next = zoomScale === 1 && ev.deltaY > 0 ? 1 : zoomScale * factor;
      applyZoom(dphoto, dimg, next, ev.clientX, ev.clientY);
    }, { passive: false });
  }

  $("orgModalCancel").addEventListener("click", () => closeOrgModal(false));
  $("orgModalConfirm").addEventListener("click", () => closeOrgModal(true));
  $("orgModal").addEventListener("click", (e) => {
    if (e.target === $("orgModal")) closeOrgModal(false);
  });

  $("pickModeBtn").addEventListener("click", () => {
    pickMode = !pickMode;
    if (!pickMode) pickSel.clear();
    syncUI();
  });

  $("pickAllBtn").addEventListener("click", () => {
    const visRaw = visibleRawEntries();
    const allPicked = visRaw.length > 0 && visRaw.every((e) => pickSel.has(e.path));
    if (allPicked) pickSel.clear();
    else visRaw.forEach((e) => pickSel.add(e.path));
    syncUI();
  });

  const batchTagForm = $("batchTagForm");
  if (batchTagForm) {
    batchTagForm.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      await batchAddTags($("batchTagInput") ? $("batchTagInput").value : "");
    });
  }

  $("batchTrashBtn").addEventListener("click", async () => {
    if (!pickSel.size || busy) return;
    const paths = Array.from(pickSel);
    const confirmed = await openOrgModal(
      "批次移至垃圾桶",
      `確定要將選取的 ${paths.length} 個檔案移至垃圾桶嗎？可在「垃圾桶」復原或清空。`,
      "移至垃圾桶",
      true
    );
    if (!confirmed) return;

    busy = true;
    setNote(`正在將 ${paths.length} 個檔案移至垃圾桶…`);
    try {
      const { ok, data } = await post("/api/images/delete", { paths });
      if (!ok) { setNote((data && data.error) || "移至垃圾桶失敗。", true); return; }
      (data.moved || paths).forEach((p) => { delete tagMap[p]; tagEls.delete(p); });
      pickSel.clear();
      pickMode = false;
      await refreshTrashCount();
      await fb.load();
      setNote(`已將 ${data.count || paths.length} 個檔案移至垃圾桶。`);
    } finally {
      busy = false;
      syncUI();
    }
  });

  $("batchRestoreBtn").addEventListener("click", async () => {
    if (!pickSel.size || busy) return;
    const paths = Array.from(pickSel);
    busy = true;
    setNote(`正在復原 ${paths.length} 個檔案…`);
    try {
      const { ok, data } = await post("/api/images/restore", { paths });
      if (!ok) { setNote((data && data.error) || "復原失敗。", true); return; }
      pickSel.clear();
      pickMode = false;
      await loadTags();
      await openTrashView();
      setNote(`已復原 ${data.count || 0} 個檔案回原相簿。`);
    } finally {
      busy = false;
      syncUI();
    }
  });

  $("emptyTrashBtn").addEventListener("click", async () => {
    if (busy || !isTrashView()) return;
    const confirmed = await openOrgModal(
      "清空垃圾桶",
      "確定要永久刪除垃圾桶內的所有檔案嗎？此操作無法復原。",
      "確認清空",
      true
    );
    if (!confirmed) return;

    busy = true;
    setNote("正在清空垃圾桶…");
    try {
      const { ok, data } = await post("/api/trash/empty", {});
      if (!ok) { setNote((data && data.error) || "清空失敗。", true); return; }
      pickSel.clear();
      pickMode = false;
      trashCount = 0;
      syncTrashButton();
      if (fb && fb.state) {
        fb.state.raw = [];
        fb.state.sorted = [];
      }
      clearMediaGrid();
      if ($("gempty")) {
        $("gempty").textContent = "垃圾桶是空的。";
        $("gempty").hidden = false;
      }
      setNote(`已永久刪除 ${data.removed || 0} 個檔案，垃圾桶已清空。`);
    } finally {
      busy = false;
      syncUI();
    }
  });

  $("fmode").addEventListener("change", () => fb.rerender());
  $("fclear").addEventListener("click", () => {
    filterSel.clear();
    untaggedOnly = false;
    clearSearchInput();
    fb.rerender();
  });
  $("fscan").addEventListener("click", async () => {
    if (Tool.isFile) return;
    await Promise.all([loadTwitterLookup(), loadTags(), loadTagImages(), refreshTrashCount()]);
    if (trashViewActive) await openTrashView();
    else await fb.load();
  });
  $("dform").addEventListener("submit", detailAdd);
  $("dback").addEventListener("click", closeDetail);
  $("dprev").addEventListener("click", () => go(-1));
  $("dnext").addEventListener("click", () => go(1));
  $("drestore").addEventListener("click", detailRestore);
  $("ddelete").addEventListener("click", detailDelete);

  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && pendingModalResolver) {
      ev.preventDefault();
      closeOrgModal(false);
      return;
    }
    if (!inDetail || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const t = ev.target && ev.target.tagName;
    if (t === "INPUT" || t === "SELECT" || t === "TEXTAREA") return;
    if (ev.key === "ArrowLeft") { ev.preventDefault(); go(-1); }
    else if (ev.key === "ArrowRight") { ev.preventDefault(); go(1); }
    else if (ev.key === "Escape") { ev.preventDefault(); closeDetail(); }
  });

  async function init() {
    if (!Tool.isFile) {
      const foldersReq = getJSON("/api/folders");
      foldersReq.then((d) => {
        trashCount = Number((d && d.trash_count) || 0);
        syncTrashButton();
      }).catch(() => {});
      await Promise.all([loadTwitterLookup(), loadTags(), loadTagImages()]);
      await fb.load(foldersReq);
      syncTrashButton();
      return;
    }
    await fb.load();
  }

  init();
})();