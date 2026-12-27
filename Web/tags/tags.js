/* =========================================================
   標籤管理頁互動邏輯 (tags.js)
   單一搜尋/新增列 + 依父標籤分區收合（記憶摺疊狀態）
   ========================================================= */

(function () {
  const COLLAPSE_STORAGE_KEY = "myweb_collapsed_tag_groups";

  document.addEventListener("DOMContentLoaded", () => {
    const tagsFileText = document.getElementById("tagsFileText");
    const tagImgsDirText = document.getElementById("tagImgsDirText");
    const tagsCountBadge = document.getElementById("tagsCountBadge");
    const taggedFilesBadge = document.getElementById("taggedFilesBadge");
    const tagQueryInput = document.getElementById("tagQueryInput");
    const addTagBtn = document.getElementById("addTagBtn");
    const toggleAllGroupsBtn = document.getElementById("toggleAllGroupsBtn");
    const importTagsBtn = document.getElementById("importTagsBtn");
    const tagsGroups = document.getElementById("tagsGroups");

    let allTags = [];
    let parentTags = [];
    let collapsedSet = loadCollapsedSet();

    function loadCollapsedSet() {
      try {
        const raw = localStorage.getItem(COLLAPSE_STORAGE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(arr) ? arr : []);
      } catch {
        return new Set();
      }
    }

    function saveCollapsedSet() {
      try {
        localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(Array.from(collapsedSet)));
      } catch {
        // ignore storage errors
      }
    }

    function thumbUrl(relPath) {
      return `/api/album/thumb?path=${encodeURIComponent(relPath)}`;
    }

    function tagImageUrl(filename) {
      return `/api/tags/image?name=${encodeURIComponent(filename)}&t=${Date.now()}`;
    }

    function tagMatchesQuery(tag, q) {
      if (!q) return true;
      const aliasHit = Array.isArray(tag.aliases) && tag.aliases.some((a) => String(a).toLowerCase().includes(q));
      return (
        tag.name.toLowerCase().includes(q) ||
        (tag.parent || "").toLowerCase().includes(q) ||
        aliasHit
      );
    }

    function applySummary(data) {
      allTags = Array.isArray(data.tags) ? data.tags : [];
      parentTags = Array.isArray(data.parent_tags)
        ? data.parent_tags
        : allTags.filter((t) => (t.type || "parent") === "parent").map((t) => t.name);
      taggedFilesBadge.textContent = `${data.total_tagged_files || 0} 筆已標記`;
      if (data.tags_file) tagsFileText.textContent = data.tags_file;
      if (data.tag_imgs_dir) tagImgsDirText.textContent = data.tag_imgs_dir;
      render();
    }

    function buildTagCard(tag, isParentCard = false) {
      const card = document.createElement("div");
      card.className = `tag-card${isParentCard ? " tag-card-parent" : ""}`;

      const coverWrap = document.createElement("div");
      coverWrap.className = "tag-cover-wrap";

      if (tag.image) {
        const img = document.createElement("img");
        img.className = "tag-cover-img";
        img.src = tagImageUrl(tag.image);
        img.alt = `${tag.name} 封面`;
        img.loading = "lazy";
        coverWrap.appendChild(img);

        const cbadge = document.createElement("span");
        cbadge.className = "tag-cover-badge";
        cbadge.textContent = "自訂封面";
        coverWrap.appendChild(cbadge);
      } else if (Array.isArray(tag.samples) && tag.samples.length > 0) {
        const grid = document.createElement("div");
        grid.className = "tag-samples";
        tag.samples.filter((rel) => !isVideoPath(rel)).slice(0, 4).forEach((rel) => {
          const img = document.createElement("img");
          img.className = "tag-sample-img";
          img.src = thumbUrl(rel);
          img.alt = tag.name;
          img.loading = "lazy";
          grid.appendChild(img);
        });
        coverWrap.appendChild(grid);
      } else {
        const none = document.createElement("div");
        none.className = "tag-no-sample";
        none.textContent = "尚未設定封面照片";
        coverWrap.appendChild(none);
      }
      card.appendChild(coverWrap);

      const top = document.createElement("div");
      top.className = "tag-card-top";

      const titleWrap = document.createElement("div");
      titleWrap.style.minWidth = "0";

      const title = document.createElement("div");
      title.className = "tag-card-name";
      title.textContent = tag.name;
      title.title = tag.parent ? `${tag.parent} / ${tag.name}` : tag.name;
      titleWrap.appendChild(title);

      if (isParentCard) {
        const roleText = document.createElement("div");
        roleText.className = "tag-role-text";
        roleText.textContent = "父標籤";
        titleWrap.appendChild(roleText);
      } else {
        const aliasArr = Array.isArray(tag.aliases) ? tag.aliases : [];
        if (aliasArr.length > 0) {
          const roleText = document.createElement("div");
          roleText.className = "tag-role-text";
          roleText.textContent = aliasArr.join(", ");
          roleText.title = roleText.textContent;
          titleWrap.appendChild(roleText);
        }
      }

      const badge = document.createElement("span");
      badge.className = "badge badge-muted";
      badge.textContent = `${tag.count} 筆`;

      top.appendChild(titleWrap);
      top.appendChild(badge);
      card.appendChild(top);

      const actions = document.createElement("div");
      actions.className = "tag-actions";

      const uploadBtn = document.createElement("button");
      uploadBtn.type = "button";
      uploadBtn.className = "btn";
      uploadBtn.textContent = tag.image ? "選擇/編輯圖片" : "選擇/設定圖片";
      uploadBtn.addEventListener("click", () => uploadTagImageModal(tag));
      actions.appendChild(uploadBtn);

      if (tag.image) {
        const rmImgBtn = document.createElement("button");
        rmImgBtn.type = "button";
        rmImgBtn.className = "btn";
        rmImgBtn.textContent = "移除封面";
        rmImgBtn.addEventListener("click", () => removeTagImage(tag));
        actions.appendChild(rmImgBtn);
      }

      if (!isParentCard) {
        const aliasBtn = document.createElement("button");
        aliasBtn.type = "button";
        aliasBtn.className = "btn";
        aliasBtn.textContent = "編輯別名";
        aliasBtn.addEventListener("click", () => editTagAliases(tag));
        actions.appendChild(aliasBtn);
      }

      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.className = "btn";
      renameBtn.textContent = "改名 / 合併";
      renameBtn.addEventListener("click", () => renameTag(tag));
      actions.appendChild(renameBtn);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-danger";
      delBtn.textContent = "刪除";
      delBtn.addEventListener("click", () => deleteTag(tag));
      actions.appendChild(delBtn);

      card.appendChild(actions);
      return card;
    }

    function updateToggleAllBtn(groupKeys) {
      if (!toggleAllGroupsBtn) return;
      if (groupKeys.length === 0) {
        toggleAllGroupsBtn.textContent = "全部收合";
        return;
      }
      const allCollapsed = groupKeys.every((k) => collapsedSet.has(k));
      toggleAllGroupsBtn.textContent = allCollapsed ? "全部展開" : "全部收合";
    }

    function render() {
      const q = (tagQueryInput.value || "").trim().toLowerCase();
      tagsCountBadge.textContent = `${allTags.length} 個標籤`;

      if (allTags.length === 0) {
        tagsGroups.innerHTML = '<div class="tags-empty">目前還沒有任何標籤。可以在上方輸入名稱點「＋ 新增標籤」，或點「匯入 JSON」批次建立！</div>';
        updateToggleAllBtn([]);
        return;
      }

      const parents = allTags.filter((t) => (t.type || "parent") === "parent");
      const childrenByParent = new Map();
      const orphanChildren = [];

      allTags.forEach((t) => {
        if ((t.type || "parent") === "child") {
          const pName = t.parent || "";
          const parentObj = parents.find((p) => p.key === pName || p.name === pName);
          if (parentObj) {
            if (!childrenByParent.has(parentObj.key)) childrenByParent.set(parentObj.key, []);
            childrenByParent.get(parentObj.key).push(t);
          } else {
            orphanChildren.push(t);
          }
        }
      });

      const sections = parents.map((p) => ({
        groupKey: p.key,
        parent: p,
        children: childrenByParent.get(p.key) || [],
      }));

      if (orphanChildren.length > 0) {
        sections.push({
          groupKey: "__orphan__",
          parent: null,
          children: orphanChildren,
        });
      }

      tagsGroups.innerHTML = "";
      let visibleSections = 0;
      const renderedKeys = [];

      sections.forEach((sec) => {
        const parentMatch = sec.parent ? tagMatchesQuery(sec.parent, q) : false;
        const matchedChildren = sec.children.filter((c) => (q ? (parentMatch || tagMatchesQuery(c, q)) : true));

        if (q && !parentMatch && matchedChildren.length === 0) {
          return;
        }
        visibleSections++;
        renderedKeys.push(sec.groupKey);

        const section = document.createElement("div");
        const isCollapsed = !q && collapsedSet.has(sec.groupKey);
        section.className = `tag-group${isCollapsed ? " collapsed" : ""}`;

        const header = document.createElement("div");
        header.className = "tag-group-header";
        header.addEventListener("click", (e) => {
          if (e.target.closest("button")) return;
          if (section.classList.toggle("collapsed")) {
            collapsedSet.add(sec.groupKey);
          } else {
            collapsedSet.delete(sec.groupKey);
          }
          saveCollapsedSet();
          updateToggleAllBtn(renderedKeys);
        });

        const left = document.createElement("div");
        left.className = "tag-group-left";

        const chevron = document.createElement("span");
        chevron.className = "tag-group-chevron";
        chevron.textContent = "▾";
        left.appendChild(chevron);

        if (sec.parent && sec.parent.image) {
          const img = document.createElement("img");
          img.className = "tag-group-cover";
          img.src = tagImageUrl(sec.parent.image);
          img.alt = sec.parent.name;
          img.loading = "lazy";
          left.appendChild(img);
        } else {
          const ph = document.createElement("div");
          ph.className = "tag-group-cover-placeholder";
          ph.textContent = sec.parent ? "📁" : "📂";
          left.appendChild(ph);
        }

        const titleWrap = document.createElement("div");
        titleWrap.className = "tag-group-title-wrap";

        const title = document.createElement("div");
        title.className = "tag-group-title";
        title.textContent = sec.parent ? sec.parent.name : "未分類子標籤";
        titleWrap.appendChild(title);

        const meta = document.createElement("div");
        meta.className = "tag-group-meta";
        const metaParts = [`${sec.children.length} 個子標籤`];
        if (sec.parent) {
          metaParts.push(`${sec.parent.count} 筆標記`);
        }
        meta.textContent = q
          ? `符合 ${matchedChildren.length} / ${sec.children.length} 個子標籤`
          : metaParts.join(" · ");
        meta.title = meta.textContent;
        titleWrap.appendChild(meta);

        left.appendChild(titleWrap);
        header.appendChild(left);

        if (sec.parent) {
          const acts = document.createElement("div");
          acts.className = "tag-group-actions";

          const upBtn = document.createElement("button");
          upBtn.type = "button";
          upBtn.className = "btn";
          upBtn.textContent = sec.parent.image ? "更換封面" : "封面";
          upBtn.addEventListener("click", () => uploadTagImageModal(sec.parent));
          acts.appendChild(upBtn);

          const rnBtn = document.createElement("button");
          rnBtn.type = "button";
          rnBtn.className = "btn";
          rnBtn.textContent = "改名";
          rnBtn.addEventListener("click", () => renameTag(sec.parent));
          acts.appendChild(rnBtn);

          const dlBtn = document.createElement("button");
          dlBtn.type = "button";
          dlBtn.className = "btn btn-danger";
          dlBtn.textContent = "刪除";
          dlBtn.addEventListener("click", () => deleteTag(sec.parent));
          acts.appendChild(dlBtn);

          header.appendChild(acts);
        }

        const body = document.createElement("div");
        body.className = "tag-group-body";
        const grid = document.createElement("div");
        grid.className = "tags-grid";
        if (sec.parent && (!q || parentMatch || matchedChildren.length > 0)) {
          grid.appendChild(buildTagCard(sec.parent, true));
        }
        matchedChildren.forEach((child) => grid.appendChild(buildTagCard(child, false)));
        body.appendChild(grid);

        section.appendChild(header);
        section.appendChild(body);
        tagsGroups.appendChild(section);
      });

      if (visibleSections === 0) {
        tagsGroups.innerHTML = '<div class="tags-empty">找不到符合搜尋條件的標籤或別名。</div>';
      }
      updateToggleAllBtn(renderedKeys);
    }

    async function loadTags() {
      try {
        const res = await fetch("/api/tags/list", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        applySummary(data);
      } catch {
        tagsGroups.innerHTML = '<div class="tags-empty">無法連線至本機後端，請確認已執行 Code/start_myweb.bat。</div>';
      }
    }

    const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v"]);
    function isVideoPath(p) {
      const s = String(p || "").toLowerCase();
      const idx = s.lastIndexOf(".");
      return idx >= 0 && VIDEO_EXTS.has(s.slice(idx));
    }

    function openFreeCropModal(imgSrc, label, filenameHint = "cover.png") {
      return window.MyWeb.modalCropImage({
        imgSrc,
        label,
        filenameHint,
        aspectRatio: 16 / 10,
        ratioLabel: "16:10",
      });
    }

    async function uploadTagImageModal(tag) {
      const label = tag.parent ? `${tag.parent} / ${tag.name}` : tag.name;
      const overlay = document.createElement("div");
      overlay.className = "mw-modal-overlay";
      const modal = document.createElement("div");
      modal.className = "mw-modal";
      modal.style.width = "min(620px, 100%)";
      modal.style.maxHeight = "88vh";
      modal.style.overflow = "auto";

      const title = document.createElement("h3");
      title.className = "mw-modal-title";
      title.textContent = `設定「${label}」的封面照片`;

      const zone = document.createElement("div");
      zone.className = "mw-paste-zone";
      const preview = document.createElement("img");
      preview.style.display = tag.image ? "block" : "none";
      if (tag.image) preview.src = tagImageUrl(tag.image);
      const hint = document.createElement("div");
      hint.textContent = "可直接按 Ctrl+V 貼上剪貼簿圖片、選擇檔案，或從下方「已標記此標籤的圖片」點選";
      zone.appendChild(preview);
      zone.appendChild(hint);

      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = "image/*";
      fileInput.hidden = true;

      const btnRow = document.createElement("div");
      btnRow.className = "mw-paste-actions";
      const pasteBtn = document.createElement("button");
      pasteBtn.type = "button";
      pasteBtn.className = "btn";
      pasteBtn.textContent = "📋 從剪貼簿貼上";
      const pickBtn = document.createElement("button");
      pickBtn.type = "button";
      pickBtn.className = "btn";
      pickBtn.textContent = "📁 選擇本機檔案";
      btnRow.appendChild(pasteBtn);
      btnRow.appendChild(pickBtn);

      const taggedTitle = document.createElement("div");
      taggedTitle.style.fontSize = "0.82rem";
      taggedTitle.style.fontWeight = "700";
      taggedTitle.style.color = "var(--text-muted)";
      taggedTitle.textContent = "已標記此標籤的圖片（點擊直接設為封面）";

      const taggedGrid = document.createElement("div");
      taggedGrid.style.display = "grid";
      taggedGrid.style.gridTemplateColumns = "repeat(auto-fill, minmax(92px, 1fr))";
      taggedGrid.style.gap = "8px";
      taggedGrid.style.maxHeight = "220px";
      taggedGrid.style.overflow = "auto";
      taggedGrid.style.padding = "8px";
      taggedGrid.style.borderRadius = "var(--radius-sm)";
      taggedGrid.style.border = "1px solid var(--border)";
      taggedGrid.style.background = "var(--bg-elevated)";
      taggedGrid.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-dim);font-size:0.8rem;padding:12px;">載入已標記圖片中...</div>';

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "btn btn-primary";
      okBtn.textContent = "裁剪並儲存封面";
      okBtn.disabled = true;

      let chosenUpload = null;
      let done = false;
      const close = () => {
        if (done) return;
        done = true;
        document.removeEventListener("paste", onPaste);
        document.removeEventListener("keydown", onKey);
        overlay.remove();
      };

      const setFile = (blob, filename) => {
        if (!blob) return;
        if (blob.size > 15 * 1024 * 1024) {
          hint.textContent = "圖片太大（上限 15 MB），請換一張。";
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          chosenUpload = { filename: filename || "pasted.png", dataUrl: String(reader.result || "") };
          preview.src = chosenUpload.dataUrl;
          preview.style.display = "block";
          hint.textContent = `已準備好：${chosenUpload.filename}`;
          okBtn.disabled = false;
        };
        reader.readAsDataURL(blob);
      };

      const onPaste = (e) => {
        const items = (e.clipboardData && e.clipboardData.items) || [];
        for (const item of items) {
          if (item.type && item.type.startsWith("image/")) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              setFile(file, file.name || `clipboard.${item.type.split("/")[1] || "png"}`);
              return;
            }
          }
        }
      };

      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      };

      pasteBtn.addEventListener("click", async () => {
        if (navigator.clipboard && navigator.clipboard.read) {
          try {
            const clipItems = await navigator.clipboard.read();
            for (const ci of clipItems) {
              const imgType = ci.types.find((t) => t.startsWith("image/"));
              if (imgType) {
                const blob = await ci.getType(imgType);
                setFile(blob, `clipboard.${imgType.split("/")[1] || "png"}`);
                return;
              }
            }
            hint.textContent = "剪貼簿裡目前沒有圖片，請先複製圖片再貼上。";
          } catch {
            hint.textContent = "瀏覽器限制讀取剪貼簿，請直接按 Ctrl+V 貼上圖片！";
          }
        } else {
          hint.textContent = "請直接按 Ctrl+V 貼上剪貼簿圖片。";
        }
      });

      pickBtn.addEventListener("click", () => {
        fileInput.value = "";
        fileInput.click();
      });
      fileInput.addEventListener("change", () => {
        const f = fileInput.files && fileInput.files[0];
        if (f) setFile(f, f.name);
      });

      okBtn.addEventListener("click", async () => {
        if (!chosenUpload) return;
        const cropped = await openFreeCropModal(chosenUpload.dataUrl, label, chosenUpload.filename);
        if (!cropped || !cropped.dataUrl) return;
        okBtn.disabled = true;
        try {
          const res = await fetch("/api/tags/upload-image", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              key: tag.key,
              filename: cropped.filename,
              data_url: cropped.dataUrl,
            }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            await window.MyWeb.modalAlert(data.error || "上傳封面失敗", "上傳失敗");
            return;
          }
          applySummary(data);
          close();
          window.MyWeb?.showToast(`已更新「${label}」的封面照片`);
        } catch {
          await window.MyWeb.modalAlert("上傳封面請求失敗。", "連線錯誤");
        } finally {
          okBtn.disabled = false;
        }
      });

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = "關閉";
      cancelBtn.addEventListener("click", close);

      const actions = document.createElement("div");
      actions.className = "mw-modal-actions";
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);

      modal.appendChild(title);
      modal.appendChild(zone);
      modal.appendChild(btnRow);
      modal.appendChild(fileInput);
      modal.appendChild(taggedTitle);
      modal.appendChild(taggedGrid);
      modal.appendChild(actions);
      overlay.appendChild(modal);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) close();
      });
      document.body.appendChild(overlay);
      document.addEventListener("paste", onPaste);
      document.addEventListener("keydown", onKey);

      // 非同步載入所有已標記此標籤的圖片
      try {
        const res = await fetch(`/api/tags/photos?key=${encodeURIComponent(tag.key)}`, { cache: "no-store" });
        const data = await res.json();
        const photos = (data && data.ok && Array.isArray(data.photos)) ? data.photos.filter((p) => !isVideoPath(p)) : [];
        taggedTitle.textContent = `已標記此標籤的圖片（共 ${photos.length} 張，點擊直接設為封面）`;
        if (photos.length === 0) {
          taggedGrid.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-dim);font-size:0.8rem;padding:12px;">目前相簿中尚無標記此標籤的圖片</div>';
          return;
        }
        taggedGrid.innerHTML = "";
        photos.forEach((relPath) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.title = `將「${relPath.split("/").pop()}」設為封面`;
          btn.style.padding = "0";
          btn.style.border = "1px solid var(--border)";
          btn.style.borderRadius = "6px";
          btn.style.overflow = "hidden";
          btn.style.background = "var(--bg-card)";
          btn.style.cursor = "pointer";
          btn.style.aspectRatio = "1 / 1";
          const img = document.createElement("img");
          img.src = thumbUrl(relPath);
          img.alt = relPath;
          img.loading = "lazy";
          img.style.width = "100%";
          img.style.height = "100%";
          img.style.objectFit = "cover";
          img.style.display = "block";
          btn.appendChild(img);
          btn.addEventListener("click", async () => {
            const cropped = await openFreeCropModal(`/api/album/media?path=${encodeURIComponent(relPath)}`, label, `${tag.name}.png`);
            if (!cropped || !cropped.dataUrl) return;
            btn.disabled = true;
            try {
              const r = await fetch("/api/tags/upload-image", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ key: tag.key, filename: cropped.filename, data_url: cropped.dataUrl }),
              });
              const d = await r.json();
              if (!r.ok || !d.ok) {
                await window.MyWeb.modalAlert(d.error || "設定封面失敗", "錯誤");
                return;
              }
              applySummary(d);
              close();
              window.MyWeb?.showToast(`已裁剪並設為「${label}」封面`);
            } catch {
              await window.MyWeb.modalAlert("設定封面請求失敗。", "連線錯誤");
            } finally {
              btn.disabled = false;
            }
          });
          taggedGrid.appendChild(btn);
        });
      } catch {
        taggedGrid.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-dim);font-size:0.8rem;padding:12px;">載入已標記圖片失敗</div>';
      }
    }

    async function removeTagImage(tag) {
      const label = tag.parent ? `${tag.parent} / ${tag.name}` : tag.name;
      const ok = await window.MyWeb.modalConfirm(
        `確定要移除標籤「${label}」的封面照片嗎？`,
        { title: "移除封面照片", confirmText: "移除", danger: true }
      );
      if (!ok) return;
      try {
        const res = await fetch("/api/tags/remove-image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: tag.key }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          await window.MyWeb.modalAlert(data.error || "移除封面失敗", "錯誤");
          return;
        }
        applySummary(data);
        window.MyWeb?.showToast(`已移除「${label}」的封面照片`);
      } catch {
        await window.MyWeb.modalAlert("移除封面請求失敗。", "連線錯誤");
      }
    }

    function editTagAliases(tag) {
      const label = tag.parent ? `${tag.parent} / ${tag.name}` : tag.name;
      const overlay = document.createElement("div");
      overlay.className = "mw-modal-overlay";
      const modal = document.createElement("div");
      modal.className = "mw-modal";
      modal.style.width = "min(500px, 100%)";

      const title = document.createElement("h3");
      title.className = "mw-modal-title";
      title.textContent = `編輯「${label}」的別名`;

      const desc = document.createElement("div");
      desc.className = "mw-modal-body";
      desc.textContent = "目前既有的別名如下（點 × 可移除），也可在下方文字框批次新增或修改（每行一個或逗號分隔）：";

      const currentLabel = document.createElement("div");
      currentLabel.style.fontSize = "0.8rem";
      currentLabel.style.color = "var(--text-dim)";
      currentLabel.style.fontWeight = "600";
      currentLabel.textContent = "目前別名";

      const chipsWrap = document.createElement("div");
      chipsWrap.style.display = "flex";
      chipsWrap.style.flexWrap = "wrap";
      chipsWrap.style.gap = "6px";
      chipsWrap.style.padding = "8px";
      chipsWrap.style.borderRadius = "var(--radius-sm)";
      chipsWrap.style.border = "1px solid var(--border)";
      chipsWrap.style.background = "var(--bg-elevated)";
      chipsWrap.style.minHeight = "38px";

      const ta = document.createElement("textarea");
      ta.className = "mw-modal-input";
      ta.style.minHeight = "130px";
      ta.style.fontFamily = "ui-monospace, Menlo, Consolas, monospace";
      ta.style.fontSize = "0.84rem";
      const initialAliases = Array.isArray(tag.aliases) ? tag.aliases.map((x) => String(x).trim()).filter(Boolean) : [];
      ta.value = initialAliases.join("\n");
      ta.placeholder = "例如：\nfurina_(genshin_impact)\nfocalors_(genshin_impact)\n水神";

      const parseAliases = (text) => {
        const out = [];
        const seen = new Set();
        text.split(/[\r\n,，;；]+/).forEach((raw) => {
          const s = raw.trim();
          if (s && !seen.has(s.toLowerCase())) {
            seen.add(s.toLowerCase());
            out.push(s);
          }
        });
        return out;
      };

      const renderAliasChips = () => {
        const list = parseAliases(ta.value);
        currentLabel.textContent = `目前別名（共 ${list.length} 個）`;
        chipsWrap.innerHTML = "";
        if (list.length === 0) {
          const none = document.createElement("span");
          none.style.fontSize = "0.8rem";
          none.style.color = "var(--text-dim)";
          none.textContent = "目前尚未設定任何別名";
          chipsWrap.appendChild(none);
          return;
        }
        list.forEach((alias) => {
          const chip = document.createElement("span");
          chip.style.display = "inline-flex";
          chip.style.alignItems = "center";
          chip.style.gap = "5px";
          chip.style.padding = "3px 9px";
          chip.style.borderRadius = "999px";
          chip.style.fontSize = "0.78rem";
          chip.style.background = "color-mix(in srgb, var(--accent) 16%, var(--bg-card))";
          chip.style.border = "1px solid color-mix(in srgb, var(--accent) 40%, var(--border))";
          chip.style.color = "var(--accent)";

          const txtSpan = document.createElement("span");
          txtSpan.textContent = alias;

          const rm = document.createElement("button");
          rm.type = "button";
          rm.textContent = "×";
          rm.title = `移除別名「${alias}」`;
          rm.style.border = "none";
          rm.style.background = "transparent";
          rm.style.color = "inherit";
          rm.style.cursor = "pointer";
          rm.style.padding = "0 1px";
          rm.style.fontSize = "0.9rem";
          rm.addEventListener("click", () => {
            const next = parseAliases(ta.value).filter((x) => x !== alias);
            ta.value = next.join("\n");
            renderAliasChips();
          });

          chip.appendChild(txtSpan);
          chip.appendChild(rm);
          chipsWrap.appendChild(chip);
        });
      };

      ta.addEventListener("input", renderAliasChips);
      renderAliasChips();

      const err = document.createElement("div");
      err.style.color = "var(--danger, #ef4444)";
      err.style.fontSize = "0.8rem";
      err.style.display = "none";

      const actions = document.createElement("div");
      actions.className = "mw-modal-actions";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = "取消";
      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "btn btn-primary";
      okBtn.textContent = "儲存別名";

      const close = () => overlay.remove();
      cancelBtn.addEventListener("click", close);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) close();
      });

      okBtn.addEventListener("click", async () => {
        okBtn.disabled = true;
        try {
          const res = await fetch("/api/tags/aliases", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: tag.key, aliases: parseAliases(ta.value) }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            err.textContent = data.error || "儲存別名失敗";
            err.style.display = "block";
            return;
          }
          applySummary(data);
          close();
          window.MyWeb?.showToast(`已更新「${label}」的別名（共 ${(data.aliases || []).length} 個）`);
        } catch {
          err.textContent = "連線失敗，請確認本機伺服器是否正在執行。";
          err.style.display = "block";
        } finally {
          okBtn.disabled = false;
        }
      });

      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      modal.appendChild(title);
      modal.appendChild(desc);
      modal.appendChild(currentLabel);
      modal.appendChild(chipsWrap);
      modal.appendChild(ta);
      modal.appendChild(err);
      modal.appendChild(actions);
      overlay.appendChild(modal);
      document.body.appendChild(overlay);
      setTimeout(() => ta.focus(), 10);
    }

    async function renameTag(tag) {
      const label = tag.parent ? `${tag.parent} / ${tag.name}` : tag.name;
      const newName = await window.MyWeb.modalPrompt(
        `將標籤「${label}」改名為（若同父標籤下已存在同名會自動合併）：`,
        tag.name,
        { title: "改名 / 合併標籤", confirmText: "確定" }
      );
      if (!newName || newName.trim() === "" || newName.trim() === tag.name) return;
      if (newName.includes("/")) {
        await window.MyWeb.modalAlert("標籤名稱請勿包含斜線「/」。", "格式錯誤");
        return;
      }
      try {
        const res = await fetch("/api/tags/rename", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: tag.key, new_name: newName.trim() }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          await window.MyWeb.modalAlert(data.error || "改名失敗", "錯誤");
          return;
        }
        applySummary(data);
        window.MyWeb?.showToast(`已更新標籤（影響 ${data.changed_files || 0} 筆檔案）`);
      } catch {
        await window.MyWeb.modalAlert("改名請求失敗。", "連線錯誤");
      }
    }

    async function deleteTag(tag) {
      const label = tag.parent ? `${tag.parent} / ${tag.name}` : tag.name;
      const tips = [];
      if (tag.count > 0) tips.push(`會從 ${tag.count} 筆檔案移除此標籤`);
      if ((tag.children_count || 0) > 0) tips.push(`底下的 ${tag.children_count} 個子標籤會改為父標籤`);
      const tipStr = tips.length ? `（${tips.join("；")}）` : "";
      const ok = await window.MyWeb.modalConfirm(
        `確定要刪除標籤「${label}」嗎？${tipStr}`,
        { title: "刪除標籤", confirmText: "刪除", danger: true }
      );
      if (!ok) return;
      try {
        const res = await fetch("/api/tags/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key: tag.key }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          await window.MyWeb.modalAlert(data.error || "刪除失敗", "錯誤");
          return;
        }
        applySummary(data);
        window.MyWeb?.showToast(`已刪除標籤「${label}」`);
      } catch {
        await window.MyWeb.modalAlert("刪除請求失敗。", "連線錯誤");
      }
    }

    if (addTagBtn) {
      addTagBtn.addEventListener("click", async () => {
        const draftName = (tagQueryInput.value || "").trim();
        const spec = await window.MyWeb.modalCreateTag({
          name: draftName,
          parentTags,
          title: "新增標籤（選擇父 / 子標籤）",
        });
        if (!spec) return;
        try {
          const res = await fetch("/api/tags/add", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(spec),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            await window.MyWeb.modalAlert(data.error || "新增失敗", "錯誤");
            return;
          }
          tagQueryInput.value = "";
          if (spec.type === "child" && spec.parent) {
            collapsedSet.delete(spec.parent);
            saveCollapsedSet();
          }
          applySummary(data);
          window.MyWeb?.showToast(
            spec.type === "child"
              ? `已建立子標籤「${spec.name}」（屬於「${spec.parent}」）`
              : `已建立父標籤「${spec.name}」`
          );
        } catch {
          await window.MyWeb.modalAlert("新增請求失敗。", "連線錯誤");
        }
      });
    }

    if (toggleAllGroupsBtn) {
      toggleAllGroupsBtn.addEventListener("click", () => {
        const parents = allTags.filter((t) => (t.type || "parent") === "parent").map((p) => p.key);
        const allKeys = [...parents];
        if (allTags.some((t) => (t.type || "parent") === "child" && !parents.includes(t.parent))) {
          allKeys.push("__orphan__");
        }
        const allCollapsed = allKeys.length > 0 && allKeys.every((k) => collapsedSet.has(k));
        if (allCollapsed) {
          collapsedSet.clear();
        } else {
          allKeys.forEach((k) => collapsedSet.add(k));
        }
        saveCollapsedSet();
        render();
      });
    }

    if (importTagsBtn) {
      importTagsBtn.addEventListener("click", () => {
        const overlay = document.createElement("div");
        overlay.className = "mw-modal-overlay";
        const modal = document.createElement("div");
        modal.className = "mw-modal";
        modal.style.width = "min(560px, 100%)";

        const title = document.createElement("h3");
        title.className = "mw-modal-title";
        title.textContent = "匯入 JSON 標籤（自動合併）";

        const desc = document.createElement("div");
        desc.className = "mw-modal-body";
        desc.textContent = "直接貼上含有 parent / aliases 的 JSON（即使沒包外層 { } 或結尾多一個逗號也能自動解析），既有的封面圖片與照片標記會完整保留。";

        const ta = document.createElement("textarea");
        ta.className = "mw-modal-input";
        ta.style.minHeight = "220px";
        ta.style.fontFamily = "ui-monospace, Menlo, Consolas, monospace";
        ta.style.fontSize = "0.8rem";
        ta.placeholder = '"原神": { "parent": null, "aliases": ["genshin_impact"] }, ...';

        const err = document.createElement("div");
        err.style.color = "var(--danger, #ef4444)";
        err.style.fontSize = "0.8rem";
        err.style.display = "none";

        const actions = document.createElement("div");
        actions.className = "mw-modal-actions";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn";
        cancelBtn.textContent = "取消";
        const okBtn = document.createElement("button");
        okBtn.type = "button";
        okBtn.className = "btn btn-primary";
        okBtn.textContent = "匯入並合併";

        cancelBtn.addEventListener("click", () => overlay.remove());
        overlay.addEventListener("click", (e) => {
          if (e.target === overlay) overlay.remove();
        });
        okBtn.addEventListener("click", async () => {
          const raw = ta.value.trim();
          if (!raw) {
            err.textContent = "請先貼上 JSON 內容。";
            err.style.display = "block";
            return;
          }
          okBtn.disabled = true;
          try {
            const res = await fetch("/api/tags/import", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ data: raw }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) {
              err.textContent = data.error || "匯入失敗";
              err.style.display = "block";
              return;
            }
            applySummary(data);
            overlay.remove();
            window.MyWeb?.showToast(`匯入完成：新增 ${data.added || 0} 個、更新別名 ${data.updated || 0} 個標籤`);
          } catch {
            err.textContent = "連線失敗，請確認本機伺服器是否正在執行。";
            err.style.display = "block";
          } finally {
            okBtn.disabled = false;
          }
        });

        actions.appendChild(cancelBtn);
        actions.appendChild(okBtn);
        modal.appendChild(title);
        modal.appendChild(desc);
        modal.appendChild(ta);
        modal.appendChild(err);
        modal.appendChild(actions);
        overlay.appendChild(modal);
        document.body.appendChild(overlay);
        setTimeout(() => ta.focus(), 10);
      });
    }

    tagQueryInput.addEventListener("input", render);
    loadTags();
  });
})();
