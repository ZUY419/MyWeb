/* 三個頁面共用的程式：小工具函式、和 start_merger.py 溝通、相簿瀏覽器。 */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const enc = (p) => p.split("/").map(encodeURIComponent).join("/");
  const pad = (n) => String(n).padStart(2, "0");
  const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const natural = naturalCollator.compare;
  const byName = (a, b) => natural(a.sub, b.sub);
  const byFolderName = (a, b) => natural(a.name || a.rel || "", b.name || b.rel || "");
  const extOf = (n) => { const i = n.lastIndexOf("."); return i > 0 ? n.slice(i) : ""; };
  const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi", ".ogv"]);
  const isVideo = (e) => {
    if (!e) return false;
    if (e.type === "video" || e.kind === "video") return true;
    return VIDEO_EXTS.has(extOf(e.path || e.sub || "").toLowerCase());
  };
  const isFile = location.protocol === "file:";
  const NO_SERVER = "連不上 start_merger.py。請確認它還在執行，並且是從它開啟的網址（http://127.0.0.1:…）進入這個頁面，而不是直接雙擊 .html 檔。";
  const FILE_MSG = "這個頁面是直接用檔案開啟的，無法讀取資料夾。請先執行 start_merger.py，再用它顯示的網址（http://127.0.0.1:…）開啟。";
  const LAST_KEY = "photo-tools.lastFolder";

  function fmtDate(sec) {
    if (!sec) return "";
    const d = new Date(sec * 1000);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function sortByMode(list, mode, customComparator, mergedAnchors) {
    const out = list.slice();
    if (typeof customComparator === "function") {
      return out.sort((a, b) => customComparator(a, b, mode));
    }
    if (mode === "name") {
      out.sort(byName);
    } else {
      const dir = mode === "mtime-asc" ? 1 : -1;
      out.sort((a, b) => (a.mtime - b.mtime) * dir || byName(a, b));
    }

    // 若有紀錄「合成圖 -> 來源檔清單」，將合成圖吸附到來源群組之後，避免因 mtime 精度或排序方向跑位
    if (mergedAnchors && typeof mergedAnchors.entries === "function" && mergedAnchors.size > 0) {
      const byPath = new Map(out.map((e) => [e.path, e]));
      const anchoredSet = new Set();
      const anchorsByTarget = new Map();

      for (const [mergedPath, srcPaths] of mergedAnchors.entries()) {
        if (!byPath.has(mergedPath) || !Array.isArray(srcPaths) || !srcPaths.length) continue;
        const target = srcPaths.find((p) => byPath.has(p));
        if (!target) continue;
        anchoredSet.add(mergedPath);
        const arr = anchorsByTarget.get(target) || [];
        arr.push(byPath.get(mergedPath));
        anchorsByTarget.set(target, arr);
      }

      if (anchoredSet.size > 0) {
        const placed = [];
        for (const entry of out) {
          if (anchoredSet.has(entry.path)) continue;
          placed.push(entry);
          const children = anchorsByTarget.get(entry.path);
          if (children) {
            placed.push(...children);
          }
        }
        for (const entry of out) {
          if (anchoredSet.has(entry.path) && !placed.includes(entry)) {
            placed.push(entry);
          }
        }
        return placed;
      }
    }
    return out;
  }

  function sortFolders(list, mode) {
    const out = list.slice();
    if (mode === "name") return out.sort(byFolderName);
    if (mode === "mtime-asc" || mode === "mtime-desc") {
      const dir = mode === "mtime-asc" ? 1 : -1;
      return out.sort((a, b) => ((a.mtime || 0) - (b.mtime || 0)) * dir || byFolderName(a, b));
    }
    return out.sort((a, b) => ((b.count || 0) - (a.count || 0)) || byFolderName(a, b));
  }

  async function getJSON(url) {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) {
      let msg = "http " + r.status;
      try { const j = await r.json(); if (j && j.error) msg = j.error; } catch (e) { /* 沒有訊息就用狀態碼 */ }
      throw new Error(msg);
    }
    return r.json();
  }

  async function post(url, body) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "image-merger" },
        body: JSON.stringify(body || {}),
      });
      const data = await r.json().catch(() => ({}));
      return { ok: r.ok, data };
    } catch (e) {
      return { ok: false, data: { error: "連不上 start_merger.py，請確認它還在執行。" } };
    }
  }

  function remember(rel) { try { sessionStorage.setItem(LAST_KEY, rel); } catch (e) { /* 無法儲存就算了 */ } }
  function recall() { try { return sessionStorage.getItem(LAST_KEY); } catch (e) { return null; } }

  function defaultFolderChip(f) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.setAttribute("aria-pressed", "false");
    const nm = document.createElement("span");
    nm.className = "cn";
    nm.textContent = f.name;
    const ct = document.createElement("span");
    ct.className = "cc";
    ct.textContent = f.count + " 檔";
    b.append(nm, ct);
    return b;
  }

  function folderBrowser(opts) {
    opts = opts || {};
    const st = { root: "", base: "", cur: null, curBtn: null, raw: [], sorted: [] };
    const mergedAnchors = new Map();
    const tiles = new Map();
    let chips = [];
    let seq = 0;
    const picked = new Set();
    let allBtn = null;

    const scanEl = $(opts.scanId || "fscan");
    const sortEl = $(opts.sortId || "gsort");
    const tileSortEl = opts.tileSortId ? $(opts.tileSortId) : null;
    const foldersEl = $(opts.foldersId || "folders");
    const gridEl = $(opts.gridId || "grid");
    const emptyEl = $(opts.emptyId || "gempty");
    const titleEl = $(opts.titleId || "gtitle");
    const countEl = $(opts.countId || "gcount");
    const whereEl = $(opts.whereId || "where");

    const fire = () => { if (opts.onChange) opts.onChange(st); };
    function updateCount() {
      if (!countEl) return;
      if (!st.cur) { countEl.textContent = ""; return; }
      const extra = opts.extraCount ? opts.extraCount() : "";
      const total = st.raw.length === st.sorted.length ? st.sorted.length + " 檔" : "顯示 " + st.sorted.length + " / 共 " + st.raw.length + " 檔";
      countEl.textContent = total + (extra ? "，" + extra : "");
    }
    function clearGrid() {
      stopLazy();
      renderedUpTo = 0;
      tiles.clear();
      if (gridEl) gridEl.replaceChildren();
      st.raw = [];
      st.sorted = [];
    }

    function buildChip(f, isAll) {
      if (typeof opts.renderFolderChip === "function") {
        const custom = opts.renderFolderChip(f, { isAll, multi: !!opts.multi });
        if (custom) return custom;
      }
      const b = defaultFolderChip(f);
      if (isAll) b.classList.add("all");
      return b;
    }

    function reorderChips() {
      if (!foldersEl || !chips.length) return;
      const mode = sortEl ? sortEl.value : "count-desc";
      const ordered = sortFolders(chips.map((c) => c.f), mode);
      const chipByRel = new Map(chips.map((c) => [c.f.rel, c]));
      const frag = document.createDocumentFragment();
      if (allBtn) frag.append(allBtn);
      ordered.forEach((f) => {
        const c = chipByRel.get(f.rel);
        if (c) frag.append(c.b);
      });
      foldersEl.replaceChildren(frag);
    }

    async function load(pre) {
      if (isFile) {
        if (emptyEl) emptyEl.textContent = FILE_MSG;
        if (scanEl) scanEl.disabled = true;
        return;
      }
      if (scanEl) scanEl.disabled = true;
      if (emptyEl) emptyEl.textContent = "正在讀取相簿…";
      try {
        renderFolders(await (pre && typeof pre.then === "function" ? pre : getJSON("/api/folders")));
      } catch (e) {
        seq++;
        st.cur = null; chips = [];
        clearGrid();
        if (foldersEl) foldersEl.replaceChildren();
        if (whereEl) whereEl.textContent = "";
        if (emptyEl) emptyEl.textContent = NO_SERVER;
        fire();
      }
      if (scanEl) scanEl.disabled = false;
    }

    function renderFolders(d) {
      seq++;
      chips = []; picked.clear(); allBtn = null;
      st.root = d.root;
      st.base = d.base || d.root;
      st.cur = null; st.curBtn = null;
      clearGrid();
      if (titleEl) titleEl.textContent = "選擇相簿";
      if (countEl) countEl.textContent = "";
      if (whereEl) whereEl.textContent = "掃描位置：「" + d.root + "」這一層";
      if (foldersEl) foldersEl.replaceChildren();
      fire();
      if (!d.folders.length) {
        if (emptyEl) emptyEl.textContent = "這一層沒有相簿，也沒有媒體檔。把相簿資料夾放到和 start_merger.py 同一層，再按「重新掃描」。";
        return;
      }
      if (emptyEl) emptyEl.textContent = "點上方的相簿，查看裡面的照片與影片。";
      if (opts.multi && foldersEl) {
        const totalPhotos = d.folders.reduce((n, f) => n + f.count, 0);
        const all = buildChip({ name: "全部相簿", rel: "__ALL__", count: totalPhotos }, true);
        all.setAttribute("aria-pressed", "false");
        all.addEventListener("click", () => {
          const full = chips.filter((c) => c.f.count > 0);
          const allOn = full.length && full.every((c) => picked.has(c.f.rel));
          picked.clear();
          if (!allOn) full.forEach((c) => picked.add(c.f.rel));
          applyPicked();
        });
        allBtn = all;
        foldersEl.append(all);
      }
      const mode = sortEl ? sortEl.value : "count-desc";
      sortFolders(d.folders, mode).forEach((f) => {
        const b = buildChip(f, false);
        b.setAttribute("aria-pressed", "false");
        b.addEventListener("click", () => {
          if (!opts.multi) return select(f, b);
          if (picked.has(f.rel)) picked.delete(f.rel); else picked.add(f.rel);
          applyPicked();
        });
        chips.push({ f, b });
        if (foldersEl) foldersEl.append(b);
      });
      const last = recall();
      if (opts.multi) {
        const rels = last === null ? [] : last.split("\n");
        rels.forEach((r) => { if (chips.some((c) => c.f.rel === r && c.f.count > 0)) picked.add(r); });
        if (picked.size) applyPicked();
      } else {
        const hit = last === null ? null : chips.find((c) => c.f.rel === last && c.f.count > 0);
        if (hit) select(hit.f, hit.b);
      }
    }

    async function applyPicked() {
      const my = ++seq;
      const list = chips.filter((c) => picked.has(c.f.rel));
      chips.forEach((c) => c.b.setAttribute("aria-pressed", picked.has(c.f.rel) ? "true" : "false"));
      const full = chips.filter((c) => c.f.count > 0);
      if (allBtn) allBtn.setAttribute("aria-pressed", full.length && full.every((c) => picked.has(c.f.rel)) ? "true" : "false");
      remember(list.map((c) => c.f.rel).join("\n"));
      clearGrid();
      st.curBtn = null;
      if (!list.length) {
        st.cur = null;
        if (titleEl) titleEl.textContent = "選擇相簿";
        if (emptyEl) emptyEl.textContent = "點上方的相簿（可以選很多個），或按「全部相簿」。";
        fire(); updateCount();
        return;
      }
      const names = list.map((c) => c.f.name);
      st.cur = { name: names.join("、"), rel: list.map((c) => c.f.rel).join("\n") };
      if (titleEl) {
        titleEl.textContent = full.length && list.length === full.length ? "全部相簿的媒體" :
          list.length === 1 ? "「" + names[0] + "」內的媒體" : "已選 " + list.length + " 個相簿的媒體";
      }
      if (emptyEl) emptyEl.textContent = "讀取中…";
      fire(); updateCount();
      let results;
      try {
        const qs = list.map((c) => "folder=" + encodeURIComponent(c.f.rel)).join("&");
        results = [await getJSON("/api/images?" + qs)];
      } catch (e) {
        if (my === seq && emptyEl) emptyEl.textContent = "讀取相簿失敗，請按「重新掃描」再試。";
        return;
      }
      if (my !== seq) return;
      const seen = new Set();
      st.raw = [];
      results.forEach((d) => d.images.forEach((e) => {
        if (seen.has(e.path)) return;
        seen.add(e.path);
        st.raw.push(list.length > 1 ? Object.assign({}, e, { sub: e.path }) : e);
      }));
      if (!st.raw.length) {
        if (emptyEl) emptyEl.textContent = "選的相簿裡沒有照片或影片。";
        fire(); updateCount();
        return;
      }
      if (emptyEl) emptyEl.textContent = "";
      renderTiles();
    }

    async function select(f, btn) {
      const my = ++seq;
      st.cur = f; st.curBtn = btn;
      chips.forEach((c) => c.b.setAttribute("aria-pressed", c.b === btn ? "true" : "false"));
      remember(f.rel);
      clearGrid();
      if (titleEl) titleEl.textContent = "「" + f.name + "」內的媒體";
      if (emptyEl) emptyEl.textContent = "讀取中…";
      fire(); updateCount();
      let d;
      try {
        d = await getJSON("/api/images?folder=" + encodeURIComponent(f.rel));
      } catch (e) {
        if (my === seq && emptyEl) emptyEl.textContent = "讀取這個相簿失敗，請按「重新掃描」再試。";
        return;
      }
      if (my !== seq) return;
      st.raw = d.images;
      if (!st.raw.length) {
        if (emptyEl) emptyEl.textContent = "這個相簿裡沒有照片或影片。";
        fire(); updateCount();
        return;
      }
      if (emptyEl) emptyEl.textContent = "";
      renderTiles();
    }

    const BATCH = 150;
    let renderedUpTo = 0, sentinel = null, sentinelIO = null, videoIO = null;

    function stopLazy() {
      if (sentinelIO) { sentinelIO.disconnect(); sentinelIO = null; }
      if (sentinel) { sentinel.remove(); sentinel = null; }
      if (videoIO) { videoIO.disconnect(); videoIO = null; }
    }

    function buildTile(e) {
      const el = document.createElement(opts.onTile ? "button" : "div");
      el.className = "tile";
      el.title = e.sub + "\n" + fmtDate(e.mtime);
      if (opts.onTile) {
        el.type = "button";
        el.setAttribute("aria-pressed", "false");
        el.addEventListener("click", () => opts.onTile(e));
      }
      const ver = encodeURIComponent(String(e.mtime || 0));
      const mediaUrl = "/file/" + enc(e.path) + "?v=" + ver;
      let thumbEl;
      if (isVideo(e)) {
        const vid = document.createElement("video");
        vid.muted = true;
        vid.playsInline = true;
        vid.preload = "none";
        const src = mediaUrl + "#t=0.1";
        if (typeof IntersectionObserver === "function") {
          if (!videoIO) {
            videoIO = new IntersectionObserver((entries) => {
              entries.forEach((en) => {
                if (!en.isIntersecting) return;
                const v = en.target;
                videoIO.unobserve(v);
                v.preload = "metadata";
                v.src = v.dataset.src;
              });
            }, { rootMargin: "400px" });
          }
          vid.dataset.src = src;
          videoIO.observe(vid);
        } else {
          vid.preload = "metadata";
          vid.src = src;
        }
        thumbEl = vid;
      } else {
        const img = document.createElement("img");
        img.src = "/thumb/" + enc(e.path) + "?w=360&v=" + ver;
        img.alt = e.sub;
        img.loading = "lazy";
        img.decoding = "async";
        thumbEl = img;
      }
      const cap = document.createElement("span"); cap.className = "cap";
      const cn = document.createElement("span"); cn.textContent = e.sub;
      const cd = document.createElement("span"); cd.className = "cd"; cd.textContent = fmtDate(e.mtime);
      cap.append(cn, cd);
      const badge = document.createElement("span"); badge.className = "badge";
      el.append(thumbEl, cap, badge);
      if (opts.decorate) opts.decorate(el, e);
      tiles.set(e.path, { el, badge });
      return el;
    }

    function appendBatch(n) {
      const end = Math.min(st.sorted.length, renderedUpTo + n);
      if (end <= renderedUpTo) return false;
      const frag = document.createDocumentFragment();
      for (let i = renderedUpTo; i < end; i++) frag.append(buildTile(st.sorted[i]));
      if (gridEl) gridEl.append(frag);
      renderedUpTo = end;
      return true;
    }

    function setupSentinel() {
      if (renderedUpTo >= st.sorted.length || !gridEl) return;
      if (typeof IntersectionObserver !== "function") {
        appendBatch(st.sorted.length);
        return;
      }
      sentinel = document.createElement("div");
      sentinel.className = "grid-sentinel";
      sentinel.setAttribute("aria-hidden", "true");
      gridEl.after(sentinel);
      sentinelIO = new IntersectionObserver((entries) => {
        if (!entries.some((en) => en.isIntersecting)) return;
        if (appendBatch(BATCH)) {
          if (opts.onAppend) opts.onAppend(st);
          updateCount();
        }
        if (renderedUpTo >= st.sorted.length) { stopLazy(); return; }
        sentinelIO.unobserve(sentinel);
        sentinelIO.observe(sentinel);
      }, { rootMargin: "1200px 0px" });
      sentinelIO.observe(sentinel);
    }

    function renderTiles(keepCount) {
      const keep = keepCount ? renderedUpTo : 0;
      stopLazy();
      tiles.clear();
      if (gridEl) gridEl.replaceChildren();
      renderedUpTo = 0;
      const sortMode = tileSortEl ? tileSortEl.value : (sortEl ? sortEl.value : "mtime-desc");
      st.sorted = sortByMode(opts.filter ? st.raw.filter(opts.filter) : st.raw, sortMode, opts.tileSortComparator, mergedAnchors);
      if (emptyEl) emptyEl.textContent = st.raw.length && !st.sorted.length ? "沒有符合篩選條件的媒體。" : "";
      appendBatch(Math.max(BATCH, keep));
      setupSentinel();
      fire(); updateCount();
    }

    function mark(getNum) {
      st.sorted.forEach((e) => {
        const t = tiles.get(e.path);
        if (!t) return;
        const n = getNum(e);
        t.badge.textContent = n ? String(n) : "";
        t.el.classList.toggle("on", !!n);
        if (t.el.tagName === "BUTTON") t.el.setAttribute("aria-pressed", n ? "true" : "false");
      });
    }

    function setMergedAnchor(mergedPath, sourcePaths) {
      if (!mergedPath) return;
      if (Array.isArray(sourcePaths) && sourcePaths.length) {
        mergedAnchors.set(mergedPath, sourcePaths.slice());
      } else {
        mergedAnchors.delete(mergedPath);
      }
      if (st.raw.length) renderTiles(true);
    }

    if (scanEl) scanEl.addEventListener("click", () => load());
    if (sortEl) {
      sortEl.addEventListener("change", () => {
        reorderChips();
        if (!tileSortEl && st.raw.length) renderTiles();
      });
    }
    if (tileSortEl) {
      tileSortEl.addEventListener("change", () => {
        if (st.raw.length) renderTiles();
      });
    }

    return {
      state: st,
      load,
      rerenderFolders: () => { if (foldersEl && st.root) load(); },
      mark,
      updateCount,
      setMergedAnchor,
      rerender: (keepCount) => { if (st.raw.length) renderTiles(!!keepCount); },
      reselect: () => (opts.multi ? (picked.size ? applyPicked() : Promise.resolve()) : st.cur ? select(st.cur, st.curBtn) : Promise.resolve()),
    };
  }

  window.Tool = { $, enc, fmtDate, extOf, isVideo, getJSON, post, isFile, NO_SERVER, FILE_MSG, folderBrowser };
})();