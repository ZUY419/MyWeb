(function () {
  document.addEventListener("DOMContentLoaded", () => {
    const minReqText = document.getElementById("minReqText");
    const readyBadge = document.getElementById("readyBadge");
    const totalCharBadge = document.getElementById("totalCharBadge");
    const totalImgBadge = document.getElementById("totalImgBadge");
    const refreshBtn = document.getElementById("refreshBtn");
    const aiSearch = document.getElementById("aiSearch");
    const filterPills = Array.from(document.querySelectorAll("#aiFilterPills .pill"));
    const aiCharGrid = document.getElementById("aiCharGrid");

    const charModal = document.getElementById("charModal");
    const charModalTitle = document.getElementById("charModalTitle");
    const charModalSub = document.getElementById("charModalSub");
    const charModalClose = document.getElementById("charModalClose");
    const charPhotosGrid = document.getElementById("charPhotosGrid");

    let summary = { min_required: 50, characters: [] };
    let activeFilter = "all";
    let openCharKey = "";

    function thumbUrl(relPath) {
      return `/api/album/thumb?path=${encodeURIComponent(relPath)}`;
    }

    function tagImageUrl(filename) {
      return `/api/tags/image?name=${encodeURIComponent(filename)}`;
    }

    function renderGrid() {
      const minReq = Number(summary.min_required || 50);
      const q = (aiSearch.value || "").trim().toLowerCase();
      const chars = Array.isArray(summary.characters) ? summary.characters : [];

      const list = chars.filter((c) => {
        if (activeFilter === "ready" && !c.eligible) return false;
        if (activeFilter === "not-ready" && c.eligible) return false;
        if (q) {
          const hay = `${c.key} ${c.name} ${c.parent}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (list.length === 0) {
        aiCharGrid.innerHTML = `<div class="ai-empty">${
          chars.length === 0
            ? "目前沒有符合條件的角色標籤單一照片。請先在相簿幫角色圖上單一標籤！"
            : "找不到符合篩選條件的角色。"
        }</div>`;
        return;
      }

      aiCharGrid.innerHTML = "";
      list.forEach((c) => {
        const card = document.createElement("div");
        card.className = `ai-char-card${c.eligible ? " ready" : ""}`;
        card.addEventListener("click", () => openCharModal(c));

        const top = document.createElement("div");
        top.className = "ai-char-top";
        if (c.image) {
          const img = document.createElement("img");
          img.className = "ai-char-cover";
          img.src = tagImageUrl(c.image);
          img.alt = c.name;
          img.loading = "lazy";
          top.appendChild(img);
        } else {
          const ph = document.createElement("div");
          ph.className = "ai-char-cover";
          ph.textContent = "🎭";
          top.appendChild(ph);
        }

        const meta = document.createElement("div");
        meta.className = "ai-char-meta";
        const name = document.createElement("div");
        name.className = "ai-char-name";
        name.textContent = c.name;
        const parent = document.createElement("div");
        parent.className = "ai-char-parent";
        parent.textContent = c.parent || "角色標籤";
        meta.appendChild(name);
        meta.appendChild(parent);
        top.appendChild(meta);

        const badge = document.createElement("span");
        badge.className = `badge ${c.eligible ? "badge-green" : "badge-muted"}`;
        badge.textContent = c.eligible ? "可訓練" : "未達標";
        top.appendChild(badge);

        const pct = Math.min(100, Math.round((c.included_count / Math.max(1, minReq)) * 100));
        const track = document.createElement("div");
        track.className = "ai-progress-track";
        const fill = document.createElement("div");
        fill.className = "ai-progress-fill";
        fill.style.width = `${pct}%`;
        track.appendChild(fill);

        const stats = document.createElement("div");
        stats.className = "ai-char-stats";
        stats.innerHTML = `<span>納入訓練：<strong>${c.included_count}</strong> / ${minReq} 張</span><span>已排除 ${c.excluded_count}</span>`;

        card.appendChild(top);
        card.appendChild(track);
        card.appendChild(stats);
        aiCharGrid.appendChild(card);
      });
    }

    function openCharModal(c) {
      openCharKey = c.key;
      const minReq = Number(summary.min_required || 50);
      charModalTitle.textContent = c.parent ? `${c.parent} / ${c.name}` : c.name;
      charModalSub.textContent = `納入訓練 ${c.included_count} / ${minReq} 張 · 已排除 ${c.excluded_count} 張（點擊圖片切換「納入 / 排除」）`;
      charPhotosGrid.innerHTML = "";

      if (!c.photos || c.photos.length === 0) {
        charPhotosGrid.innerHTML = '<div class="ai-empty" style="padding:24px;">目前沒有此角色的單一標籤圖片</div>';
      } else {
        c.photos.forEach((p) => {
          const tile = document.createElement("div");
          tile.className = `ai-photo-tile${p.excluded ? " excluded" : ""}`;
          tile.title = p.name;

          const img = document.createElement("img");
          img.src = thumbUrl(p.path);
          img.alt = p.name;
          img.loading = "lazy";

          const label = document.createElement("div");
          label.className = "ai-photo-badge";
          label.textContent = p.excluded ? "已排除" : "納入訓練";

          tile.appendChild(img);
          tile.appendChild(label);
          tile.addEventListener("click", async () => {
            const wantExcluded = !p.excluded;
            try {
              const res = await fetch("/api/ai/toggle-exclude", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ path: p.path, excluded: wantExcluded }),
              });
              const data = await res.json();
              if (!res.ok || !data.ok) return;
              p.excluded = Boolean(data.excluded);
              c.included_count = c.photos.filter((x) => !x.excluded).length;
              c.excluded_count = c.photos.length - c.included_count;
              c.eligible = c.included_count >= minReq;
              tile.classList.toggle("excluded", p.excluded);
              label.textContent = p.excluded ? "已排除" : "納入訓練";
              charModalSub.textContent = `納入訓練 ${c.included_count} / ${minReq} 張 · 已排除 ${c.excluded_count} 張（點擊圖片切換「納入 / 排除」）`;
              updateTopBadges();
              renderGrid();
            } catch {
              window.MyWeb?.showToast("切換訓練狀態失敗");
            }
          });
          charPhotosGrid.appendChild(tile);
        });
      }

      charModal.classList.remove("hidden");
    }

    function closeCharModal() {
      charModal.classList.add("hidden");
      openCharKey = "";
    }

    function updateTopBadges() {
      const chars = Array.isArray(summary.characters) ? summary.characters : [];
      const minReq = Number(summary.min_required || 50);
      const ready = chars.filter((c) => c.eligible).length;
      const totalInc = chars.reduce((acc, c) => acc + Number(c.included_count || 0), 0);
      if (minReqText) minReqText.textContent = String(minReq);
      readyBadge.textContent = `${ready} 個可訓練`;
      totalCharBadge.textContent = `${chars.length} 個角色`;
      totalImgBadge.textContent = `${totalInc} 張已納入`;
    }

    async function loadSummary() {
      try {
        const res = await fetch("/api/ai/summary", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        summary = await res.json();
        updateTopBadges();
        renderGrid();
        if (openCharKey) {
          const found = (summary.characters || []).find((c) => c.key === openCharKey);
          if (found) openCharModal(found);
        }
      } catch {
        aiCharGrid.innerHTML = '<div class="ai-empty">無法連線至本機後端，請確認已執行 Code/start_myweb.bat。</div>';
      }
    }

    refreshBtn.addEventListener("click", loadSummary);
    aiSearch.addEventListener("input", renderGrid);
    filterPills.forEach((pill) => {
      pill.addEventListener("click", () => {
        filterPills.forEach((p) => p.classList.toggle("active", p === pill));
        activeFilter = pill.dataset.filter || "all";
        renderGrid();
      });
    });
    charModalClose.addEventListener("click", closeCharModal);
    charModal.addEventListener("click", (e) => {
      if (e.target === charModal) closeCharModal();
    });

    loadSummary();
  });
})();
