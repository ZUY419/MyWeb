(function () {
  document.addEventListener("DOMContentLoaded", () => {
    const scanStatBadge = document.getElementById("scanStatBadge");
    const reclaimBadge = document.getElementById("reclaimBadge");
    const pillowWarn = document.getElementById("pillowWarn");
    const modePills = Array.from(document.querySelectorAll("#modePills .pill"));
    const thresholdRange = document.getElementById("thresholdRange");
    const thresholdVal = document.getElementById("thresholdVal");
    const autoSelectBtn = document.getElementById("autoSelectBtn");
    const scanBtn = document.getElementById("scanBtn");
    const actionBar = document.getElementById("actionBar");
    const selectedInfo = document.getElementById("selectedInfo");
    const clearSelectBtn = document.getElementById("clearSelectBtn");
    const deleteSelectedBtn = document.getElementById("deleteSelectedBtn");
    const groupsWrap = document.getElementById("groupsWrap");
    const foldersGrid = document.getElementById("foldersGrid");
    const dedupPreviewModal = document.getElementById("dedupPreviewModal");
    const dedupPreviewBackdrop = document.getElementById("dedupPreviewBackdrop");
    const dedupPreviewClose = document.getElementById("dedupPreviewClose");
    const dedupPreviewName = document.getElementById("dedupPreviewName");
    const dedupPreviewMeta = document.getElementById("dedupPreviewMeta");
    const dedupPreviewMedia = document.getElementById("dedupPreviewMedia");
    const dedupPreviewPrev = document.getElementById("dedupPreviewPrev");
    const dedupPreviewNext = document.getElementById("dedupPreviewNext");
    const dedupPreviewIdx = document.getElementById("dedupPreviewIdx");
    const dedupPreviewToggleSel = document.getElementById("dedupPreviewToggleSel");
    let previewGroupItems = [];
    let previewIndex = -1;

    function mediaUrl(relPath) {
      return `/api/album/media?path=${encodeURIComponent(relPath)}`;
    }

    function releasePreviewMedia() {
      if (!dedupPreviewMedia) return;
      const vid = dedupPreviewMedia.querySelector("video");
      if (vid) {
        try { vid.pause(); } catch {}
        vid.removeAttribute("src");
        try { vid.load(); } catch {}
      }
      const img = dedupPreviewMedia.querySelector("img");
      if (img) img.removeAttribute("src");
      dedupPreviewMedia.innerHTML = "";
    }

    function closePreviewModal() {
      releasePreviewMedia();
      previewGroupItems = [];
      previewIndex = -1;
      if (dedupPreviewModal) dedupPreviewModal.classList.add("hidden");
    }

    function syncPreviewSelBtn() {
      if (!dedupPreviewToggleSel || previewIndex < 0 || !previewGroupItems[previewIndex]) return;
      const it = previewGroupItems[previewIndex];
      const isSel = selectedPaths.has(it.path);
      dedupPreviewToggleSel.textContent = isSel ? "取消待刪除" : "標記為待刪除";
      dedupPreviewToggleSel.classList.toggle("btn-danger", !isSel);
    }

    function renderPreviewAt(idx) {
      if (!dedupPreviewModal || previewGroupItems.length === 0) return;
      previewIndex = (idx + previewGroupItems.length) % previewGroupItems.length;
      const it = previewGroupItems[previewIndex];
      releasePreviewMedia();
      if (it.type === "video") {
        const v = document.createElement("video");
        v.controls = true;
        v.autoplay = true;
        v.preload = "metadata";
        v.src = mediaUrl(it.path);
        dedupPreviewMedia.appendChild(v);
      } else {
        const img = document.createElement("img");
        img.alt = it.name;
        img.src = mediaUrl(it.path);
        dedupPreviewMedia.appendChild(img);
      }
      const resStr = it.width && it.height ? `${it.width}×${it.height} · ` : "";
      dedupPreviewName.textContent = it.name;
      dedupPreviewMeta.textContent = `${it.media || ""} / ${it.account || ""} · ${resStr}${formatSize(it.size)}${(it.tags && it.tags.length) ? ` · ${it.tags.length} 標籤` : ""}`;
      dedupPreviewIdx.textContent = `同群組第 ${previewIndex + 1} / ${previewGroupItems.length} 個檔案${previewIndex === 0 ? "（建議保留）" : ""}`;
      const showNav = previewGroupItems.length > 1;
      dedupPreviewPrev.classList.toggle("hidden", !showNav);
      dedupPreviewNext.classList.toggle("hidden", !showNav);
      syncPreviewSelBtn();
      dedupPreviewModal.classList.remove("hidden");
    }

    function openPreviewModal(groupItems, idx) {
      previewGroupItems = Array.isArray(groupItems) ? groupItems : [];
      renderPreviewAt(idx);
    }

    if (dedupPreviewClose) dedupPreviewClose.addEventListener("click", closePreviewModal);
    if (dedupPreviewBackdrop) dedupPreviewBackdrop.addEventListener("click", closePreviewModal);
    if (dedupPreviewPrev) dedupPreviewPrev.addEventListener("click", () => renderPreviewAt(previewIndex - 1));
    if (dedupPreviewNext) dedupPreviewNext.addEventListener("click", () => renderPreviewAt(previewIndex + 1));
    if (dedupPreviewToggleSel) {
      dedupPreviewToggleSel.addEventListener("click", () => {
        if (previewIndex < 0 || !previewGroupItems[previewIndex]) return;
        const p = previewGroupItems[previewIndex].path;
        if (selectedPaths.has(p)) selectedPaths.delete(p);
        else selectedPaths.add(p);
        syncPreviewSelBtn();
        renderGroups();
      });
    }
    document.addEventListener("keydown", (e) => {
      if (!dedupPreviewModal || dedupPreviewModal.classList.contains("hidden")) return;
      if (e.key === "Escape") closePreviewModal();
      else if (e.key === "ArrowLeft") renderPreviewAt(previewIndex - 1);
      else if (e.key === "ArrowRight") renderPreviewAt(previewIndex + 1);
    });

    const folderSelSummary = document.getElementById("folderSelSummary");
    const selectAllFoldersBtn = document.getElementById("selectAllFoldersBtn");
    const clearFoldersBtn = document.getElementById("clearFoldersBtn");

    let activeMode = "both";
    let groups = [];
    let selectedPaths = new Set();
    let itemSizeMap = new Map();
    let allFolders = [];
    let selectedFolders = new Set();

    function formatSize(bytes) {
      const b = Number(bytes || 0);
      if (b < 1024) return `${b} B`;
      if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
      if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
      return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }

    function thumbUrl(relPath) {
      return `/api/album/thumb?path=${encodeURIComponent(relPath)}`;
    }

    function updateActionBar() {
      const count = selectedPaths.size;
      if (count === 0) {
        actionBar.classList.add("hidden");
        return;
      }
      let bytes = 0;
      selectedPaths.forEach((p) => { bytes += itemSizeMap.get(p) || 0; });
      actionBar.classList.remove("hidden");
      selectedInfo.textContent = `已選取 ${count} 筆準備移至垃圾桶（可釋放 ${formatSize(bytes)}）`;
    }

    function renderGroups() {
      if (groups.length === 0) {
        groupsWrap.innerHTML = '<div class="dedup-empty">太棒了！沒有找到符合條件的重複或相似圖片。</div>';
        autoSelectBtn.disabled = true;
        updateActionBar();
        return;
      }

      autoSelectBtn.disabled = false;
      groupsWrap.innerHTML = "";

      groups.forEach((g) => {
        const card = document.createElement("div");
        card.className = "dedup-group-card";

        const head = document.createElement("div");
        head.className = "dedup-group-head";

        const title = document.createElement("div");
        title.className = "dedup-group-title";
        const kindBadge = document.createElement("span");
        kindBadge.className = `badge ${g.kind === "exact" ? "badge-blue" : "badge-warn"}`;
        kindBadge.textContent = g.kind === "exact" ? "完全重複" : "相似圖";
        const label = document.createElement("span");
        label.textContent = `${g.label} · ${g.items.length} 張`;
        title.appendChild(kindBadge);
        title.appendChild(label);

        const rightWrap = document.createElement("div");
        rightWrap.style.display = "flex";
        rightWrap.style.flexWrap = "wrap";
        rightWrap.style.alignItems = "center";
        rightWrap.style.gap = "6px";

        const keepBestBtn = document.createElement("button");
        keepBestBtn.type = "button";
        keepBestBtn.className = "btn btn-sm";
        keepBestBtn.textContent = "只保留推薦";
        keepBestBtn.addEventListener("click", () => {
          g.items.forEach((it, i) => {
            if (i === 0) selectedPaths.delete(it.path);
            else selectedPaths.add(it.path);
          });
          renderGroups();
        });

        const delAllBtn = document.createElement("button");
        delAllBtn.type = "button";
        delAllBtn.className = "btn btn-danger btn-sm";
        delAllBtn.textContent = "全選刪除此組";
        delAllBtn.addEventListener("click", () => {
          const allSelected = g.items.every((it) => selectedPaths.has(it.path));
          g.items.forEach((it) => {
            if (allSelected) selectedPaths.delete(it.path);
            else selectedPaths.add(it.path);
          });
          renderGroups();
        });

        const right = document.createElement("span");
        right.className = "badge badge-muted";
        right.textContent = `可釋放 ${formatSize(g.reclaimable)}`;

        rightWrap.appendChild(keepBestBtn);
        rightWrap.appendChild(delAllBtn);
        rightWrap.appendChild(right);

        head.appendChild(title);
        head.appendChild(rightWrap);

        const grid = document.createElement("div");
        grid.className = "dedup-items-grid";

        g.items.forEach((it, idx) => {
          itemSizeMap.set(it.path, Number(it.size || 0));
          const isBest = idx === 0;
          const isSel = selectedPaths.has(it.path);

          const tile = document.createElement("div");
          tile.className = `dedup-item${isBest ? " best" : ""}${isSel ? " selected" : ""}`;

          const wrap = document.createElement("div");
          wrap.className = "dedup-thumb-wrap";
          if (it.type === "image") {
            const img = document.createElement("img");
            img.src = thumbUrl(it.path);
            img.alt = it.name;
            img.loading = "lazy";
            wrap.appendChild(img);
          } else {
            wrap.style.display = "flex";
            wrap.style.alignItems = "center";
            wrap.style.justifyContent = "center";
            wrap.style.color = "#fff";
            wrap.textContent = "🎬 VIDEO";
          }

          const badge = document.createElement("div");
          badge.className = "dedup-item-badge";
          const syncBadge = () => {
            if (selectedPaths.has(it.path)) badge.textContent = "待刪除";
            else if (isBest) badge.textContent = "建議保留";
            else badge.textContent = "點擊選取";
          };
          syncBadge();
          wrap.appendChild(badge);

          const previewBtn = document.createElement("button");
          previewBtn.type = "button";
          previewBtn.className = "dedup-preview-btn";
          previewBtn.textContent = it.type === "video" ? "播放預覽" : "預覽";
          previewBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            openPreviewModal(g.items, idx);
          });
          wrap.appendChild(previewBtn);

          const info = document.createElement("div");
          info.className = "dedup-item-info";
          const nameEl = document.createElement("div");
          nameEl.className = "dedup-item-name";
          nameEl.textContent = it.name;
          nameEl.title = it.path;

          const resStr = it.width && it.height ? `${it.width}×${it.height} · ` : "";
          const meta1 = document.createElement("div");
          meta1.className = "dedup-item-meta";
          meta1.textContent = `${resStr}${formatSize(it.size)}`;

          const meta2 = document.createElement("div");
          meta2.className = "dedup-item-meta";
          meta2.textContent = `${it.account}${(it.tags && it.tags.length) ? ` · ${it.tags.length} 標籤` : ""}`;

          info.appendChild(nameEl);
          info.appendChild(meta1);
          info.appendChild(meta2);

          tile.appendChild(wrap);
          tile.appendChild(info);
          tile.addEventListener("click", () => {
            if (selectedPaths.has(it.path)) selectedPaths.delete(it.path);
            else selectedPaths.add(it.path);
            tile.classList.toggle("selected", selectedPaths.has(it.path));
            syncBadge();
            updateActionBar();
          });
          grid.appendChild(tile);
        });

        card.appendChild(head);
        card.appendChild(grid);
        groupsWrap.appendChild(card);
      });

      updateActionBar();
    }


    function updateFolderSummary() {
      if (!folderSelSummary) return;
      if (allFolders.length === 0) folderSelSummary.textContent = "無資料夾";
      else if (selectedFolders.size === allFolders.length) folderSelSummary.textContent = `全部 (${allFolders.length})`;
      else folderSelSummary.textContent = `已選 ${selectedFolders.size} / ${allFolders.length}`;
    }

    function renderFolders() {
      if (!foldersGrid) return;
      if (allFolders.length === 0) {
        foldersGrid.innerHTML = '<span style="font-size:0.8rem;color:var(--text-dim);">目前 Data/Picture Data/ 裡沒有媒體資料夾</span>';
        updateFolderSummary();
        return;
      }
      foldersGrid.innerHTML = "";
      allFolders.forEach((f) => {
        const label = document.createElement("label");
        const checked = selectedFolders.has(f.key);
        label.className = `dedup-folder-chip${checked ? " checked" : ""}`;
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = checked;
        cb.addEventListener("change", () => {
          if (cb.checked) selectedFolders.add(f.key);
          else selectedFolders.delete(f.key);
          label.classList.toggle("checked", cb.checked);
          updateFolderSummary();
        });
        const txt = document.createElement("span");
        txt.textContent = `${f.media} / ${f.account} (${f.count})`;
        label.appendChild(cb);
        label.appendChild(txt);
        foldersGrid.appendChild(label);
      });
      updateFolderSummary();
    }

    async function loadFolders() {
      try {
        const res = await fetch("/api/dedup/folders", { cache: "no-store" });
        const data = await res.json();
        allFolders = (data && data.ok && Array.isArray(data.folders)) ? data.folders : [];
        selectedFolders = new Set(allFolders.map((f) => f.key));
        renderFolders();
      } catch {
        if (foldersGrid) foldersGrid.innerHTML = '<span style="font-size:0.8rem;color:var(--text-dim);">無法載入資料夾清單</span>';
      }
    }

    if (selectAllFoldersBtn) {
      selectAllFoldersBtn.addEventListener("click", () => {
        selectedFolders = new Set(allFolders.map((f) => f.key));
        renderFolders();
      });
    }
    if (clearFoldersBtn) {
      clearFoldersBtn.addEventListener("click", () => {
        selectedFolders.clear();
        renderFolders();
      });
    }

    async function runScan() {
      if (allFolders.length > 0 && selectedFolders.size === 0) {
        window.MyWeb?.showToast("請至少勾選一個要掃描的資料夾");
        return;
      }
      scanBtn.disabled = true;
      const oldText = scanBtn.textContent;
      scanBtn.textContent = "掃描中...";
      scanStatBadge.textContent = "正在掃描...";
      groupsWrap.innerHTML = '<div class="dedup-empty">正在比對檔案雜湊與圖片特徵，請稍候...</div>';
      selectedPaths.clear();
      updateActionBar();

      try {
        const res = await fetch("/api/dedup/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: activeMode,
            threshold: Number(thresholdRange.value || 6),
            folders: Array.from(selectedFolders),
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || "掃描失敗");
          return;
        }
        pillowWarn.classList.toggle("hidden", Boolean(data.has_pillow));
        groups = Array.isArray(data.groups) ? data.groups : [];
        scanStatBadge.className = "badge badge-green";
        scanStatBadge.textContent = `掃描 ${data.total_scanned} 筆 · ${groups.length} 組重複`;
        reclaimBadge.textContent = `可釋放 ${formatSize(data.total_reclaimable)}`;
        renderGroups();
      } catch {
        groupsWrap.innerHTML = '<div class="dedup-empty">無法連線至本機後端，請確認已執行 Code/start_myweb.bat。</div>';
      } finally {
        scanBtn.disabled = false;
        scanBtn.textContent = oldText;
      }
    }

    modePills.forEach((pill) => {
      pill.addEventListener("click", () => {
        modePills.forEach((p) => p.classList.toggle("active", p === pill));
        activeMode = pill.dataset.mode || "both";
      });
    });

    thresholdRange.addEventListener("input", () => {
      thresholdVal.textContent = thresholdRange.value;
    });

    autoSelectBtn.addEventListener("click", () => {
      selectedPaths.clear();
      groups.forEach((g) => {
        g.items.slice(1).forEach((it) => selectedPaths.add(it.path));
      });
      renderGroups();
      window.MyWeb?.showToast(`已自動選取 ${selectedPaths.size} 筆重複／較低畫質檔案（保留每組最佳 1 張）`);
    });

    clearSelectBtn.addEventListener("click", () => {
      selectedPaths.clear();
      renderGroups();
    });

    deleteSelectedBtn.addEventListener("click", async () => {
      const list = Array.from(selectedPaths);
      if (list.length === 0) return;
      const ok = await window.MyWeb.modalConfirm(
        `確定要將已選取的 ${list.length} 個檔案移至垃圾桶（_Trash）嗎？`,
        { title: "批次移至垃圾桶", confirmText: "確定移動", danger: true }
      );
      if (!ok) return;

      deleteSelectedBtn.disabled = true;
      try {
        const res = await fetch("/api/dedup/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paths: list }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || "刪除失敗");
          return;
        }
        window.MyWeb?.showToast(`已將 ${data.deleted_count} 筆移至垃圾桶（釋放 ${formatSize(data.freed_bytes)}）`);
        await runScan();
      } catch {
        window.MyWeb?.showToast("批次刪除請求失敗");
      } finally {
        deleteSelectedBtn.disabled = false;
      }
    });

    scanBtn.addEventListener("click", runScan);
    loadFolders();
  });
})();
