/* =========================================================
   本地相簿互動邏輯 (photo album.js)
   串接 Code/server.py 的 /api/album/* API
   ========================================================= */

(function () {
  document.addEventListener("DOMContentLoaded", () => {
    const albumDirText = document.getElementById("albumDirText");
    const albumCountBadge = document.getElementById("albumCountBadge");
    const refreshBtn = document.getElementById("refreshBtn");
    const serverWarning = document.getElementById("serverWarning");

    const searchInput = document.getElementById("searchInput");
    const folderSelect = document.getElementById("folderSelect");
    const sortSelect = document.getElementById("sortSelect");
    const typePills = Array.from(document.querySelectorAll("#typePills .pill"));
    const tagFilterBar = document.getElementById("tagFilterBar");
    const albumGrid = document.getElementById("albumGrid");

    const lightbox = document.getElementById("lightbox");
    const lightboxBackdrop = document.getElementById("lightboxBackdrop");
    const lbMediaWrap = document.getElementById("lbMediaWrap");
    const lbPrev = document.getElementById("lbPrev");
    const lbNext = document.getElementById("lbNext");
    const lbClose = document.getElementById("lbClose");
    const lbTitle = document.getElementById("lbTitle");
    const lbMeta = document.getElementById("lbMeta");
    const lbTagsList = document.getElementById("lbTagsList");
    const lbTagForm = document.getElementById("lbTagForm");
    const lbTagInput = document.getElementById("lbTagInput");
    const lbDownload = document.getElementById("lbDownload");
    const lbDelete = document.getElementById("lbDelete");

    let allItems = [];
    let filteredItems = [];
    let allTags = [];
    let activeType = "all";
    let activeTag = "";
    let activeIndex = -1;

    function mediaUrl(relPath) {
      return `/api/album/media?path=${encodeURIComponent(relPath)}`;
    }

    function formatSize(bytes) {
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }

    function formatDate(ts) {
      const d = new Date(ts * 1000);
      return d.toLocaleString("zh-TW", { hour12: false });
    }

    function renderFolderOptions(folders) {
      const prev = folderSelect.value;
      folderSelect.innerHTML = '<option value="all">全部資料夾</option>';
      folders.forEach((f) => {
        const opt = document.createElement("option");
        opt.value = f;
        opt.textContent = f;
        folderSelect.appendChild(opt);
      });
      if (folders.includes(prev)) {
        folderSelect.value = prev;
      }
    }

    function renderTagFilterBar() {
      if (!allTags.length) {
        tagFilterBar.classList.add("hidden");
        tagFilterBar.innerHTML = "";
        activeTag = "";
        return;
      }
      tagFilterBar.classList.remove("hidden");
      tagFilterBar.innerHTML = "";

      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.className = `tag-chip${activeTag === "" ? " active" : ""}`;
      allBtn.textContent = "全部標籤";
      allBtn.addEventListener("click", () => {
        activeTag = "";
        renderTagFilterBar();
        applyFilters();
      });
      tagFilterBar.appendChild(allBtn);

      allTags.forEach((t) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `tag-chip${activeTag === t ? " active" : ""}`;
        btn.textContent = `# ${t}`;
        btn.addEventListener("click", () => {
          activeTag = activeTag === t ? "" : t;
          renderTagFilterBar();
          applyFilters();
        });
        tagFilterBar.appendChild(btn);
      });
    }

    function applyFilters() {
      const q = (searchInput.value || "").trim().toLowerCase();
      const folder = folderSelect.value;
      const sort = sortSelect.value;

      filteredItems = allItems.filter((item) => {
        if (activeType !== "all" && item.type !== activeType) return false;
        if (folder !== "all" && item.folder !== folder) return false;
        if (activeTag && !(item.tags || []).includes(activeTag)) return false;
        if (q) {
          const hay = `${item.name} ${item.folder} ${(item.tags || []).join(" ")}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      filteredItems.sort((a, b) => {
        if (sort === "oldest") return a.mtime - b.mtime;
        if (sort === "name") return a.name.localeCompare(b.name);
        if (sort === "size") return b.size - a.size;
        return b.mtime - a.mtime;
      });

      albumCountBadge.textContent = `${filteredItems.length} / ${allItems.length} 筆媒體`;
      renderGrid();
    }

    function renderGrid() {
      if (filteredItems.length === 0) {
        albumGrid.innerHTML = `<div class="album-empty">${
          allItems.length === 0
            ? "目前 Data/Picture Data/ 還沒有圖片或影片，可以先去「媒體下載」抓一些回來！"
            : "找不到符合篩選條件的媒體。"
        }</div>`;
        return;
      }

      albumGrid.innerHTML = "";
      filteredItems.forEach((item, idx) => {
        const card = document.createElement("div");
        card.className = "media-card";
        card.addEventListener("click", () => openLightbox(idx));

        const wrap = document.createElement("div");
        wrap.className = "media-thumb-wrap";

        if (item.type === "video") {
          const v = document.createElement("video");
          v.className = "media-thumb";
          v.src = `${mediaUrl(item.path)}#t=0.1`;
          v.preload = "metadata";
          v.muted = true;
          wrap.appendChild(v);

          const vb = document.createElement("span");
          vb.className = "video-badge";
          vb.textContent = "影片";
          wrap.appendChild(vb);
        } else {
          const img = document.createElement("img");
          img.className = "media-thumb";
          img.src = mediaUrl(item.path);
          img.alt = item.name;
          img.loading = "lazy";
          wrap.appendChild(img);
        }

        const info = document.createElement("div");
        info.className = "media-info";

        const nameEl = document.createElement("div");
        nameEl.className = "media-name";
        nameEl.textContent = item.name;
        nameEl.title = item.name;

        const subEl = document.createElement("div");
        subEl.className = "media-sub";
        subEl.innerHTML = `<span>${item.folder}</span><span>${formatSize(item.size)}</span>`;

        info.appendChild(nameEl);
        info.appendChild(subEl);

        if (item.tags && item.tags.length > 0) {
          const tagsEl = document.createElement("div");
          tagsEl.className = "media-tags";
          item.tags.slice(0, 3).forEach((t) => {
            const pill = document.createElement("span");
            pill.className = "mini-tag";
            pill.textContent = t;
            tagsEl.appendChild(pill);
          });
          if (item.tags.length > 3) {
            const more = document.createElement("span");
            more.className = "mini-tag";
            more.textContent = `+${item.tags.length - 3}`;
            tagsEl.appendChild(more);
          }
          info.appendChild(tagsEl);
        }

        card.appendChild(wrap);
        card.appendChild(info);
        albumGrid.appendChild(card);
      });
    }

    function renderLightboxTags(item) {
      lbTagsList.innerHTML = "";
      const tags = item.tags || [];
      if (tags.length === 0) {
        const empty = document.createElement("span");
        empty.style.fontSize = "0.78rem";
        empty.style.color = "var(--text-dim)";
        empty.textContent = "尚未新增標籤";
        lbTagsList.appendChild(empty);
        return;
      }

      tags.forEach((tag) => {
        const chip = document.createElement("span");
        chip.className = "lb-tag-item";
        chip.textContent = tag;

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.textContent = "×";
        delBtn.title = "移除標籤";
        delBtn.addEventListener("click", () => {
          const next = (item.tags || []).filter((t) => t !== tag);
          saveItemTags(item, next);
        });
        chip.appendChild(delBtn);
        lbTagsList.appendChild(chip);
      });
    }

    function openLightbox(idx) {
      if (idx < 0 || idx >= filteredItems.length) return;
      activeIndex = idx;
      const item = filteredItems[idx];

      lbMediaWrap.innerHTML = "";
      if (item.type === "video") {
        const v = document.createElement("video");
        v.src = mediaUrl(item.path);
        v.controls = true;
        v.autoplay = true;
        lbMediaWrap.appendChild(v);
      } else {
        const img = document.createElement("img");
        img.src = mediaUrl(item.path);
        img.alt = item.name;
        lbMediaWrap.appendChild(img);
      }

      lbTitle.textContent = item.name;
      lbMeta.innerHTML = `
        <div>資料夾：${item.folder}</div>
        <div>大小：${formatSize(item.size)}</div>
        <div>修改時間：${formatDate(item.mtime)}</div>
      `;
      lbDownload.href = mediaUrl(item.path);
      lbDownload.download = item.name;
      renderLightboxTags(item);

      lightbox.classList.remove("hidden");
      document.body.style.overflow = "hidden";
    }

    function closeLightbox() {
      lightbox.classList.add("hidden");
      lbMediaWrap.innerHTML = "";
      document.body.style.overflow = "";
      activeIndex = -1;
    }

    function stepLightbox(delta) {
      if (activeIndex < 0 || filteredItems.length === 0) return;
      const next = (activeIndex + delta + filteredItems.length) % filteredItems.length;
      openLightbox(next);
    }

    async function saveItemTags(item, nextTags) {
      try {
        const res = await fetch("/api/album/tags", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: item.path, tags: nextTags }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || "儲存標籤失敗");
          return;
        }
        item.tags = data.tags || [];
        allTags = data.all_tags || [];
        renderLightboxTags(item);
        renderTagFilterBar();
        applyFilters();
        window.MyWeb?.showToast("已更新標籤");
      } catch {
        window.MyWeb?.showToast("儲存標籤失敗");
      }
    }

    async function deleteCurrentItem() {
      if (activeIndex < 0) return;
      const item = filteredItems[activeIndex];
      if (!confirm(`確定要將「${item.name}」移至垃圾桶嗎？（不會永久刪除，會保留於 Data/Picture Data/_Trash/）`)) return;

      try {
        const res = await fetch("/api/album/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: item.path }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || "刪除失敗");
          return;
        }
        allItems = allItems.filter((x) => x.path !== item.path);
        closeLightbox();
        applyFilters();
        window.MyWeb?.showToast("已移至垃圾桶");
      } catch {
        window.MyWeb?.showToast("刪除請求失敗");
      }
    }

    async function loadAlbum() {
      try {
        const res = await fetch("/api/album/list", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        serverWarning.classList.add("hidden");

        allItems = Array.isArray(data.items) ? data.items : [];
        allTags = Array.isArray(data.all_tags) ? data.all_tags : [];
        if (data.picture_dir) {
          albumDirText.textContent = data.picture_dir;
        }
        renderFolderOptions(Array.isArray(data.folders) ? data.folders : []);
        renderTagFilterBar();
        applyFilters();
      } catch {
        serverWarning.classList.remove("hidden");
        albumGrid.innerHTML = '<div class="album-empty">無法連線至本機後端。</div>';
      }
    }

    refreshBtn.addEventListener("click", () => {
      loadAlbum();
      window.MyWeb?.showToast("已重新掃描相簿");
    });

    searchInput.addEventListener("input", applyFilters);
    folderSelect.addEventListener("change", applyFilters);
    sortSelect.addEventListener("change", applyFilters);

    typePills.forEach((pill) => {
      pill.addEventListener("click", () => {
        typePills.forEach((p) => p.classList.toggle("active", p === pill));
        activeType = pill.dataset.type || "all";
        applyFilters();
      });
    });

    lbClose.addEventListener("click", closeLightbox);
    lightboxBackdrop.addEventListener("click", closeLightbox);
    lbPrev.addEventListener("click", () => stepLightbox(-1));
    lbNext.addEventListener("click", () => stepLightbox(1));
    lbDelete.addEventListener("click", deleteCurrentItem);

    lbTagForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (activeIndex < 0) return;
      const val = lbTagInput.value.trim();
      if (!val) return;
      const item = filteredItems[activeIndex];
      const next = Array.from(new Set([...(item.tags || []), val]));
      lbTagInput.value = "";
      saveItemTags(item, next);
    });

    document.addEventListener("keydown", (e) => {
      if (lightbox.classList.contains("hidden")) return;
      if (document.activeElement === lbTagInput) {
        if (e.key === "Escape") closeLightbox();
        return;
      }
      if (e.key === "Escape") closeLightbox();
      if (e.key === "ArrowLeft") stepLightbox(-1);
      if (e.key === "ArrowRight") stepLightbox(1);
    });

    loadAlbum();
  });
})();
