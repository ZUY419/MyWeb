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
    const lbTagDropdown = document.getElementById("lbTagDropdown");
    const lbDownload = document.getElementById("lbDownload");
    const lbDelete = document.getElementById("lbDelete");
    const lbQuickTagsWrap = document.getElementById("lbQuickTagsWrap");
    const lbQuickTags = document.getElementById("lbQuickTags");
    const lbAiExcludeRow = document.getElementById("lbAiExcludeRow");
    const lbAiExcludeCheck = document.getElementById("lbAiExcludeCheck");
    const lbOpenTweet = document.getElementById("lbOpenTweet");

    let allItems = [];
    let mediaFolders = [];
    let accountFolders = [];
    let allTags = [];
    let tagMeta = {};
    let parentTags = [];
    let deleteArmed = false;
    let deleteArmTimer = null;

    const ALBUM_STATE_KEY = "myweb_album_state_v1";
    let albumStateRestored = false;

    function saveAlbumState() {
      try {
        const state = {
          selectedMedia,
          selectedAccount,
          activeType,
          activeTagStatus,
          activeTags: Array.from(activeTags),
          search: searchInput ? searchInput.value : "",
          sort: sortSelect ? sortSelect.value : "newest",
          openLightboxPath: (!lightbox.classList.contains("hidden") && activeItemPath) ? activeItemPath : "",
        };
        sessionStorage.setItem(ALBUM_STATE_KEY, JSON.stringify(state));
      } catch {}
    }

    function restoreAlbumStateOnce() {
      if (albumStateRestored) return "";
      albumStateRestored = true;
      try {
        const raw = sessionStorage.getItem(ALBUM_STATE_KEY);
        if (!raw) return "";
        const st = JSON.parse(raw);
        if (!st || typeof st !== "object") return "";
        const urlParams = new URLSearchParams(window.location.search);
        const urlMedia = urlParams.get("media");
        const urlAccount = urlParams.get("account");
        if (urlMedia && mediaFolders.some((m) => m.name === urlMedia)) {
          selectedMedia = urlMedia;
          if (urlAccount && accountFolders.some((a) => a.media === urlMedia && a.account === urlAccount)) {
            selectedAccount = urlAccount;
          }
        } else if (st.selectedMedia && mediaFolders.some((m) => m.name === st.selectedMedia)) {
          selectedMedia = st.selectedMedia;
          if (st.selectedAccount && accountFolders.some((a) => a.media === st.selectedMedia && a.account === st.selectedAccount)) {
            selectedAccount = st.selectedAccount;
          }
        }
        if (typeof st.activeType === "string") {
          activeType = st.activeType;
          typePills.forEach((p) => p.classList.toggle("active", (p.dataset.type || "all") === activeType));
        }
        if (typeof st.activeTagStatus === "string") {
          activeTagStatus = st.activeTagStatus;
          tagStatusPills.forEach((p) => p.classList.toggle("active", (p.dataset.status || "all") === activeTagStatus));
        }
        if (Array.isArray(st.activeTags)) {
          activeTags = new Set(st.activeTags.filter((t) => typeof t === "string" && t));
        }
        if (typeof st.search === "string" && searchInput) {
          searchInput.value = st.search;
        }
        if (typeof st.sort === "string" && sortSelect) {
          sortSelect.value = st.sort;
        }
        return typeof st.openLightboxPath === "string" ? st.openLightboxPath : "";
      } catch {
        return "";
      }
    }

    // 導覽狀態：null 代表最上層「全部媒體」
    let selectedMedia = null;
    let selectedAccount = null;

    let filteredItems = [];
    let activeItemPath = "";
    let currentItemRemovedFromFilter = false;
    let lbDropdownMatches = [];
    let lbDropdownIdx = -1;
    let renderedCount = 0;
    let activeType = "all";
    let activeTagStatus = "all";
    let activeTags = new Set();
    let aiExcludedSet = new Set();
    let activeIndex = -1;

    function mediaUrl(relPath) {
      return `/api/album/media?path=${encodeURIComponent(relPath)}`;
    }

    function thumbUrl(relPath) {
      return `/api/album/thumb?path=${encodeURIComponent(relPath)}`;
    }

    function formatSize(bytes) {
      const b = Number(bytes || 0);
      if (b < 1024) return `${b} B`;
      if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
      if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
      return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }

    function folderCoverUrl(customName, fallbackRel) {
      if (customName) return `/api/album/folder-cover?name=${encodeURIComponent(customName)}`;
      if (fallbackRel) return thumbUrl(fallbackRel);
      return "";
    }

    async function uploadFolderCover(folderKey, displayLabel) {
      const picked = await window.MyWeb.modalUploadImage(`資料夾「${displayLabel}」封面`);
      if (!picked || !picked.dataUrl) return;
      const cropped = await window.MyWeb.modalCropImage({
        imgSrc: picked.dataUrl,
        label: displayLabel,
        filenameHint: picked.filename || "cover.png",
        aspectRatio: 16 / 10,
        ratioLabel: "16:10",
      });
      if (!cropped || !cropped.dataUrl) return;
      try {
        const res = await fetch("/api/album/folder-cover/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: folderKey, filename: cropped.filename, data_url: cropped.dataUrl }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          await window.MyWeb.modalAlert(data.error || "上傳封面失敗", "錯誤");
          return;
        }
        window.MyWeb?.showToast(`已更新「${displayLabel}」資料夾封面`);
        await loadAlbum();
      } catch {
        await window.MyWeb.modalAlert("上傳封面請求失敗。", "連線錯誤");
      }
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
        activeTags.clear();
        renderView();
      });

      if (selectedMedia) {
        const atMedia = !selectedAccount;
        addCrumb(selectedMedia, atMedia, () => {
          selectedAccount = null;
          activeTags.clear();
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

    function getScopeUsageCounts() {
      const scopeItems = allItems.filter(
        (item) => (!selectedMedia || item.media === selectedMedia) && (!selectedAccount || item.account === selectedAccount)
      );
      const usageCounts = new Map();
      const parentCounts = new Map();
      scopeItems.forEach((item) => {
        const tags = item.tags || [];
        const touchedParents = new Set();
        tags.forEach((tk) => {
          usageCounts.set(tk, (usageCounts.get(tk) || 0) + 1);
          const entry = getTagEntry(tk);
          if (entry.type === "parent") {
            touchedParents.add(entry.key);
          } else if (entry.parent) {
            touchedParents.add(entry.parent);
          }
        });
        touchedParents.forEach((pk) => {
          parentCounts.set(pk, (parentCounts.get(pk) || 0) + 1);
        });
      });
      return { usageCounts, parentCounts };
    }

    function renderTagFilterBar() {
      if (!selectedAccount) {
        tagFilterBar.classList.add("hidden");
        tagFilterBar.innerHTML = "";
        return;
      }

      const { usageCounts, parentCounts } = getScopeUsageCounts();
      const q = (searchInput.value || "").trim().toLowerCase();

      const getDisplayCount = (tk) => {
        const entry = getTagEntry(tk);
        if (entry.type === "parent") return parentCounts.get(tk) || usageCounts.get(tk) || 0;
        return usageCounts.get(tk) || 0;
      };

      const visibleTags = allTags.filter((t) => {
        const count = getDisplayCount(t);
        if (q) return tagMatchesSearch(t, q);
        return count > 0 || activeTags.has(t);
      });

      // 父標籤排前面，其餘依筆數降序
      visibleTags.sort((a, b) => {
        const ea = getTagEntry(a);
        const eb = getTagEntry(b);
        const pa = ea.type === "parent" ? 1 : 0;
        const pb = eb.type === "parent" ? 1 : 0;
        if (pa !== pb) return pb - pa;
        const dc = getDisplayCount(b) - getDisplayCount(a);
        if (dc !== 0) return dc;
        return a.localeCompare(b);
      });

      if (!q && visibleTags.length === 0) {
        tagFilterBar.classList.add("hidden");
        tagFilterBar.innerHTML = "";
        return;
      }

      tagFilterBar.classList.remove("hidden");
      tagFilterBar.innerHTML = "";

      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.className = `tag-chip${activeTags.size === 0 ? " active" : ""}`;
      allBtn.textContent = activeTags.size > 0 ? `全部標籤（清除 ${activeTags.size}）` : "全部標籤";
      allBtn.addEventListener("click", () => {
        activeTags.clear();
        renderTagFilterBar();
        applyItemFilters();
      });
      tagFilterBar.appendChild(allBtn);

      visibleTags.forEach((t) => {
        const entry = getTagEntry(t);
        const isParent = entry.type === "parent";
        const count = getDisplayCount(t);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `tag-chip${activeTags.has(t) ? " active" : ""}${isParent ? " tag-chip-parent" : ""}${count === 0 ? " tag-chip-unused" : ""}`;
        const label = document.createElement("span");
        label.textContent = isParent ? `📁 ${entry.name}` : `# ${formatTagLabel(t)}`;
        const countSpan = document.createElement("span");
        countSpan.className = "tag-chip-count";
        countSpan.textContent = count > 0 ? `(${count})` : "(未使用)";
        btn.appendChild(label);
        btn.appendChild(countSpan);
        btn.title = `${formatTagLabel(t, true)} · ${count > 0 ? `已標記 ${count} 筆` : "目前帳號尚未使用"}${isParent ? "（含底下子標籤）" : ""}`;
        attachTagHoverPreview(btn, t);
        btn.addEventListener("click", () => {
          if (activeTags.has(t)) activeTags.delete(t);
          else activeTags.add(t);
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
      const totalSize = allItems.reduce((acc, x) => acc + Number(x.size || 0), 0);
      albumCountBadge.textContent = `${mediaFolders.length} 個媒體資料夾 · ${allItems.length} 筆 · ${formatSize(totalSize)}`;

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
          pushAlbumHistory();
        });

        const cover = document.createElement("div");
        cover.className = "folder-cover";
        const cUrl = folderCoverUrl(mf.custom_cover, mf.cover);
        if (cUrl) {
          const img = document.createElement("img");
          img.src = cUrl;
          img.alt = mf.name;
          img.loading = "lazy";
          cover.appendChild(img);
        } else {
          cover.textContent = mediaIcon(mf.name);
        }

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "folder-cover-edit-btn";
        editBtn.textContent = "換封面";
        editBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          uploadFolderCover(`media:${mf.name}`, mf.name);
        });
        cover.appendChild(editBtn);

        const body = document.createElement("div");
        body.className = "folder-body";
        body.innerHTML = `
          <div class="folder-meta">
            <span class="folder-name">${mediaIcon(mf.name)} ${mf.name}</span>
            <span class="folder-sub">${mf.account_count} 個帳號 · ${mf.count} 筆 · ${formatSize(mf.total_size || 0)}</span>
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
      const totalSize = list.reduce((acc, x) => acc + Number(x.total_size || 0), 0);
      albumCountBadge.textContent = `${list.length} 個帳號 · ${totalFiles} 筆 · ${formatSize(totalSize)}`;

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
          activeTags.clear();
          renderView();
        });

        const cover = document.createElement("div");
        cover.className = "folder-cover";
        const cUrl = folderCoverUrl(acc.custom_cover, acc.cover);
        if (cUrl) {
          const img = document.createElement("img");
          img.src = cUrl;
          img.alt = acc.account;
          img.loading = "lazy";
          cover.appendChild(img);
        } else {
          cover.textContent = "🎬";
        }

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "folder-cover-edit-btn";
        editBtn.textContent = "換封面";
        editBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          uploadFolderCover(`account:${acc.media}/${acc.account}`, acc.display_name || acc.account);
        });
        cover.appendChild(editBtn);

        const body = document.createElement("div");
        body.className = "folder-body";

        const makeFallbackAvatar = () => {
          const av = document.createElement("div");
          av.className = "folder-avatar";
          av.textContent = (acc.account[0] || "A").toUpperCase();
          return av;
        };

        if (acc.avatar) {
          const av = document.createElement("img");
          av.className = "folder-avatar";
          av.src = acc.avatar;
          av.alt = acc.account;
          av.loading = "lazy";
          av.referrerPolicy = "no-referrer";
          let triedProxy = false;
          av.addEventListener("error", () => {
            if (!triedProxy && acc.avatar.startsWith("http")) {
              triedProxy = true;
              av.src = `/api/twitter/avatar?url=${encodeURIComponent(acc.avatar)}`;
            } else {
              av.replaceWith(makeFallbackAvatar());
            }
          });
          body.appendChild(av);
        } else {
          body.appendChild(makeFallbackAvatar());
        }

        const meta = document.createElement("div");
        meta.className = "folder-meta";

        const title = document.createElement("span");
        title.className = "folder-name";
        title.textContent = acc.display_name || (selectedMedia.toLowerCase() === "twitter" ? `@${acc.account}` : acc.account);

        const sub = document.createElement("span");
        sub.className = "folder-sub";
        sub.textContent = `圖 ${acc.image_count} · 影 ${acc.video_count} · ${formatSize(acc.total_size || 0)}`;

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
        if (activeTags.size > 0) {
          for (const reqTag of activeTags) {
            const reqEntry = getTagEntry(reqTag);
            if (reqEntry.type === "parent") {
              const hit = itemTags.some((itk) => itk === reqTag || getTagEntry(itk).parent === reqTag);
              if (!hit) return false;
            } else if (!itemTags.includes(reqTag)) {
              return false;
            }
          }
        }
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

      const filteredSize = filteredItems.reduce((acc, x) => acc + Number(x.size || 0), 0);
      albumCountBadge.textContent = `${filteredItems.length} 筆媒體 · ${formatSize(filteredSize)}`;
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

    function syncAlbumUrl() {
      try {
        const url = new URL(window.location.href);
        if (selectedMedia) url.searchParams.set("media", selectedMedia);
        else url.searchParams.delete("media");
        if (selectedAccount) url.searchParams.set("account", selectedAccount);
        else url.searchParams.delete("account");
        history.replaceState({ mywebAlbum: true, selectedMedia, selectedAccount }, "", url.toString());
      } catch {}
    }

    function stepBackInAlbum() {
      if (!lightbox.classList.contains("hidden")) {
        closeLightbox();
        return true;
      }
      if (selectedAccount !== null) {
        selectedAccount = null;
        activeTags.clear();
        renderView();
        syncAlbumUrl();
        saveAlbumState();
        return true;
      }
      if (selectedMedia !== null) {
        selectedMedia = null;
        activeTags.clear();
        renderView();
        syncAlbumUrl();
        saveAlbumState();
        return true;
      }
      return false;
    }

    if (window.MyWeb && typeof window.MyWeb.setBackHandler === "function") {
      window.MyWeb.setBackHandler(stepBackInAlbum);
    }

    function pushAlbumHistory() {
      syncAlbumUrl();
    }

    function renderView() {
      saveAlbumState();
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

    function hideTagDropdown() {
      if (!lbTagDropdown) return;
      lbTagDropdown.classList.add("hidden");
      lbDropdownMatches = [];
      lbDropdownIdx = -1;
    }

    async function applyTagKeyToCurrent(tagKey, goNextAfter = false) {
      const item = activeItemPath
        ? (allItems.find((x) => x.path === activeItemPath) || filteredItems[activeIndex])
        : filteredItems[activeIndex];
      if (!item || !tagKey) return;
      const next = Array.from(new Set([...(item.tags || []), tagKey]));
      lbTagInput.value = "";
      hideTagDropdown();
      await saveItemTags(item, next);
      if (goNextAfter) {
        stepLightbox(1);
        lbTagInput?.focus();
      }
    }

    function renderTagDropdown(query) {
      if (!lbTagDropdown) return;
      const q = String(query || "").trim().toLowerCase();
      if (!q) {
        hideTagDropdown();
        return;
      }
      // 統計每個標籤在全相簿擁有的照片數，供搜尋結果依數量排序
      const tagCounts = new Map();
      allItems.forEach((it) => {
        if (!Array.isArray(it.tags)) return;
        it.tags.forEach((tk) => {
          tagCounts.set(tk, (tagCounts.get(tk) || 0) + 1);
        });
      });

      const matches = allTags
        .map((tk) => getTagEntry(tk))
        .filter((e) => {
          const al = Array.isArray(e.aliases) ? e.aliases.join(" ") : "";
          const hay = `${e.name} ${e.parent} ${e.key} ${al}`.toLowerCase();
          return hay.includes(q);
        })
        .sort((a, b) => {
          const aExact = a.name.toLowerCase() === q ? 0 : 1;
          const bExact = b.name.toLowerCase() === q ? 0 : 1;
          if (aExact !== bExact) return aExact - bExact;
          const aCount = tagCounts.get(a.key) || 0;
          const bCount = tagCounts.get(b.key) || 0;
          if (aCount !== bCount) return bCount - aCount;
          const aStarts = a.name.toLowerCase().startsWith(q) ? 0 : 1;
          const bStarts = b.name.toLowerCase().startsWith(q) ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
          return a.name.localeCompare(b.name, "zh-Hant");
        })
        .slice(0, 12);

      if (matches.length === 0) {
        hideTagDropdown();
        return;
      }
      lbDropdownMatches = matches;
      lbDropdownIdx = 0;
      lbTagDropdown.innerHTML = "";
      matches.forEach((e, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `lb-tag-option${idx === 0 ? " active" : ""}`;
        btn.setAttribute("role", "option");

        const cnt = tagCounts.get(e.key) || 0;
        const main = document.createElement("span");
        main.textContent = cnt > 0 ? `${e.name} (${cnt})` : e.name;
        const sub = document.createElement("span");
        sub.className = "lb-tag-option-sub";
        const aliasHint = (e.aliases && e.aliases.length) ? ` · ${e.aliases[0]}` : "";
        sub.textContent = (e.parent || "主標籤") + aliasHint;

        btn.appendChild(main);
        btn.appendChild(sub);
        btn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          applyTagKeyToCurrent(e.key);
        });
        lbTagDropdown.appendChild(btn);
      });
      lbTagDropdown.classList.remove("hidden");
    }

    function updateTagDropdownHighlight() {
      if (!lbTagDropdown) return;
      const btns = lbTagDropdown.querySelectorAll(".lb-tag-option");
      btns.forEach((b, i) => b.classList.toggle("active", i === lbDropdownIdx));
      if (btns[lbDropdownIdx]) {
        btns[lbDropdownIdx].scrollIntoView({ block: "nearest" });
      }
    }

    function renderTagSuggestions() {
      if (lbTagInput && document.activeElement === lbTagInput && lbTagInput.value.trim()) {
        renderTagDropdown(lbTagInput.value);
      } else {
        hideTagDropdown();
      }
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

    function renderQuickTags(item) {
      if (!lbQuickTagsWrap || !lbQuickTags) return;
      const { usageCounts } = getScopeUsageCounts();
      const used = Array.from(usageCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 30);
      if (used.length === 0) {
        lbQuickTagsWrap.classList.add("hidden");
        lbQuickTags.innerHTML = "";
        return;
      }
      lbQuickTagsWrap.classList.remove("hidden");
      lbQuickTags.innerHTML = "";
      const curSet = new Set(item.tags || []);
      used.forEach(([tk, cnt]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `lb-quick-tag-btn${curSet.has(tk) ? " applied" : ""}`;
        b.textContent = `${formatTagLabel(tk)} (${cnt})`;
        b.title = formatTagLabel(tk, true);
        attachTagHoverPreview(b, tk);
        b.addEventListener("click", () => {
          const next = curSet.has(tk)
            ? (item.tags || []).filter((x) => x !== tk)
            : Array.from(new Set([...(item.tags || []), tk]));
          saveItemTags(item, next);
        });
        lbQuickTags.appendChild(b);
      });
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
      } else {
        tags.forEach((tag) => {
          const chip = document.createElement("span");
          chip.className = "lb-tag-item";
          chip.textContent = formatTagLabel(tag);
          chip.title = formatTagLabel(tag, true);
          attachTagHoverPreview(chip, tag);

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
      renderQuickTags(item);
      if (lbAiExcludeRow && lbAiExcludeCheck) {
        const charTags = (item.tags || []).filter((tk) => {
          const e = getTagEntry(tk);
          if (e.type === "parent") return false;
          if (tk === "屬性標籤" || e.parent === "屬性標籤" || tk.startsWith("屬性標籤/")) return false;
          return true;
        });
        if (item.type === "image" && charTags.length === 1) {
          lbAiExcludeRow.classList.remove("hidden");
          lbAiExcludeCheck.checked = aiExcludedSet.has(item.path);
        } else {
          lbAiExcludeRow.classList.add("hidden");
        }
      }
    }


    // 燈箱圖片縮放與拖曳平移
    let zoomScale = 1;
    let zoomTx = 0;
    let zoomTy = 0;
    let zoomRotate = 0;
    let zoomImg = null;
    let isPanning = false;
    let panStartX = 0;
    let panStartY = 0;
    let panOrigTx = 0;
    let panOrigTy = 0;

    const lbZoomBar = document.createElement("div");
    lbZoomBar.className = "lb-zoom-bar hidden";
    const lbZoomOut = document.createElement("button");
    lbZoomOut.type = "button";
    lbZoomOut.textContent = "−";
    const lbZoomText = document.createElement("span");
    lbZoomText.textContent = "100%";
    const lbZoomIn = document.createElement("button");
    lbZoomIn.type = "button";
    lbZoomIn.textContent = "+";
    const lbRotateLeft = document.createElement("button");
    lbRotateLeft.type = "button";
    lbRotateLeft.title = "向左旋轉 90°";
    lbRotateLeft.textContent = "↺";
    const lbRotateRight = document.createElement("button");
    lbRotateRight.type = "button";
    lbRotateRight.title = "向右旋轉 90°";
    lbRotateRight.textContent = "↻";
    const lbZoomReset = document.createElement("button");
    lbZoomReset.type = "button";
    lbZoomReset.textContent = "重設";
    lbZoomBar.appendChild(lbZoomOut);
    lbZoomBar.appendChild(lbZoomText);
    lbZoomBar.appendChild(lbZoomIn);
    lbZoomBar.appendChild(lbRotateLeft);
    lbZoomBar.appendChild(lbRotateRight);
    lbZoomBar.appendChild(lbZoomReset);
    const lbStage = lbMediaWrap.parentElement;
    if (lbStage) lbStage.appendChild(lbZoomBar);

    function applyZoomTransform() {
      lbZoomText.textContent = `${Math.round(zoomScale * 100)}%`;
      if (!zoomImg) return;
      if (zoomScale <= 1) {
        zoomScale = 1;
        zoomTx = 0;
        zoomTy = 0;
      }
      zoomImg.style.transform = `translate(${zoomTx}px, ${zoomTy}px) scale(${zoomScale}) rotate(${zoomRotate}deg)`;
      zoomImg.classList.toggle("is-zoomed", zoomScale > 1);
    }

    function resetZoom() {
      zoomScale = 1;
      zoomTx = 0;
      zoomTy = 0;
      zoomRotate = 0;
      applyZoomTransform();
    }

    function setZoom(nextScale) {
      zoomScale = Math.max(1, Math.min(5, Number(nextScale) || 1));
      applyZoomTransform();
    }

    lbZoomOut.addEventListener("click", (e) => { e.stopPropagation(); setZoom(zoomScale - 0.5); });
    lbZoomIn.addEventListener("click", (e) => { e.stopPropagation(); setZoom(zoomScale + 0.5); });
    lbRotateLeft.addEventListener("click", (e) => { e.stopPropagation(); zoomRotate -= 90; applyZoomTransform(); });
    lbRotateRight.addEventListener("click", (e) => { e.stopPropagation(); zoomRotate += 90; applyZoomTransform(); });
    lbZoomReset.addEventListener("click", (e) => { e.stopPropagation(); resetZoom(); });

    lbMediaWrap.addEventListener("wheel", (e) => {
      if (!zoomImg || lightbox.classList.contains("hidden")) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.35 : -0.35;
      setZoom(zoomScale + delta);
    }, { passive: false });

    lbMediaWrap.addEventListener("dblclick", (e) => {
      if (!zoomImg) return;
      e.preventDefault();
      if (zoomScale > 1) resetZoom();
      else setZoom(2.5);
    });

    lbMediaWrap.addEventListener("mousedown", (e) => {
      if (!zoomImg || zoomScale <= 1 || e.button !== 0) return;
      e.preventDefault();
      isPanning = true;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panOrigTx = zoomTx;
      panOrigTy = zoomTy;
      zoomImg.classList.add("is-dragging");
    });

    window.addEventListener("mousemove", (e) => {
      if (!isPanning || !zoomImg) return;
      zoomTx = panOrigTx + (e.clientX - panStartX);
      zoomTy = panOrigTy + (e.clientY - panStartY);
      applyZoomTransform();
    });

    window.addEventListener("mouseup", () => {
      if (!isPanning) return;
      isPanning = false;
      if (zoomImg) zoomImg.classList.remove("is-dragging");
    });

    function openLightbox(idx) {
      if (idx < 0 || idx >= filteredItems.length) return;
      disarmDelete();
      activeIndex = idx;
      const item = filteredItems[idx];
      activeItemPath = item ? item.path : "";
      currentItemRemovedFromFilter = false;

      lbMediaWrap.innerHTML = "";
      if (item.type === "video") {
        const v = document.createElement("video");
        v.src = mediaUrl(item.path);
        v.controls = true;
        v.autoplay = true;
        zoomImg = null;
        lbZoomBar.classList.add("hidden");
        lbMediaWrap.appendChild(v);
      } else {
        const img = document.createElement("img");
        img.src = mediaUrl(item.path);
        img.alt = item.name;
        img.draggable = false;
        zoomImg = img;
        resetZoom();
        lbZoomBar.classList.remove("hidden");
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
      if (lbOpenTweet) {
        if (String(item.media || "").toLowerCase() === "twitter" && (item.account || item.tweet_id || item.name)) {
          let tid = String(item.tweet_id || "").trim();
          if (!tid && item.name) {
            const mTid = String(item.name).match(/(?:^|[_-])(\d{15,20})(?:_\d+)?\./);
            if (mTid) tid = mTid[1];
          }
          if (tid) {
            lbOpenTweet.href = `https://x.com/i/web/status/${encodeURIComponent(tid)}`;
          } else {
            let acc = String(item.account || "").trim();
            const dupMatch = acc.match(/^([A-Za-z0-9_]+)_\1$/);
            if (dupMatch) acc = dupMatch[1];
            lbOpenTweet.href = `https://x.com/${encodeURIComponent(acc)}`;
          }
          lbOpenTweet.classList.remove("hidden");
        } else {
          lbOpenTweet.classList.add("hidden");
        }
      }
      renderLightboxTags(item);

      lightbox.classList.remove("hidden");
      document.body.style.overflow = "hidden";
      preloadAdjacent(idx);
      saveAlbumState();
    }

    function closeLightbox() {
      hideTagDropdown();
      activeItemPath = "";
      currentItemRemovedFromFilter = false;
      tagHoverPreview.classList.add("hidden");
      disarmDelete();
      lightbox.classList.add("hidden");
      zoomImg = null;
      resetZoom();
      lbZoomBar.classList.add("hidden");
      lbMediaWrap.innerHTML = "";
      document.body.style.overflow = "";
      activeIndex = -1;
    }

    function stepLightbox(delta) {
      if (filteredItems.length === 0) return;
      if (currentItemRemovedFromFilter) {
        currentItemRemovedFromFilter = false;
        if (delta > 0) {
          openLightbox(Math.min(Math.max(0, activeIndex), filteredItems.length - 1));
        } else {
          const prev = (Math.max(0, activeIndex) - 1 + filteredItems.length) % filteredItems.length;
          openLightbox(prev);
        }
        return;
      }
      if (activeIndex < 0) return;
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
        const prevIdx = activeIndex;
        renderLightboxTags(item);
        renderTagFilterBar();
        applyItemFilters();
        if (activeItemPath) {
          const newIdx = filteredItems.findIndex((x) => x.path === activeItemPath);
          if (newIdx >= 0) {
            activeIndex = newIdx;
            currentItemRemovedFromFilter = false;
          } else {
            currentItemRemovedFromFilter = true;
            activeIndex = filteredItems.length > 0
              ? Math.min(Math.max(0, prevIdx), filteredItems.length - 1)
              : -1;
          }
        }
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

      // 顯示正在刪除提示視窗
      const loadingOverlay = document.createElement("div");
      loadingOverlay.className = "mw-modal-overlay";
      loadingOverlay.innerHTML = `
        <div class="mw-modal" style="width:min(320px,90%);text-align:center;">
          <h3 class="mw-modal-title" style="margin-bottom:8px;">正在刪除，請稍候...</h3>
          <div style="font-size:0.84rem;color:var(--text-muted);">${item.name}</div>
        </div>
      `;
      document.body.appendChild(loadingOverlay);

      // 先釋放預覽中的圖片／影片連線，避免 Windows WinError 32 檔案鎖定
      try {
        const curVid = lbMediaWrap.querySelector("video");
        if (curVid) {
          curVid.pause();
          curVid.removeAttribute("src");
          curVid.load();
        }
        const curImg = lbMediaWrap.querySelector("img");
        if (curImg) {
          curImg.removeAttribute("src");
        }
        lbMediaWrap.innerHTML = "";
        zoomImg = null;
      } catch {}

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
        const prevIdx = activeIndex;
        allItems = allItems.filter((x) => x.path !== item.path);
        applyItemFilters();
        window.MyWeb?.showToast("已移至垃圾桶");
        if (filteredItems.length === 0) {
          closeLightbox();
        } else {
          const nextIdx = Math.min(prevIdx, filteredItems.length - 1);
          openLightbox(nextIdx);
          lbTagInput?.focus();
        }
      } catch {
        window.MyWeb?.showToast("刪除請求失敗");
      } finally {
        loadingOverlay.remove();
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
        aiExcludedSet = new Set(Array.isArray(data.ai_excluded) ? data.ai_excluded : []);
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

        const reopenPath = restoreAlbumStateOnce();
        renderView();
        if (reopenPath) {
          const idx = filteredItems.findIndex((x) => x.path === reopenPath);
          if (idx >= 0) openLightbox(idx);
        }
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
      if (lbAiExcludeCheck) {
      lbAiExcludeCheck.addEventListener("change", async () => {
        if (activeIndex < 0) return;
        const item = filteredItems[activeIndex];
        if (!item) return;
        try {
          const res = await fetch("/api/ai/toggle-exclude", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: item.path, excluded: lbAiExcludeCheck.checked }),
          });
          const data = await res.json();
          if (res.ok && data.ok) {
            if (data.excluded) aiExcludedSet.add(item.path);
            else aiExcludedSet.delete(item.path);
            window.MyWeb?.showToast(data.excluded ? "已排除此照片（不納入 AI 訓練）" : "已重新納入 AI 訓練");
          }
        } catch {
          window.MyWeb?.showToast("更新 AI 訓練標記失敗");
        }
      });
    }

    window.addEventListener("pagehide", saveAlbumState);
    window.addEventListener("beforeunload", saveAlbumState);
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


    if (lbTagInput) {
      lbTagInput.addEventListener("input", () => {
        renderTagDropdown(lbTagInput.value);
      });
      lbTagInput.addEventListener("focus", () => {
        if (lbTagInput.value.trim()) renderTagDropdown(lbTagInput.value);
      });
      lbTagInput.addEventListener("blur", () => {
        setTimeout(hideTagDropdown, 120);
      });
      lbTagInput.addEventListener("keydown", (e) => {
        if (lbTagDropdown && !lbTagDropdown.classList.contains("hidden") && lbDropdownMatches.length > 0) {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            lbDropdownIdx = (lbDropdownIdx + 1) % lbDropdownMatches.length;
            updateTagDropdownHighlight();
            return;
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            lbDropdownIdx = (lbDropdownIdx - 1 + lbDropdownMatches.length) % lbDropdownMatches.length;
            updateTagDropdownHighlight();
            return;
          }
          if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
            const pick = lbDropdownMatches[lbDropdownIdx >= 0 ? lbDropdownIdx : 0];
            if (pick) {
              e.preventDefault();
              e.stopPropagation();
              applyTagKeyToCurrent(pick.key, e.shiftKey);
              return;
            }
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            hideTagDropdown();
            return;
          }
        }
        // 全鍵盤連貼：免滑鼠直接換張，游標維持在標籤輸入框
        if (!e.isComposing && e.keyCode !== 229) {
          const isEmpty = lbTagInput.value === "";
          if ((e.key === "ArrowRight" && (e.ctrlKey || isEmpty)) || e.key === "PageDown") {
            e.preventDefault();
            stepLightbox(1);
            lbTagInput.focus();
            return;
          }
          if ((e.key === "ArrowLeft" && (e.ctrlKey || isEmpty)) || e.key === "PageUp") {
            e.preventDefault();
            stepLightbox(-1);
            lbTagInput.focus();
            return;
          }
          if (e.key === "Enter" && e.shiftKey && isEmpty) {
            e.preventDefault();
            stepLightbox(1);
            lbTagInput.focus();
            return;
          }
          if (e.key === "Delete" && isEmpty) {
            e.preventDefault();
            armOrDeleteCurrentItem();
            return;
          }
        }
      });
    }

    lbTagForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (activeIndex < 0 && !activeItemPath) return;
      const val = lbTagInput.value.trim();
      if (!val) return;
      const item = activeItemPath
        ? (allItems.find((x) => x.path === activeItemPath) || filteredItems[activeIndex])
        : filteredItems[activeIndex];
      if (!item) return;
      hideTagDropdown();

      // 1. 直接符合完整鍵值（例如 "遊戲A/小黑" 或唯一父標籤）
      const exactKey = allTags.find((t) => t.toLowerCase() === val.toLowerCase());
      if (exactKey) {
        const next = Array.from(new Set([...(item.tags || []), exactKey]));
        lbTagInput.value = "";
        saveItemTags(item, next);
        return;
      }

      // 2. 依子標籤名稱或別名比對（若只唯一符合 1 個就直接加入，不用打父標籤也不用跳視窗）
      const valLower = val.toLowerCase();
      const nameMatches = allTags
        .map((tk) => getTagEntry(tk))
        .filter((e) => e.name.toLowerCase() === valLower);

      const aliasMatches = nameMatches.length === 0
        ? allTags
            .map((tk) => getTagEntry(tk))
            .filter((e) => Array.isArray(e.aliases) && e.aliases.some((a) => String(a || "").trim().toLowerCase() === valLower))
        : [];

      const matches = nameMatches.length > 0 ? nameMatches : aliasMatches;

      if (matches.length === 1) {
        const next = Array.from(new Set([...(item.tags || []), matches[0].key]));
        lbTagInput.value = "";
        saveItemTags(item, next);
        return;
      }

      if (matches.length > 1) {
        const choice = await window.MyWeb.modalChooseTag(val, matches);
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
        if (e.key === "Escape") {
          if (deleteArmed) {
            disarmDelete();
            window.MyWeb?.showToast("已取消刪除");
            return;
          }
          closeLightbox();
        }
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
