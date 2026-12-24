(function () {
  "use strict";
  const { $, getJSON, post, isFile, FILE_MSG } = Tool;
  const STATUS_LABEL = {
    alive: "還活著",
    check: "需確認",
    dead: "疑似失效",
  };

  let records = [];
  let pasteTarget = "avatar"; // "avatar" | "banner"
  let pendingDeleteResolver = null;
  let lastSleepLabel = "0.2～0.6 秒";
  let activeHandles = new Set();
  let activeJobMap = new Map(); // handleKey -> job 物件
  let mediaStamp = Date.now(); // 頭像／橫幅的快取戳記：只有資料重新載入或上傳後才更新
  const zhCollator = new Intl.Collator("zh-Hant");

  function setNote(msg, err) {
    const n = $("twNote");
    if (!n) return;
    n.textContent = msg || "";
    n.classList.toggle("err", !!err);
  }

  function normalizeHandle(raw) {
    let h = String(raw || "").trim();
    const m = h.match(/(?:x\.com|twitter\.com)\/([^/?#]+)/i);
    if (m && !["home", "explore", "i", "search", "notifications", "messages"].includes(m[1].toLowerCase())) {
      h = m[1];
    }
    return h.replace(/^@+/, "").trim();
  }

  function normalizeHandleKey(raw) {
    return normalizeHandle(raw).toLowerCase();
  }

  function syncActiveHandlesFromWidget() {
    const w = window.TwitterDownloadWidget;
    const list = w && typeof w.getActiveHandles === "function" ? w.getActiveHandles() : [];
    activeHandles = new Set((list || []).map((h) => normalizeHandleKey(h)).filter(Boolean));
  }

  function updateJobMapFromDetail(detail) {
    const d = detail || {};
    const nextMap = new Map();
    const activeList = Array.isArray(d.active) ? d.active : [];
    activeList.forEach((job) => {
      const key = normalizeHandleKey((job && (job.handle || job.id)) || "");
      if (key) nextMap.set(key, job);
    });
    activeJobMap = nextMap;

    if (Array.isArray(d.activeHandles)) {
      activeHandles = new Set(d.activeHandles.map((h) => normalizeHandleKey(h)).filter(Boolean));
    } else {
      activeHandles = new Set(nextMap.keys());
    }
  }

  function applyButtonStates() {
    const box = $("twList");
    if (!box) return;
    box.querySelectorAll(".tw-card[data-handle]").forEach((card) => {
      const h = normalizeHandleKey(card.dataset.handle || "");
      const isRunning = activeHandles.has(h);
      const job = activeJobMap.get(h);
      const dlBtn = card.querySelector(".tw-dl");
      const editBtn = card.querySelector(".tw-edit");
      const delBtn = card.querySelector(".tw-del");
      const progEl = card.querySelector(".tw-progress");

      const isQueued = isRunning && job && job.status === "queued";
      if (dlBtn) {
        dlBtn.disabled = isRunning;
        dlBtn.classList.toggle("is-running", isRunning && !isQueued);
        dlBtn.classList.toggle("is-queued", isQueued);
        dlBtn.textContent = isQueued ? "排隊中" : isRunning ? "下載中" : "下載媒體";
      }
      if (editBtn) editBtn.disabled = isRunning;
      if (delBtn) delBtn.disabled = isRunning;

      if (progEl) {
        if (isRunning && job && job.message) {
          progEl.hidden = false;
          progEl.textContent = job.message;
        } else {
          progEl.hidden = true;
          progEl.textContent = "";
        }
      }
    });
  }

  function parsePhotoUpdated(val) {
    const s = String(val || "").trim();
    if (!s || s === "尚未更新") return null;
    const normalized = s.replace(/\//g, "-").replace(" ", "T");
    const ts = Date.parse(normalized);
    return Number.isNaN(ts) ? null : ts;
  }

  function compareAccounts(a, b, mode) {
    const nameA = String((a && (a.name || a.handle)) || "");
    const nameB = String((b && (b.name || b.handle)) || "");
    if (mode === "photo_desc" || mode === "photo_asc") {
      const ta = parsePhotoUpdated(a && a.last_photo_updated);
      const tb = parsePhotoUpdated(b && b.last_photo_updated);
      if (ta === null && tb === null) {
        return zhCollator.compare(nameA, nameB);
      }
      if (ta === null) return 1;
      if (tb === null) return -1;
      if (ta !== tb) return mode === "photo_desc" ? tb - ta : ta - tb;
      return zhCollator.compare(nameA, nameB);
    }
    return zhCollator.compare(nameA, nameB);
  }

  function buildProfileUrl(handle) {
    const h = normalizeHandle(handle);
    return h ? `https://x.com/${encodeURIComponent(h)}` : "";
  }

  function closeDeleteModal(result) {
    const backdrop = $("twDeleteModal");
    if (backdrop) {
      backdrop.hidden = true;
      backdrop.setAttribute("aria-hidden", "true");
    }
    if (pendingDeleteResolver) {
      const resolve = pendingDeleteResolver;
      pendingDeleteResolver = null;
      resolve(!!result);
    }
  }

  function confirmDeleteModal(r) {
    const backdrop = $("twDeleteModal");
    if (!backdrop || !$("twDeleteConfirm") || !$("twDeleteCancel")) {
      return Promise.resolve(false);
    }
    if (pendingDeleteResolver) {
      closeDeleteModal(false);
    }
    if ($("twDeleteDesc")) {
      $("twDeleteDesc").textContent = `確定要刪除 ${r.name} (@${r.handle}) 的紀錄嗎？此操作無法復原。`;
    }
    backdrop.hidden = false;
    backdrop.setAttribute("aria-hidden", "false");
    $("twDeleteCancel").focus();
    return new Promise((resolve) => {
      pendingDeleteResolver = resolve;
    });
  }

  function extractHandleFromStatus(url) {
    const m = (url || "").trim().match(/(?:x\.com|twitter\.com)\/([^/?#]+)\/status\/\d+/i);
    return m ? m[1].toLowerCase() : "";
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("讀取圖片失敗"));
      reader.readAsDataURL(file);
    });
  }

  function setInputFile(input, file) {
    if (!input || !file) return;
    if (typeof DataTransfer !== "undefined") {
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
    } else {
      input._pastedFile = file;
    }
  }

  function getInputFile(input) {
    if (!input) return null;
    if (input.files && input.files[0]) return input.files[0];
    return input._pastedFile || null;
  }

  function clearInputFile(input) {
    if (!input) return;
    input.value = "";
    input._pastedFile = null;
  }

  function resetForm() {
    if ($("twName")) $("twName").value = "";
    if ($("twHandle")) $("twHandle").value = "";
    if ($("twLast")) $("twLast").value = "";
    clearInputFile($("twAvatarFile"));
    clearInputFile($("twBannerFile"));
    updateMediaPickNote();
  }

  function syncPasteButtons() {
    const isAvatar = pasteTarget === "avatar";
    if ($("twPickAvatar")) {
      $("twPickAvatar").setAttribute("aria-pressed", isAvatar ? "true" : "false");
      $("twPickAvatar").classList.toggle("active", isAvatar);
    }
    if ($("twPickBanner")) {
      $("twPickBanner").setAttribute("aria-pressed", !isAvatar ? "true" : "false");
      $("twPickBanner").classList.toggle("active", !isAvatar);
    }
    if ($("twFileAvatarBtn")) $("twFileAvatarBtn").hidden = !isAvatar;
    if ($("twFileBannerBtn")) $("twFileBannerBtn").hidden = isAvatar;
  }

  function updateMediaPickNote() {
    const note = $("twMediaPickNote");
    if (!note) return;
    const a = getInputFile($("twAvatarFile"));
    const b = getInputFile($("twBannerFile"));
    const parts = [];
    if (a) parts.push("頭像：" + (a.name || "剪貼簿圖片"));
    if (b) parts.push("橫幅：" + (b.name || "剪貼簿圖片"));
    const targetLabel = pasteTarget === "banner" ? "橫幅" : "頭像";
    note.textContent = parts.length
      ? "已準備 " + parts.join("、") + "（按「儲存／更新」後套用；目前貼上目標：" + targetLabel + "）"
      : "點「頭像／橫幅」會優先從剪貼簿讀取，並在「儲存／更新」後方顯示對應的選檔按鈕；目前貼上目標：" + targetLabel + "。";
  }

  async function tryReadClipboardImage(kind) {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== "function") {
      return false;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith("image/"));
        if (!imgType) continue;
        const blob = await item.getType(imgType);
        const ext = (imgType.split("/")[1] || "png").split(";")[0];
        const file = new File([blob], `${kind}.${ext}`, { type: imgType });
        const input = kind === "banner" ? $("twBannerFile") : $("twAvatarFile");
        setInputFile(input, file);
        updateMediaPickNote();
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  async function copyTextSafe(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function uploadSelectedMedia(handle) {
    const targets = [
      { input: $("twAvatarFile"), kind: "avatar" },
      { input: $("twBannerFile"), kind: "banner" },
    ];
    let latestAccounts = null;
    for (const t of targets) {
      const file = getInputFile(t.input);
      if (!file) continue;
      const mime = file.type || "image/png";
      const ext = (file.name && file.name.includes(".") ? file.name.split(".").pop() : mime.split("/")[1] || "png").toLowerCase();
      const dataUrl = await readFileAsDataUrl(file);
      const { ok, data } = await post("/api/twitter/upload-media", {
        handle,
        kind: t.kind,
        ext,
        data_base64: dataUrl,
      });
      if (!ok) throw new Error((data && data.error) || "上傳圖片失敗");
      latestAccounts = (data && data.accounts) || latestAccounts;
      mediaStamp = Date.now();
      clearInputFile(t.input);
    }
    updateMediaPickNote();
    return latestAccounts;
  }

  function render() {
    const q = (($("twSearch") && $("twSearch").value) || "").trim().toLowerCase();
    const sortMode = ($("twSort") && $("twSort").value) || "photo_desc";
    const box = $("twList");
    if (!box) return;
    box.replaceChildren();

    const filtered = records
      .filter((r) => {
        if (!q) return true;
        const handle = normalizeHandle(r.handle);
        const url = r.url || buildProfileUrl(handle);
        const stKey = r.status || "check";
        return [r.name, handle, r.last_saved, r.last_photo_updated, url, r.status_note, STATUS_LABEL[stKey], stKey].some((v) =>
          String(v || "").toLowerCase().includes(q)
        );
      })
      .slice()
      .sort((a, b) => compareAccounts(a, b, sortMode));

    if (!filtered.length) {
      box.textContent = "目前沒有符合的紀錄。";
      return;
    }

    const stamp = mediaStamp;
    filtered.forEach((r) => {
      const handle = normalizeHandle(r.handle);
      const handleKey = handle.toLowerCase();
      const profileUrl = buildProfileUrl(handle) || r.url || "";
      const isRunning = activeHandles.has(handleKey);
      const job = activeJobMap.get(handleKey);
      const stKey = r.status || "check";

      const card = document.createElement("div");
      card.className = "tagbox tw-card";
      card.dataset.handle = handleKey;
      card.style.minWidth = "0";

      const hero = document.createElement("div");
      hero.className = "tw-hero";
      if (r.banner) {
        const banner = document.createElement("img");
        banner.className = "tw-banner";
        banner.src = r.banner + (r.banner.includes("?") ? "&" : "?") + "t=" + stamp;
        banner.alt = (r.name || handle) + " 橫幅";
        banner.loading = "lazy";
        banner.decoding = "async";
        hero.append(banner);
      }
      if (r.avatar) {
        const avatar = document.createElement("img");
        avatar.className = "tw-avatar";
        avatar.src = r.avatar + (r.avatar.includes("?") ? "&" : "?") + "t=" + stamp;
        avatar.alt = (r.name || handle) + " 頭像";
        avatar.loading = "lazy";
        avatar.decoding = "async";
        hero.append(avatar);
      }

      const body = document.createElement("div");
      body.className = "tw-body";

      const titleRow = document.createElement("div");
      titleRow.className = "tw-title-row";
      const title = document.createElement("strong");
      title.textContent = `${r.name || handle} (@${handle})`;

      const badge = document.createElement("span");
      badge.className = `tw-status-badge is-${stKey}`;
      badge.textContent = STATUS_LABEL[stKey] || stKey;
      if (r.status_note) badge.title = r.status_note;
      titleRow.append(title, badge);

      const link = document.createElement("a");
      link.href = profileUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = profileUrl;

      const last = document.createElement("div");
      last.className = "hint";
      last.append("最後儲存：");
      const rawLast = (r.last_saved || "尚未開始").trim();
      if (/^https?:\/\//i.test(rawLast)) {
        const lastLink = document.createElement("a");
        lastLink.href = rawLast;
        lastLink.target = "_blank";
        lastLink.rel = "noopener noreferrer";
        lastLink.textContent = rawLast;
        last.append(lastLink);
      } else {
        last.append(rawLast);
      }

      const photoUpdated = document.createElement("div");
      photoUpdated.className = "hint";
      photoUpdated.textContent = "最後照片更新：" + ((r.last_photo_updated || "").trim() || "尚未更新");

      const progress = document.createElement("div");
      progress.className = "hint tw-progress";
      progress.hidden = !(isRunning && job && job.message);
      progress.textContent = (isRunning && job && job.message) ? job.message : "";

      const row = document.createElement("div");
      row.className = "tw-actions";

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "btn tw-edit";
      editBtn.disabled = isRunning;
      editBtn.textContent = "帶入編輯";
      editBtn.addEventListener("click", () => {
        if ($("twName")) $("twName").value = r.name || "";
        if ($("twHandle")) $("twHandle").value = handle;
        if ($("twLast")) $("twLast").value = r.last_saved === "尚未開始" ? "" : (r.last_saved || "");
        clearInputFile($("twAvatarFile"));
        clearInputFile($("twBannerFile"));
        updateMediaPickNote();
        if ($("twForm")) $("twForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
      });

      const dlBtn = document.createElement("button");
      dlBtn.type = "button";
      const isQueued = isRunning && job && job.status === "queued";
      dlBtn.className = "btn tw-dl" + (isQueued ? " is-queued" : isRunning ? " is-running" : "");
      dlBtn.disabled = isRunning;
      dlBtn.textContent = isQueued ? "排隊中" : isRunning ? "下載中" : "下載媒體";
      dlBtn.addEventListener("click", async () => {
        if (activeHandles.has(handleKey)) return;
        activeHandles.add(handleKey);
        if (window.TwitterDownloadWidget) {
          window.TwitterDownloadWidget.markRunning(handle);
          window.TwitterDownloadWidget.show();
        }
        applyButtonStates();

        const sleepLabel = (r && r.sleep_label) || lastSleepLabel || "0.2～0.6 秒";
        setNote(`正在下載 @${handle} 的照片與影片（間隔 ${sleepLabel}）…`);

        const { ok, data } = await post("/api/twitter/download-media", {
          id: r.id,
          handle,
        });
        if (!ok) {
          activeHandles.delete(handleKey);
          activeJobMap.delete(handleKey);
          applyButtonStates();
          return setNote((data && data.error) || `下載 @${handle} 失敗`, true);
        }
        if (data && data.job && data.job.sleep_label) {
          lastSleepLabel = data.job.sleep_label;
        }
        if (data && data.queued) {
          setNote(`已將 @${handle} 加入下載排隊。`);
        }
        if (window.TwitterDownloadWidget) {
          window.TwitterDownloadWidget.refresh();
        }
      });

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn tw-copy";
      copyBtn.textContent = "複製 ID";
      copyBtn.addEventListener("click", async () => {
        const ok = await copyTextSafe("@" + handle);
        setNote(ok ? `已複製 @${handle}` : `無法自動複製，請手動複製 @${handle}`, !ok);
      });

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn tw-del";
      delBtn.disabled = isRunning;
      delBtn.textContent = "刪除";
      delBtn.addEventListener("click", async () => {
        const confirmed = await confirmDeleteModal({ ...r, handle });
        if (!confirmed) return;
        delBtn.disabled = true;
        const { ok, data } = await post("/api/twitter/delete", { id: r.id });
        delBtn.disabled = false;
        if (!ok) return setNote((data && data.error) || "刪除失敗", true);
        records = (data && data.accounts) || [];
        render();
        setNote("已刪除 @" + handle);
      });

      row.append(editBtn, dlBtn, copyBtn, delBtn);
      body.append(titleRow, link, last, photoUpdated, progress, row);
      card.append(hero, body);
      box.append(card);
    });
  }

  async function load() {
    if (isFile) {
      setNote(FILE_MSG, true);
      return;
    }
    try {
      const d = await getJSON("/api/twitter");
      records = d.accounts || [];
      mediaStamp = Date.now();
      if (d.sleep_label) {
        lastSleepLabel = d.sleep_label;
      }
      if ($("twImportXlsx")) $("twImportXlsx").hidden = !d.has_xlsx;
      syncActiveHandlesFromWidget();
      render();
    } catch (e) {
      setNote((e && e.message) || "讀取失敗", true);
    }
  }

  function extractPastedImageFile(e) {
    const cd = e.clipboardData;
    if (!cd) return null;
    if (cd.items) {
      for (const it of cd.items) {
        if (it.kind === "file" && it.type && it.type.startsWith("image/")) {
          return it.getAsFile();
        }
      }
    }
    if (cd.files && cd.files.length) {
      const f = Array.from(cd.files).find((x) => x.type && x.type.startsWith("image/"));
      if (f) return f;
    }
    return null;
  }

  function bindMediaButton(btnId, fileBtnId, inputId, kind, label) {
    const btn = $(btnId);
    const fileBtn = $(fileBtnId);
    const input = $(inputId);
    if (!btn || !input) return;

    btn.addEventListener("click", async () => {
      pasteTarget = kind;
      syncPasteButtons();

      const got = await tryReadClipboardImage(kind);
      if (got) {
        setNote(`已從剪貼簿讀取${label}，按「儲存／更新」即可套用。`);
      } else {
        updateMediaPickNote();
        setNote(`剪貼簿中沒有圖片或需授權；已顯示「選${label}檔」按鈕，也可直接按 Ctrl+V。`);
      }
    });

    if (fileBtn) {
      fileBtn.addEventListener("click", () => {
        pasteTarget = kind;
        syncPasteButtons();
        input.click();
      });
    }
  }

  document.addEventListener("paste", (e) => {
    const file = extractPastedImageFile(e);
    if (!file) return;
    const isBanner = pasteTarget === "banner";
    const input = isBanner ? $("twBannerFile") : $("twAvatarFile");
    const namedFile = file.name
      ? file
      : new File([file], (isBanner ? "banner" : "avatar") + ".png", { type: file.type || "image/png" });
    setInputFile(input, namedFile);
    updateMediaPickNote();
    setNote(`已從剪貼簿貼上${isBanner ? "橫幅" : "頭像"}，按「儲存／更新」即可套用。`);
  });

  if ($("twDeleteCancel")) {
    $("twDeleteCancel").addEventListener("click", () => closeDeleteModal(false));
  }
  if ($("twDeleteConfirm")) {
    $("twDeleteConfirm").addEventListener("click", () => closeDeleteModal(true));
  }
  if ($("twDeleteModal")) {
    $("twDeleteModal").addEventListener("click", (e) => {
      if (e.target === $("twDeleteModal")) closeDeleteModal(false);
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && pendingDeleteResolver) {
      closeDeleteModal(false);
    }
  });

  bindMediaButton("twPickAvatar", "twFileAvatarBtn", "twAvatarFile", "avatar", "頭像");
  bindMediaButton("twPickBanner", "twFileBannerBtn", "twBannerFile", "banner", "橫幅");

  if ($("twAvatarFile")) $("twAvatarFile").addEventListener("change", updateMediaPickNote);
  if ($("twBannerFile")) $("twBannerFile").addEventListener("change", updateMediaPickNote);

  if ($("twForm")) {
    $("twForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const handle = normalizeHandle($("twHandle") ? $("twHandle").value : "");
      if (!handle) {
        return setNote("請填寫 ID", true);
      }
      const name = (($("twName") && $("twName").value) || "").trim() || handle;
      const profileUrl = buildProfileUrl(handle);
      const lastSaved = (($("twLast") && $("twLast").value) || "").trim() || "尚未開始";
      const existing = records.find((x) => normalizeHandleKey(x.handle) === normalizeHandleKey(handle));

      const payload = {
        name,
        handle,
        url: profileUrl,
        last_saved: lastSaved,
        last_photo_updated: existing && existing.last_photo_updated ? existing.last_photo_updated : "尚未更新",
      };
      const { ok, data } = await post("/api/twitter/upsert", payload);
      if (!ok) return setNote((data && data.error) || "儲存失敗", true);
      records = (data && data.accounts) || [];
      const saved = records.find((x) => normalizeHandleKey(x.handle) === normalizeHandleKey(handle));
      const resolvedHandle = saved ? normalizeHandle(saved.handle) : handle;
      try {
        const uploaded = resolvedHandle ? await uploadSelectedMedia(resolvedHandle) : null;
        if (uploaded) records = uploaded;
        resetForm();
        render();
        setNote("已儲存紀錄。");
      } catch (err) {
        render();
        setNote((err && err.message) || "帳號已儲存，但圖片上傳失敗", true);
      }
    });
  }

  if ($("twQuickApply")) {
    $("twQuickApply").addEventListener("click", async () => {
      const tweetUrl = (($("twQuickUrl") && $("twQuickUrl").value) || "").trim();
      const handle = extractHandleFromStatus(tweetUrl);
      if (!handle) {
        return setNote("請貼上完整的推文網址（例如 https://x.com/帳號/status/數字）。", true);
      }
      const existing = records.find((r) => r.id === handle || normalizeHandleKey(r.handle) === handle);
      const resolvedHandle = existing ? normalizeHandle(existing.handle) : handle;
      const payload = {
        name: existing ? existing.name : resolvedHandle,
        handle: resolvedHandle,
        url: buildProfileUrl(resolvedHandle),
        last_saved: tweetUrl,
        last_photo_updated: existing && existing.last_photo_updated ? existing.last_photo_updated : "尚未更新",
      };
      const { ok, data } = await post("/api/twitter/upsert", payload);
      if (!ok) return setNote((data && data.error) || "更新失敗", true);
      records = (data && data.accounts) || [];
      if ($("twQuickUrl")) $("twQuickUrl").value = "";
      render();
      setNote(`已儲存 @${resolvedHandle} 的最後儲存鏈結。`);
    });
  }

  if ($("twImportXlsx")) {
    $("twImportXlsx").addEventListener("click", async () => {
      const { ok, data } = await post("/api/twitter/import-xlsx", {});
      if (!ok) return setNote((data && data.error) || "匯入失敗", true);
      records = (data && data.accounts) || [];
      render();
      setNote(`已從 Excel 匯入 ${data.imported} 筆帳戶紀錄。`);
    });
  }

  if ($("twSearch")) {
    let searchTimer = null;
    $("twSearch").addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(render, 120);
    });
  }
  if ($("twSort")) $("twSort").addEventListener("change", render);

  if ($("twExport")) {
    $("twExport").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(records, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "twitter_bookmarks.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
  }

  window.addEventListener("twitter:download-status", (e) => {
    updateJobMapFromDetail(e && e.detail);
    applyButtonStates();
  });

  window.addEventListener("twitter:download-finished", (e) => {
    const detail = (e && e.detail) || {};
    updateJobMapFromDetail(detail);
    applyButtonStates();
    const latestJob = (detail.jobs || [])[0];
    if (latestJob && latestJob.message) {
      setNote(latestJob.message, latestJob.status === "error");
    }
    load();
  });

  syncPasteButtons();
  updateMediaPickNote();
  syncActiveHandlesFromWidget();
  load();
})();