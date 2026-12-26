/* =========================================================
   本地相簿互動邏輯 (photo album.js)
   三層瀏覽：媒體資料夾 → 帳號資料夾 → 媒體網格（分批渲染＋縮圖快取＋輕量影片預覽）
   ========================================================= */

(function () {
  const PAGE_SIZE = 48;

  document.addEventListener("DOMContentLoaded", () => {
    const albumDirText = document.getElementById("albumDirText");
    const perfBadge = document.getElementById("perfBadge");
    const albumCountBadge = document.getElementById("albumCountBadge");
    const organizeBtn = document.getElementById("organizeBtn");
    const refreshBtn = document.getElementById("refreshBtn");
    const serverWarning = document.getElementById("serverWarning");
    const pillowHint = document.getElementById("pillowHint");

    const breadcrumbBar = document.getElementById("breadcrumbBar");
    const albumToolbar = document.getElementById("albumToolbar");
    const searchInput = document.getElementById("searchInput");
    const sortSelect = document.getElementById("sortSelect");
    const typePills = Array.from(document.querySelectorAll("#typePills .pill"));
    const tagStatusPills = Array.from(document.querySelectorAll("#tagStatusPills .pill"));
    const tagFilterBar = document.getElementById("tagFilterBar");
    const albumGrid = document.getElementById("albumGrid");
    const loadMoreWrap = document.getElementById("loadMoreWrap");
    const loadMoreBtn = document.getElementById("loadMoreBtn");
    const loadMoreInfo = document.getElementById("loadMoreInfo");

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
    const lbTagSuggestions = document.getElementById("lbTagSuggestions");
    const lbDownload = document.getElementById("lbDownload");
    const lbDelete = document.getElementById("lbDelete");

    let allItems = [];
    let mediaFolders = [];
    let accountFolders = [];
    let allTags = [];
    let tagMeta = {};
    let parentTags = [];
    let deleteArmed = false;
    let deleteArmTimer = null;

    // 導覽狀態：null 代表最上層「全部媒體」
    let selectedMedia = null;
    let selectedAccount = null;

    let filteredItems = [];
    let renderedCount = 0;
    let activeType = "all";
    let activeTagStatus = "all";
    let activeTag = "";
    let activeIndex = -1;

    function mediaUrl(relPath) {
      return `/api/album/media?path=${encodeURIComponent(relPath)}`;
    }

    function thumbUrl(relPath) {
      return `/api/album/thumb?path=${encodeURIComponent(relPath)}`;
    }

    function formatSize(bytes) {
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }

    function formatDate(ts) {
      return new Date(ts * 1000).toLocaleString("zh-TW", { hour12: false });
    }

    function mediaIcon(name) {
      const n = (name || "").toLowerCase();
      if (n.includes("twitter") || n === "x") return "𝕏";
      if (n.includes("ig") || n.includes("insta")) return "📷";
      if (n.includes("douyin") || n.includes("抖音")) return "🎵";
      return "📁";
    }

    function renderBreadcrumbs() {
      breadcrumbBar.innerHTML = "";

      const addCrumb = (label, isLast, onClick) => {
        if (isLast) {
          const span = document.createElement("span");
          span.className = "crumb-current";
          span.textContent = label;
          breadcrumbBar.appendChild(span);
        } else {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "crumb-btn";
          btn.textContent = label;
          btn.addEventListener("click", onClick);
          breadcrumbBar.appendChild(btn);

          const sep = document.createElement("span");
          sep.className = "crumb-sep";
          sep.textContent = "›";
          breadcrumbBar.appendChild(sep);
        }
      };

      const atRoot = !selectedMedia;
      addCrumb("全部媒體", atRoot, () => {
        selectedMedia = null;
        selectedAccount = null;
        activeTag = "";
        renderView();
      });

      if (selectedMedia) {
        const atMedia = !selectedAccount;
        addCrumb(selectedMedia, atMedia, () => {
          selectedAccount = null;
          activeTag = "";
          renderView();
        });
      }

      if (selectedAccount) {
        const label = selectedMedia && selectedMedia.toLowerCase() === "twitter"
          ? `@${selectedAccount}`
          : selectedAccount;
        addCrumb(label, true, null);
      }
    }


    const tagHoverPreview = document.createElement("div");
    tagHoverPreview.className = "tag-hover-preview hidden";
    const tagHoverImg = document.createElement("img");
    const tagHoverLabel = document.createElement("div");
    tagHoverLabel.className = "tag-hover-preview-label";
    tagHoverPreview.appendChild(tagHoverImg);
    tagHoverPreview.appendChild(tagHoverLabel);
    document.body.appendChild(tagHoverPreview);

    function positionTagHoverPreview(ev) {
      const pad = 14;
      const w = 200;
      const h = 156;
      let left = ev.clientX + pad;
      let top = ev.clientY - h - 10;
      if (left + w > window.innerWidth - 10) left = ev.clientX - w - pad;
      if (top < 10) top = ev.clientY + 18;
      tagHoverPreview.style.left = `${Math.max(8, left)}px`;
      tagHoverPreview.style.top = `${Math.max(8, top)}px`;
    }

    function attachTagHoverPreview(el, tagKey) {
      el.addEventListener("mouseenter", (ev) => {
        const entry = getTagEntry(tagKey);
        if (!entry.image) return;
        tagHoverImg.src = `/api/tags/image?name=${encodeURIComponent(entry.image)}`;
        tagHoverLabel.textContent = formatTagLabel(tagKey, true);
        positionTagHoverPreview(ev);
        tagHoverPreview.classList.remove("hidden");
      });
      el.addEventListener("mousemove", (ev) => {
        if (!tagHoverPreview.classList.contains("hidden")) {
          positionTagHoverPreview(ev);
        }
      });
      el.addEventListener("mouseleave", () => {
        tagHoverPreview.classList.add("hidden");
      });
    }

    function getTagEntry(tagKey) {
      const m = tagMeta[tagKey];
      if (m && typeof m === "object") {
        const name = m.name || (tagKey.includes("/") ? tagKey.split("/").slice(1).join("/") : tagKey);
        const parent = m.parent || (tagKey.includes("/") ? tagKey.split("/")[0] : "");
        return { key: tagKey, name, parent, type: m.type || (parent ? "child" : "parent"), image: m.image || "", aliases: Array.isArray(m.aliases) ? m.aliases : [] };
      }
      const hasSlash = tagKey.includes("/");
      return {
        key: tagKey,
        name: hasSlash ? tagKey.split("/").slice(1).join("/") : tagKey,
        parent: hasSlash ? tagKey.split("/")[0] : "",
        type: hasSlash ? "child" : "parent",
        image: "",
      };
    }

    function getDuplicateNameSet() {
      const counts = new Map();
      allTags.forEach((tk) => {
        const n = getTagEntry(tk).name.toLowerCase();
        counts.set(n, (counts.get(n) || 0) + 1);
      });
      const dup = new Set();
      counts.forEach((c, n) => {
        if (c > 1) dup.add(n);
      });
      return dup;
    }

    function formatTagLabel(tagKey, forceParent = false) {
      const e = getTagEntry(tagKey);
      if (forceParent && e.parent) return `${e.parent} / ${e.name}`;
      const dup = getDuplicateNameSet();
      if (e.parent && dup.has(e.name.toLowerCase())) return `${e.parent} / ${e.name}`;
      return e.name;
    }

    function tagMatchesSearch(tagKey, q) {
      if (!q) return true;
      const e = getTagEntry(tagKey);
      const aliasHit = Array.isArray(e.aliases) && e.aliases.some((a) => String(a).toLowerCase().includes(q));
      return (
        tagKey.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        (e.parent || "").toLowerCase().includes(q) ||
        aliasHit
      );
    }

    function renderTagFilterBar() {
      if (!selectedAccount) {
        tagFilterBar.classList.add("hidden");
        tagFilterBar.innerHTML = "";
        return;
      }

      const scopeItems = allItems.filter(
        (item) => (!selectedMedia || item.media === selectedMedia) && (!selectedAccount || item.account === selectedAccount)
      );
      const usageCounts = new Map();
      scopeItems.forEach((item) => {
        (item.tags || []).forEach((tk) => {
          usageCounts.set(tk, (usageCounts.get(tk) || 0) + 1);
        });
      });

      const q = (searchInput.value || "").trim().toLowerCase();
      // 預設只顯示目前帳號已經使用過的標籤；有輸入搜尋字時，未使用的標籤也能被搜尋到
      const visibleTags = allTags.filter((t) => {
        const count = usageCounts.get(t) || 0;
        if (q) return tagMatchesSearch(t, q);
        return count > 0 || activeTag === t;
      });

      // 若目前完全沒有已使用標籤也沒有搜尋，隱藏標籤篩選列
      if (!q && visibleTags.length === 0) {
        tagFilterBar.classList.add("hidden");
        tagFilterBar.innerHTML = "";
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
        applyItemFilters();
      });
      tagFilterBar.appendChild(allBtn);

      visibleTags.forEach((t) => {
        const count = usageCounts.get(t) || 0;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `tag-chip${activeTag === t ? " active" : ""}${count === 0 ? " tag-chip-unused" : ""}`;
        const label = document.createElement("span");
        label.textContent = `# ${formatTagLabel(t)}`;
        const countSpan = document.createElement("span");
        countSpan.className = "tag-chip-count";
        countSpan.textContent = count > 0 ? `(${count})` : "(未使用)";
        btn.appendChild(label);
        btn.appendChild(countSpan);
        btn.title = `${formatTagLabel(t, true)} · ${count > 0 ? `已標記 ${count} 筆` : "目前帳號尚未使用"}`;
        attachTagHoverPreview(btn, t);
        btn.addEventListener("click", () => {
          activeTag = activeTag === t ? "" : t;
          renderTagFilterBar();
          applyItemFilters();
        });
        tagFilterBar.appendChild(btn);
      });

      if (q && visibleTags.length === 0) {
        const hint = document.createElement("span");
        hint.className = "tag-filter-hint";
        hint.textContent = "找不到符合搜尋的標籤";
        tagFilterBar.appendChild(hint);
      }
    }

    function renderMediaFolders() {
      albumToolbar.classList.add("hidden");
      tagFilterBar.classList.add("hidden");
      loadMoreWrap.classList.add("hidden");
      albumCountBadge.textContent = `${mediaFolders.length} 個媒體資料夾 · ${allItems.length} 筆`;

      if (mediaFolders.length === 0) {
        albumGrid.innerHTML = '<div class="album-empty">目前 Data/Picture Data/ 還沒有圖片或影片，可以先去「媒體下載」抓一些回來！</div>';
        return;
      }

      albumGrid.innerHTML = "";
      mediaFolders.forEach((mf) => {
        const card = document.createElement("div");
        card.className = "folder-card";
        card.addEventListener("click", () => {
          selectedMedia = mf.name;
          selectedAccount = null;
          renderView();
        });

        const cover = document.createElement("div");
        cover.className = "folder-cover";
        if (mf.cover) {
          const img = document.createElement("img");
          img.src = thumbUrl(mf.cover);
          img.alt = mf.name;
          img.loading = "lazy";
          cover.appendChild(img);
        } else {
          cover.textContent = mediaIcon(mf.name);
        }

        const body = document.createElement("div");
        body.className = "folder-body";
        body.innerHTML = `
          <div class="folder-meta">
            <span class="folder-name">${mediaIcon(mf.name)} ${mf.name}</span>
            <span class="folder-sub">${mf.account_count} 個帳號 · ${mf.count} 筆媒體</span>
          </div>
        `;

        card.appendChild(cover);
        card.appendChild(body);
        albumGrid.appendChild(card);
      });
    }

    function renderAccountFolders() {
      albumToolbar.classList.add("hidden");
      tagFilterBar.classList.add("hidden");
      loadMoreWrap.classList.add("hidden");

      const list = accountFolders.filter((a) => a.media === selectedMedia);
      const totalFiles = list.reduce((acc, x) => acc + x.count, 0);
      albumCountBadge.textContent = `${list.length} 個帳號 · ${totalFiles} 筆`;

      if (list.length === 0) {
        albumGrid.innerHTML = '<div class="album-empty">這個資料夾裡目前沒有媒體。</div>';
        return;
      }

      albumGrid.innerHTML = "";
      list.forEach((acc) => {
        const card = document.createElement("div");
        card.className = "folder-card";
        card.addEventListener("click", () => {
          selectedAccount = acc.account;
          activeTag = "";
          renderView();
        });

        const cover = document.createElement("div");
        cover.className = "folder-cover";
        if (acc.cover) {
          const img = document.createElement("img");
          img.src = thumbUrl(acc.cover);
          img.alt = acc.account;
          img.loading = "lazy";
          cover.appendChild(img);
        } else {
          cover.textContent = "🎬";
        }

        const body = document.createElement("div");
        body.className = "folder-body";

        if (acc.avatar) {
          const av = document.createElement("img");
          av.className = "folder-avatar";
          av.src = acc.avatar;
          av.alt = acc.account;
          av.loading = "lazy";
          av.referrerPolicy = "no-referrer";
          body.appendChild(av);
        } else {
          const av = document.createElement("div");
          av.className = "folder-avatar";
          av.textContent = (acc.account[0] || "A").toUpperCase();
          body.appendChild(av);
        }

        const meta = document.createElement("div");
        meta.className = "folder-meta";

        const title = document.createElement("span");
        title.className = "folder-name";
        title.textContent = acc.display_name || (selectedMedia.toLowerCase() === "twitter" ? `@${acc.account}` : acc.account);

        const sub = document.createElement("span");
        sub.className = "folder-sub";
        sub.textContent = `圖 ${acc.image_count} · 影 ${acc.video_count}`;

        meta.appendChild(title);
        meta.appendChild(sub);
        body.appendChild(meta);

        card.appendChild(cover);
        card.appendChild(body);
        albumGrid.appendChild(card);
      });
    }

    function applyItemFilters() {
      const q = (searchInput.value || "").trim().toLowerCase();
      const sort = sortSelect.value;

      filteredItems = allItems.filter((item) => {
        if (selectedMedia && item.media !== selectedMedia) return false;
        if (selectedAccount && item.account !== selectedAccount) return false;
        if (activeType !== "all" && item.type !== activeType) return false;
        const itemTags = item.tags || [];
        if (activeTagStatus === "tagged" && itemTags.length === 0) return false;
        if (activeTagStatus === "untagged" && itemTags.length > 0) return false;
        if (activeTag && !itemTags.includes(activeTag)) return false;
        if (q) {
          const tagTexts = itemTags.map((tk) => {
            const e = getTagEntry(tk);
            return `${tk} ${e.name} ${e.parent} ${(e.aliases || []).join(" ")}`;
          }).join(" ");
          const hay = `${item.name} ${tagTexts}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const compareTweetId = (a, b, desc) => {
        const ta = a.tweet_id ? BigInt(a.tweet_id) : null;
        const tb = b.tweet_id ? BigInt(b.tweet_id) : null;
        if (ta !== null && tb !== null) {
          if (ta !== tb) {
            return desc ? (tb > ta ? 1 : -1) : (ta > tb ? 1 : -1);
          }
          // 同篇貼文內依 _1, _2, _3 順序排列
          return (a.post_index || 0) - (b.post_index || 0);
        }
        if (ta !== null) return -1;
        if (tb !== null) return 1;
        return desc ? (b.mtime - a.mtime) : (a.mtime - b.mtime);
      };

      filteredItems.sort((a, b) => {
        if (sort === "tweet_desc") return compareTweetId(a, b, true);
        if (sort === "tweet_asc") return compareTweetId(a, b, false);
        if (sort === "oldest") return a.mtime - b.mtime;
        if (sort === "name") return a.name.localeCompare(b.name);
        if (sort === "size") return b.size - a.size;
        return b.mtime - a.mtime;
      });

      albumCountBadge.textContent = `${filteredItems.length} 筆媒體`;
      albumGrid.innerHTML = "";
      renderedCount = 0;

      if (filteredItems.length === 0) {
        loadMoreWrap.classList.add("hidden");
        albumGrid.innerHTML = '<div class="album-empty">找不到符合篩選條件的媒體。</div>';
        return;
      }

      appendNextBatch();
    }

    function appendNextBatch() {
      const slice = filteredItems.slice(renderedCount, renderedCount + PAGE_SIZE);
      const frag = document.createDocumentFragment();

      slice.forEach((item, offset) => {
        const idx = renderedCount + offset;
        const card = document.createElement("div");
        card.className = "media-card";
        card.addEventListener("click", () => openLightbox(idx));

        const wrap = document.createElement("div");
        wrap.className = "media-thumb-wrap";

        if (item.type === "video") {
          const ph = document.createElement("div");
          ph.className = "video-placeholder";
          ph.innerHTML = `<span class="video-play-circle">▶</span><span style="font-size:0.75rem;">點擊播放影片</span>`;
          wrap.appendChild(ph);

          const vb = document.createElement("span");
          vb.className = "video-badge";
          vb.textContent = item.ext.replace(".", "").toUpperCase() || "VIDEO";
          wrap.appendChild(vb);
        } else {
          const img = document.createElement("img");
          img.className = "media-thumb";
          img.src = thumbUrl(item.path);
          img.alt = item.name;
          img.loading = "lazy";
          img.decoding = "async";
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
        subEl.innerHTML = `<span>${formatSize(item.size)}</span><span>${item.type === "video" ? "影片" : "圖片"}</span>`;

        info.appendChild(nameEl);
        info.appendChild(subEl);

        if (item.tags && item.tags.length > 0) {
          const tagsEl = document.createElement("div");
          tagsEl.className = "media-tags";
          item.tags.slice(0, 3).forEach((t) => {
            const pill = document.createElement("span");
            pill.className = "mini-tag";
            pill.textContent = formatTagLabel(t);
            pill.title = formatTagLabel(t, true);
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
        frag.appendChild(card);
      });

      albumGrid.appendChild(frag);
      renderedCount += slice.length;

      if (renderedCount < filteredItems.length) {
        loadMoreWrap.classList.remove("hidden");
        loadMoreInfo.textContent = `已顯示 ${renderedCount} / ${filteredItems.length} 筆`;
      } else {
        loadMoreWrap.classList.add("hidden");
      }
    }

    function renderView() {
      renderBreadcrumbs();
      if (!selectedMedia) {
        renderMediaFolders();
      } else if (!selectedAccount) {
        renderAccountFolders();
      } else {
        albumToolbar.classList.remove("hidden");
        renderTagFilterBar();
        applyItemFilters();
      }
    }

    function preloadAdjacent(idx) {
      [-1, 1].forEach((delta) => {
        const nextIdx = (idx + delta + filteredItems.length) % filteredItems.length;
        const item = filteredItems[nextIdx];
        if (item && item.type === "image") {
          const pre = new Image();
          pre.src = mediaUrl(item.path);
        }
      });
    }

    function disarmDelete() {
      deleteArmed = false;
      if (deleteArmTimer) {
        clearTimeout(deleteArmTimer);
        deleteArmTimer = null;
      }
      if (lbDelete) {
        lbDelete.textContent = "移至垃圾桶";
      }
    }

    function armOrDeleteCurrentItem() {
      if (activeIndex < 0) return;
      if (!deleteArmed) {
        deleteArmed = true;
        if (lbDelete) lbDelete.textContent = "再按一次 Delete 確定";
        window.MyWeb?.showToast("再按一次 Delete 鍵確定刪除此照片（5 秒內有效，Esc 取消）", 4500);
        if (deleteArmTimer) clearTimeout(deleteArmTimer);
        deleteArmTimer = setTimeout(() => {
          disarmDelete();
        }, 5000);
        return;
      }
      disarmDelete();
      deleteCurrentItem(true);
    }

    function renderTagSuggestions() {
      if (!lbTagSuggestions) return;
      lbTagSuggestions.innerHTML = "";
      allTags.forEach((t) => {
        const opt = document.createElement("option");
        opt.value = t;
        const e = getTagEntry(t);
        const al = e.aliases && e.aliases.length ? ` (${e.aliases[0]})` : "";
        opt.label = (e.parent ? `${e.parent} / ${e.name}` : e.name) + al;
        lbTagSuggestions.appendChild(opt);
      });
    }

    async function setTagCoverFromPhoto(tagName, item) {
      try {
        const res = await fetch("/api/tags/set-image-from-album", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: tagName, path: item.path }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || "設定標籤封面失敗");
          return;
        }
        tagMeta[tagName] = { ...(tagMeta[tagName] || {}), image: data.image || "" };
        renderLightboxTags(item);
        window.MyWeb?.showToast(`已將這張照片設為「${formatTagLabel(tagName, true)}」的封面`);
      } catch {
        window.MyWeb?.showToast("設定標籤封面請求失敗");
      }
    }

    function renderLightboxTags(item) {
      renderTagSuggestions();
      lbTagsList.innerHTML = "";
      const tags = item.tags || [];
      if (tags.length === 0) {
        const empty = document.createElement("span");
        empty.style.fontSize = "0.78rem";
        empty.style.color = "var(--text-dim)";
        empty.textContent = "輸入名稱即可直接建立並加入標籤";
        lbTagsList.appendChild(empty);
        return;
      }

      tags.forEach((tag) => {
        const chip = document.createElement("span");
        chip.className = "lb-tag-item";
        const tEntry = getTagEntry(tag);
        chip.textContent = formatTagLabel(tag);
        chip.title = formatTagLabel(tag, true);
        attachTagHoverPreview(chip, tag);

        if (item.type === "image") {
          const coverBtn = document.createElement("button");
          coverBtn.type = "button";
          coverBtn.className = "lb-tag-cover-btn";
          coverBtn.textContent = (tagMeta[tag] && tagMeta[tag].image) ? "🖼" : "＋圖";
          coverBtn.title = (tagMeta[tag] && tagMeta[tag].image)
            ? "以此照片覆蓋「" + tag + "」的封面"
            : "將此照片設為「" + tag + "」的封面（存至 Data/Tags/tag imgs/）";
          coverBtn.addEventListener("click", () => setTagCoverFromPhoto(tag, item));
          coverBtn.addEventListener("contextmenu", async (e) => {
            e.preventDefault();
            const picked = await window.MyWeb.modalUploadImage(formatTagLabel(tag, true));
            if (!picked || !picked.dataUrl) return;
            try {
              const res = await fetch("/api/tags/upload-image", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ key: tag, filename: picked.filename, data_url: picked.dataUrl }),
              });
              const data = await res.json();
              if (!res.ok || !data.ok) {
                await window.MyWeb.modalAlert(data.error || "上傳封面失敗", "錯誤");
                return;
              }
              tagMeta[tag] = { ...(tagMeta[tag] || {}), image: data.image || "" };
              renderLightboxTags(item);
              window.MyWeb?.showToast(`已透過剪貼簿/檔案更新「${formatTagLabel(tag, true)}」封面`);
            } catch {
              await window.MyWeb.modalAlert("上傳封面請求失敗。", "連線錯誤");
            }
          });
          chip.appendChild(coverBtn);
        }

        const pasteCoverBtn = document.createElement("button");
        pasteCoverBtn.type = "button";
        pasteCoverBtn.className = "lb-tag-cover-btn";
        pasteCoverBtn.textContent = "📋";
        pasteCoverBtn.title = "從剪貼簿貼上或上傳「" + tag + "」的封面圖片";
        pasteCoverBtn.addEventListener("click", async () => {
          const picked = await window.MyWeb.modalUploadImage(formatTagLabel(tag, true));
          if (!picked || !picked.dataUrl) return;
          try {
            const res = await fetch("/api/tags/upload-image", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ key: tag, filename: picked.filename, data_url: picked.dataUrl }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) {
              await window.MyWeb.modalAlert(data.error || "上傳封面失敗", "錯誤");
              return;
            }
            tagMeta[tag] = { ...(tagMeta[tag] || {}), image: data.image || "" };
            renderLightboxTags(item);
            window.MyWeb?.showToast(`已更新「${formatTagLabel(tag, true)}」的封面圖片`);
          } catch {
            await window.MyWeb.modalAlert("上傳封面請求失敗。", "連線錯誤");
          }
        });
        chip.appendChild(pasteCoverBtn);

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
      disarmDelete();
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
        <div>媒體：${item.media}</div>
        <div>帳號：${item.account}</div>
        <div>大小：${formatSize(item.size)}</div>
        <div>修改時間：${formatDate(item.mtime)}</div>
      `;
      lbDownload.href = mediaUrl(item.path);
      lbDownload.download = item.name;
      renderLightboxTags(item);

      lightbox.classList.remove("hidden");
      document.body.style.overflow = "hidden";
      preloadAdjacent(idx);
    }

    function closeLightbox() {
      tagHoverPreview.classList.add("hidden");
      disarmDelete();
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

    async function saveItemTags(item, nextTags, newTagMeta = {}) {
      try {
        const res = await fetch("/api/album/tags", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: item.path, tags: nextTags, new_tag_meta: newTagMeta }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || "儲存標籤失敗");
          return;
        }
        item.tags = data.tags || [];
        allTags = data.all_tags || [];
        if (data.tag_meta && typeof data.tag_meta === "object") {
          tagMeta = data.tag_meta;
        }
        if (Array.isArray(data.parent_tags)) {
          parentTags = data.parent_tags;
        }
        renderLightboxTags(item);
        renderTagFilterBar();
        applyItemFilters();
        if (Array.isArray(data.created_tags) && data.created_tags.length > 0) {
          window.MyWeb?.showToast(`已建立新標籤「${data.created_tags.map((x) => (typeof x === "string" ? x : (x.parent ? x.parent + " / " + x.name : x.name))).join("、")}」並加入這張照片`);
        } else {
          window.MyWeb?.showToast("已更新標籤");
        }
      } catch {
        window.MyWeb?.showToast("儲存標籤失敗");
      }
    }

    async function deleteCurrentItem(skipConfirm = false) {
      if (activeIndex < 0) return;
      const item = filteredItems[activeIndex];
      if (!skipConfirm) {
        const ok = await window.MyWeb.modalConfirm(
          `確定要將「${item.name}」移至垃圾桶嗎？（保留於 Data/Picture Data/_Trash/）`,
          { title: "移至垃圾桶", confirmText: "確定刪除", danger: true }
        );
        if (!ok) return;
      }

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
        closeLightbox();
        await loadAlbum();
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
        mediaFolders = Array.isArray(data.media_folders) ? data.media_folders : [];
        accountFolders = Array.isArray(data.account_folders) ? data.account_folders : [];
        allTags = Array.isArray(data.all_tags) ? data.all_tags : [];
        tagMeta = (data.tag_meta && typeof data.tag_meta === "object") ? data.tag_meta : {};
        parentTags = Array.isArray(data.parent_tags) ? data.parent_tags : Object.keys(tagMeta).filter((k) => (tagMeta[k]?.type || "parent") === "parent");
        renderTagSuggestions();

        if (data.picture_dir) albumDirText.textContent = data.picture_dir;

        if (data.has_pillow) {
          perfBadge.className = "badge badge-green";
          perfBadge.textContent = "縮圖快取已啟用";
          pillowHint.classList.add("hidden");
        } else {
          perfBadge.className = "badge badge-warn";
          perfBadge.textContent = "未啟用縮圖快取";
          pillowHint.classList.remove("hidden");
        }

        const flatCount = Number(data.flat_twitter_count || 0);
        if (flatCount > 0) {
          organizeBtn.classList.remove("hidden");
          organizeBtn.textContent = `整理舊檔進帳號資料夾 (${flatCount})`;
        } else {
          organizeBtn.classList.add("hidden");
        }

        renderView();
      } catch {
        serverWarning.classList.remove("hidden");
        albumGrid.innerHTML = '<div class="album-empty">無法連線至本機後端。</div>';
      }
    }

    organizeBtn.addEventListener("click", async () => {
      organizeBtn.disabled = true;
      try {
        const res = await fetch("/api/album/organize", { method: "POST" });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || "整理失敗");
          return;
        }
        window.MyWeb?.showToast(`已整理 ${data.moved} 個檔案進帳號資料夾`);
        await loadAlbum();
      } catch {
        window.MyWeb?.showToast("整理請求失敗");
      } finally {
        organizeBtn.disabled = false;
      }
    });

    loadMoreBtn.addEventListener("click", appendNextBatch);

    // 捲動接近底部自動載入下一批
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting) && !loadMoreWrap.classList.contains("hidden")) {
          appendNextBatch();
        }
      }, { rootMargin: "200px" });
      io.observe(loadMoreWrap);
    }

    refreshBtn.addEventListener("click", () => {
      loadAlbum();
      window.MyWeb?.showToast("已重新掃描相簿");
    });

    searchInput.addEventListener("input", () => {
      renderTagFilterBar();
      applyItemFilters();
    });
    sortSelect.addEventListener("change", applyItemFilters);

    typePills.forEach((pill) => {
      pill.addEventListener("click", () => {
        typePills.forEach((p) => p.classList.toggle("active", p === pill));
        activeType = pill.dataset.type || "all";
        applyItemFilters();
      });
    });

    tagStatusPills.forEach((pill) => {
      pill.addEventListener("click", () => {
        tagStatusPills.forEach((p) => p.classList.toggle("active", p === pill));
        activeTagStatus = pill.dataset.status || "all";
        applyItemFilters();
      });
    });

    lbClose.addEventListener("click", closeLightbox);
    lightboxBackdrop.addEventListener("click", closeLightbox);
    lbPrev.addEventListener("click", () => stepLightbox(-1));
    lbNext.addEventListener("click", () => stepLightbox(1));
    lbDelete.addEventListener("click", () => deleteCurrentItem(false));

    lbTagForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (activeIndex < 0) return;
      const val = lbTagInput.value.trim();
      if (!val) return;
      const item = filteredItems[activeIndex];

      // 1. 直接符合完整鍵值（例如 "遊戲A/小黑" 或唯一父標籤）
      const exactKey = allTags.find((t) => t.toLowerCase() === val.toLowerCase());
      if (exactKey) {
        const next = Array.from(new Set([...(item.tags || []), exactKey]));
        lbTagInput.value = "";
        saveItemTags(item, next);
        return;
      }

      // 2. 依顯示名稱比對（可能有多個不同父標籤底下的同名角色）
      const nameMatches = allTags
        .map((tk) => getTagEntry(tk))
        .filter((e) => e.name.toLowerCase() === val.toLowerCase());

      if (nameMatches.length > 0) {
        const choice = await window.MyWeb.modalChooseTag(val, nameMatches);
        if (!choice) return;
        if (choice.action === "use") {
          const next = Array.from(new Set([...(item.tags || []), choice.key]));
          lbTagInput.value = "";
          saveItemTags(item, next);
          return;
        }
        // choice.action === "create" -> 往下建立另一個同名標籤
      }

      // 3. 建立新標籤（可選父標籤或子標籤，允許不同父標籤下同名）
      const spec = await window.MyWeb.modalCreateTag({
        name: val,
        parentTags,
        title: nameMatches.length > 0 ? `建立另一個同名標籤「${val}」` : `首次建立標籤「${val}」`,
        confirmText: "建立並加入照片",
      });
      if (!spec) return;
      const newKey = spec.type === "child" && spec.parent ? `${spec.parent}/${spec.name}` : spec.name;
      const next = Array.from(new Set([...(item.tags || []), newKey]));
      lbTagInput.value = "";
      const newTagMeta = {
        [newKey]: { type: spec.type, name: spec.name, parent: spec.parent || "", image: "" },
      };
      saveItemTags(item, next, newTagMeta);
    });

    document.addEventListener("keydown", (e) => {
      if (lightbox.classList.contains("hidden")) return;
      if (document.querySelector(".mw-modal-overlay")) return;
      if (document.activeElement === lbTagInput) {
        if (e.key === "Escape") closeLightbox();
        return;
      }
      if (e.key === "Escape") {
        if (deleteArmed) {
          disarmDelete();
          window.MyWeb?.showToast("已取消刪除");
          return;
        }
        closeLightbox();
      }
      if (e.key === "ArrowLeft") stepLightbox(-1);
      if (e.key === "ArrowRight") stepLightbox(1);
      if (e.key === "Delete") {
        e.preventDefault();
        armOrDeleteCurrentItem();
      }
    });

    loadAlbum();
  });
})();
