(() => {
  const statCount = document.getElementById("statCount");
  const statSize = document.getElementById("statSize");
  const refreshBtn = document.getElementById("refreshBtn");
  const emptyBtn = document.getElementById("emptyBtn");
  const searchInput = document.getElementById("searchInput");
  const typePills = Array.from(document.querySelectorAll(".pill[data-type]"));
  const selectAllBtn = document.getElementById("selectAllBtn");
  const clearSelBtn = document.getElementById("clearSelBtn");
  const restoreSelBtn = document.getElementById("restoreSelBtn");
  const deleteSelBtn = document.getElementById("deleteSelBtn");
  const selCountRestore = document.getElementById("selCountRestore");
  const selCountDelete = document.getElementById("selCountDelete");
  const trashDirText = document.getElementById("trashDirText");
  const loadingState = document.getElementById("loadingState");
  const emptyState = document.getElementById("emptyState");
  const trashGrid = document.getElementById("trashGrid");

  const previewModal = document.getElementById("previewModal");
  const previewBackdrop = document.getElementById("previewBackdrop");
  const previewClose = document.getElementById("previewClose");
  const previewName = document.getElementById("previewName");
  const previewMeta = document.getElementById("previewMeta");
  const previewMediaWrap = document.getElementById("previewMediaWrap");
  const previewRestoreBtn = document.getElementById("previewRestoreBtn");
  const previewDeleteBtn = document.getElementById("previewDeleteBtn");

  const confirmModal = document.getElementById("confirmModal");
  const confirmBackdrop = document.getElementById("confirmBackdrop");
  const confirmTitle = document.getElementById("confirmTitle");
  const confirmMessage = document.getElementById("confirmMessage");
  const confirmCancelBtn = document.getElementById("confirmCancelBtn");
  const confirmOkBtn = document.getElementById("confirmOkBtn");

  let allItems = [];
  let filteredItems = [];
  let selectedPaths = new Set();
  let activeType = "all";
  let activePreviewItem = null;
  let confirmResolver = null;

  function toast(msg, ms = 3200) {
    if (window.MyWeb?.showToast) {
      window.MyWeb.showToast(msg, ms);
    } else if (window.MyWeb?.toast) {
      window.MyWeb.toast(msg, ms);
    }
  }

  function formatSize(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatDate(ts) {
    if (!ts) return "-";
    const d = new Date(ts * 1000);
    return d.toLocaleString("zh-TW", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function trashMediaUrl(relPath) {
    return `/api/trash/media?path=${encodeURIComponent(relPath)}`;
  }

  function openConfirm(title, message, okText = "確定", isDanger = true) {
    confirmTitle.textContent = title;
    confirmMessage.textContent = message;
    confirmOkBtn.textContent = okText;
    confirmOkBtn.classList.toggle("btn-danger", isDanger);
    confirmOkBtn.classList.toggle("btn-primary", !isDanger);
    confirmModal.classList.remove("hidden");
    return new Promise((resolve) => {
      confirmResolver = resolve;
    });
  }

  function closeConfirm(result) {
    confirmModal.classList.add("hidden");
    if (confirmResolver) {
      const fn = confirmResolver;
      confirmResolver = null;
      fn(result);
    }
  }

  function updateBulkUI() {
    const count = selectedPaths.size;
    selCountRestore.textContent = String(count);
    selCountDelete.textContent = String(count);
    clearSelBtn.disabled = count === 0;
    restoreSelBtn.disabled = count === 0;
    deleteSelBtn.disabled = count === 0;
    emptyBtn.disabled = allItems.length === 0;
  }

  function releasePreviewMedia() {
    const media = previewMediaWrap.querySelector("video, img");
    if (media) {
      if (media.tagName === "VIDEO") {
        try {
          media.pause();
        } catch {}
      }
      media.removeAttribute("src");
      if (media.load) {
        try {
          media.load();
        } catch {}
      }
    }
    previewMediaWrap.innerHTML = "";
  }

  function closePreview() {
    releasePreviewMedia();
    activePreviewItem = null;
    previewModal.classList.add("hidden");
  }

  function openPreview(item) {
    releasePreviewMedia();
    activePreviewItem = item;
    previewName.textContent = item.name;
    previewMeta.textContent = `原路徑：${item.restore_path} · ${formatSize(item.size)} · ${formatDate(item.mtime)}`;

    if (item.type === "video") {
      const v = document.createElement("video");
      v.controls = true;
      v.autoplay = true;
      v.preload = "metadata";
      v.src = trashMediaUrl(item.path);
      previewMediaWrap.appendChild(v);
    } else if (item.type === "image") {
      const img = document.createElement("img");
      img.alt = item.name;
      img.src = trashMediaUrl(item.path);
      previewMediaWrap.appendChild(img);
    } else {
      const div = document.createElement("div");
      div.style.color = "var(--text-dim)";
      div.textContent = "此檔案格式不支援預覽";
      previewMediaWrap.appendChild(div);
    }
    previewModal.classList.remove("hidden");
  }

  function applyFilters() {
    const q = searchInput.value.trim().toLowerCase();
    filteredItems = allItems.filter((item) => {
      if (activeType !== "all" && item.type !== activeType) return false;
      if (q) {
        const hay = `${item.name} ${item.path} ${item.restore_path} ${item.media} ${item.account}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    renderGrid();
  }

  function renderGrid() {
    trashGrid.innerHTML = "";
    if (filteredItems.length === 0) {
      emptyState.classList.remove("hidden");
      const msg = emptyState.querySelector("p");
      if (msg) {
        msg.textContent = allItems.length === 0 ? "垃圾桶目前是空的" : "沒有符合篩選條件的檔案";
      }
      updateBulkUI();
      return;
    }
    emptyState.classList.add("hidden");

    const frag = document.createDocumentFragment();
    filteredItems.forEach((item) => {
      const card = document.createElement("div");
      card.className = `trash-card${selectedPaths.has(item.path) ? " selected" : ""}`;

      const selectWrap = document.createElement("label");
      selectWrap.className = "trash-select-wrap";
      selectWrap.title = "選取";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = selectedPaths.has(item.path);
      cb.addEventListener("change", () => {
        if (cb.checked) selectedPaths.add(item.path);
        else selectedPaths.delete(item.path);
        card.classList.toggle("selected", cb.checked);
        updateBulkUI();
      });
      selectWrap.appendChild(cb);
      card.appendChild(selectWrap);

      const thumb = document.createElement("div");
      thumb.className = "trash-thumb";
      thumb.addEventListener("click", () => openPreview(item));
      if (item.type === "image") {
        const img = document.createElement("img");
        img.loading = "lazy";
        img.alt = item.name;
        img.src = trashMediaUrl(item.path);
        thumb.appendChild(img);
      } else if (item.type === "video") {
        const v = document.createElement("video");
        v.muted = true;
        v.preload = "metadata";
        v.src = trashMediaUrl(item.path);
        thumb.appendChild(v);
        const badge = document.createElement("span");
        badge.className = "trash-thumb-badge";
        badge.textContent = "影片";
        thumb.appendChild(badge);
      } else {
        const span = document.createElement("span");
        span.style.color = "var(--text-dim)";
        span.style.fontSize = "0.85rem";
        span.textContent = item.ext || "檔案";
        thumb.appendChild(span);
      }
      card.appendChild(thumb);

      const info = document.createElement("div");
      info.className = "trash-info";
      const nameEl = document.createElement("div");
      nameEl.className = "trash-name";
      nameEl.textContent = item.name;
      nameEl.title = item.name;

      const originEl = document.createElement("div");
      originEl.className = "trash-origin";
      originEl.textContent = `原：${item.media} / ${item.account}`;
      originEl.title = item.restore_path;

      const metaEl = document.createElement("div");
      metaEl.className = "trash-meta";
      metaEl.textContent = `${formatSize(item.size)} · ${formatDate(item.mtime)}`;

      info.appendChild(nameEl);
      info.appendChild(originEl);
      info.appendChild(metaEl);
      card.appendChild(info);

      const actions = document.createElement("div");
      actions.className = "trash-card-actions";
      const rBtn = document.createElement("button");
      rBtn.type = "button";
      rBtn.className = "btn btn-sm btn-primary";
      rBtn.textContent = "還原";
      rBtn.addEventListener("click", () => restorePaths([item.path]));

      const dBtn = document.createElement("button");
      dBtn.type = "button";
      dBtn.className = "btn btn-sm btn-danger";
      dBtn.textContent = "徹底刪除";
      dBtn.addEventListener("click", () => deletePaths([item.path]));

      actions.appendChild(rBtn);
      actions.appendChild(dBtn);
      card.appendChild(actions);

      frag.appendChild(card);
    });
    trashGrid.appendChild(frag);
    updateBulkUI();
  }

  async function loadTrash() {
    loadingState.classList.remove("hidden");
    emptyState.classList.add("hidden");
    try {
      const res = await fetch("/api/trash/list", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      allItems = Array.isArray(data.items) ? data.items : [];
      if (data.trash_dir) trashDirText.textContent = data.trash_dir;
      statCount.textContent = `${Number(data.total_count || 0)} 個檔案`;
      statSize.textContent = formatSize(data.total_size || 0);
      // 移除已經不存在的選取項目
      const validSet = new Set(allItems.map((i) => i.path));
      selectedPaths = new Set(Array.from(selectedPaths).filter((p) => validSet.has(p)));
      applyFilters();
    } catch (err) {
      toast(`讀取垃圾桶失敗：${err.message || err}`);
    } finally {
      loadingState.classList.add("hidden");
    }
  }

  async function restorePaths(paths) {
    if (!paths.length) return;
    if (activePreviewItem && paths.includes(activePreviewItem.path)) {
      closePreview();
    }
    try {
      const res = await fetch("/api/trash/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      toast(`已還原 ${data.restored_count || 0} 個檔案`);
      paths.forEach((p) => selectedPaths.delete(p));
      await loadTrash();
    } catch (err) {
      toast(`還原失敗：${err.message || err}`);
    }
  }

  async function deletePaths(paths) {
    if (!paths.length) return;
    const ok = await openConfirm(
      "徹底刪除檔案",
      `確定要永久刪除這 ${paths.length} 個檔案嗎？此操作無法復原。`,
      "確定永久刪除",
      true
    );
    if (!ok) return;
    if (activePreviewItem && paths.includes(activePreviewItem.path)) {
      closePreview();
    }
    try {
      const res = await fetch("/api/trash/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      toast(`已徹底刪除 ${data.deleted_count || 0} 個檔案（釋放 ${formatSize(data.freed_bytes || 0)}）`);
      paths.forEach((p) => selectedPaths.delete(p));
      await loadTrash();
    } catch (err) {
      toast(`刪除失敗：${err.message || err}`);
    }
  }

  async function emptyTrash() {
    if (allItems.length === 0) return;
    const ok = await openConfirm(
      "清空垃圾桶",
      `確定要永久刪除垃圾桶內的全部 ${allItems.length} 個檔案嗎？此操作無法復原。`,
      "全部永久刪除",
      true
    );
    if (!ok) return;
    closePreview();
    try {
      const res = await fetch("/api/trash/empty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      toast(`已清空垃圾桶（刪除 ${data.deleted_count || 0} 個檔案，釋放 ${formatSize(data.freed_bytes || 0)}）`);
      selectedPaths.clear();
      await loadTrash();
    } catch (err) {
      toast(`清空失敗：${err.message || err}`);
    }
  }

  refreshBtn.addEventListener("click", loadTrash);
  emptyBtn.addEventListener("click", emptyTrash);
  searchInput.addEventListener("input", applyFilters);

  typePills.forEach((pill) => {
    pill.addEventListener("click", () => {
      typePills.forEach((p) => p.classList.toggle("active", p === pill));
      activeType = pill.dataset.type || "all";
      applyFilters();
    });
  });

  selectAllBtn.addEventListener("click", () => {
    filteredItems.forEach((i) => selectedPaths.add(i.path));
    renderGrid();
  });

  clearSelBtn.addEventListener("click", () => {
    selectedPaths.clear();
    renderGrid();
  });

  restoreSelBtn.addEventListener("click", () => restorePaths(Array.from(selectedPaths)));
  deleteSelBtn.addEventListener("click", () => deletePaths(Array.from(selectedPaths)));

  previewClose.addEventListener("click", closePreview);
  previewBackdrop.addEventListener("click", closePreview);
  previewRestoreBtn.addEventListener("click", () => {
    if (activePreviewItem) restorePaths([activePreviewItem.path]);
  });
  previewDeleteBtn.addEventListener("click", () => {
    if (activePreviewItem) deletePaths([activePreviewItem.path]);
  });

  confirmCancelBtn.addEventListener("click", () => closeConfirm(false));
  confirmBackdrop.addEventListener("click", () => closeConfirm(false));
  confirmOkBtn.addEventListener("click", () => closeConfirm(true));

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!confirmModal.classList.contains("hidden")) closeConfirm(false);
      else if (!previewModal.classList.contains("hidden")) closePreview();
    }
  });

  loadTrash();
})();
