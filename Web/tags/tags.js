/* =========================================================
   標籤管理頁互動邏輯 (tags.js)
   串接 Code/server.py 的 /api/tags/* API（使用 Data/Tags/tags.json 與 tag imgs/）
   支援：父/子標籤、剪貼簿貼上與檔案上傳封面、全站自訂彈出視窗
   ========================================================= */

(function () {
  document.addEventListener("DOMContentLoaded", () => {
    const tagsFileText = document.getElementById("tagsFileText");
    const tagImgsDirText = document.getElementById("tagImgsDirText");
    const tagsCountBadge = document.getElementById("tagsCountBadge");
    const taggedFilesBadge = document.getElementById("taggedFilesBadge");
    const addTagForm = document.getElementById("addTagForm");
    const newTagInput = document.getElementById("newTagInput");
    const tagSearchInput = document.getElementById("tagSearchInput");
    const tagsGrid = document.getElementById("tagsGrid");

    let allTags = [];
    let parentTags = [];

    function thumbUrl(relPath) {
      return `/api/album/thumb?path=${encodeURIComponent(relPath)}`;
    }

    function tagImageUrl(filename) {
      return `/api/tags/image?name=${encodeURIComponent(filename)}&t=${Date.now()}`;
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

    function sortHierarchical(list) {
      const parents = list.filter((t) => (t.type || "parent") === "parent");
      const childrenByParent = new Map();
      const orphanChildren = [];

      list.forEach((t) => {
        if ((t.type || "parent") === "child") {
          const pName = t.parent || "";
          if (parents.some((p) => p.name === pName)) {
            if (!childrenByParent.has(pName)) childrenByParent.set(pName, []);
            childrenByParent.get(pName).push(t);
          } else {
            orphanChildren.push(t);
          }
        }
      });

      const out = [];
      parents.forEach((p) => {
        out.push(p);
        const kids = childrenByParent.get(p.name) || [];
        kids.forEach((k) => out.push(k));
      });
      orphanChildren.forEach((k) => out.push(k));
      return out;
    }

    function render() {
      const q = (tagSearchInput.value || "").trim().toLowerCase();
      const filtered = sortHierarchical(
        allTags.filter((t) => {
          if (!q) return true;
          return (
            t.name.toLowerCase().includes(q) ||
            (t.parent || "").toLowerCase().includes(q)
          );
        })
      );

      tagsCountBadge.textContent = `${allTags.length} 個標籤`;

      if (filtered.length === 0) {
        tagsGrid.innerHTML = `<div class="tags-empty">${
          allTags.length === 0
            ? "目前還沒有任何標籤。可以在上方新增，或在相簿的圖片預覽視窗直接幫照片輸入新標籤建立！"
            : "找不到符合搜尋條件的標籤。"
        }</div>`;
        return;
      }

      tagsGrid.innerHTML = "";
      filtered.forEach((tag) => {
        const isChild = (tag.type || "parent") === "child";
        const card = document.createElement("div");
        card.className = `tag-card${isChild ? " tag-card-child" : ""}`;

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
          tag.samples.slice(0, 4).forEach((rel) => {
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
        title.textContent = isChild ? `↳ ${tag.name}` : `📁 ${tag.name}`;
        title.title = tag.name;
        titleWrap.appendChild(title);

        const roleText = document.createElement("div");
        roleText.className = "tag-role-text";
        roleText.textContent = isChild
          ? `子標籤 · 屬於「${tag.parent || "未分類"}」`
          : `父標籤${tag.children_count ? ` · ${tag.children_count} 個子標籤` : ""}`;
        titleWrap.appendChild(roleText);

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
        uploadBtn.textContent = tag.image ? "更換/貼上封面" : "上傳/貼上封面";
        uploadBtn.addEventListener("click", () => uploadTagImageModal(tag.name));
        actions.appendChild(uploadBtn);

        if (tag.image) {
          const rmImgBtn = document.createElement("button");
          rmImgBtn.type = "button";
          rmImgBtn.className = "btn";
          rmImgBtn.textContent = "移除封面";
          rmImgBtn.addEventListener("click", () => removeTagImage(tag.name));
          actions.appendChild(rmImgBtn);
        }

        const renameBtn = document.createElement("button");
        renameBtn.type = "button";
        renameBtn.className = "btn";
        renameBtn.textContent = "改名 / 合併";
        renameBtn.addEventListener("click", () => renameTag(tag.name));
        actions.appendChild(renameBtn);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn btn-danger";
        delBtn.textContent = "刪除";
        delBtn.addEventListener("click", () => deleteTag(tag.name, tag.count, tag.children_count || 0));
        actions.appendChild(delBtn);

        card.appendChild(actions);
        tagsGrid.appendChild(card);
      });
    }

    async function loadTags() {
      try {
        const res = await fetch("/api/tags/list", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        applySummary(data);
      } catch {
        tagsGrid.innerHTML = '<div class="tags-empty">無法連線至本機後端，請確認已執行 Code/start_myweb.bat。</div>';
      }
    }

    async function uploadTagImageModal(tagName) {
      const picked = await window.MyWeb.modalUploadImage(tagName);
      if (!picked || !picked.dataUrl) return;
      try {
        const res = await fetch("/api/tags/upload-image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tag: tagName,
            filename: picked.filename,
            data_url: picked.dataUrl,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          await window.MyWeb.modalAlert(data.error || "上傳封面失敗", "上傳失敗");
          return;
        }
        applySummary(data);
        window.MyWeb?.showToast(`已更新「${tagName}」的封面照片`);
      } catch {
        await window.MyWeb.modalAlert("上傳封面請求失敗，請確認伺服器是否正在執行。", "連線錯誤");
      }
    }

    async function removeTagImage(tagName) {
      const ok = await window.MyWeb.modalConfirm(
        `確定要移除標籤「${tagName}」的封面照片嗎？`,
        { title: "移除封面照片", confirmText: "移除", danger: true }
      );
      if (!ok) return;
      try {
        const res = await fetch("/api/tags/remove-image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tag: tagName }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          await window.MyWeb.modalAlert(data.error || "移除封面失敗", "錯誤");
          return;
        }
        applySummary(data);
        window.MyWeb?.showToast(`已移除「${tagName}」的封面照片`);
      } catch {
        await window.MyWeb.modalAlert("移除封面請求失敗。", "連線錯誤");
      }
    }

    async function renameTag(oldName) {
      const newName = await window.MyWeb.modalPrompt(
        `將標籤「${oldName}」改名為（若輸入既有標籤名稱會自動合併）：`,
        oldName,
        { title: "改名 / 合併標籤", confirmText: "確定" }
      );
      if (!newName || newName.trim() === "" || newName.trim() === oldName) return;
      try {
        const res = await fetch("/api/tags/rename", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ old_name: oldName, new_name: newName.trim() }),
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

    async function deleteTag(name, count, childrenCount) {
      const tips = [];
      if (count > 0) tips.push(`會從 ${count} 筆檔案移除此標籤`);
      if (childrenCount > 0) tips.push(`底下的 ${childrenCount} 個子標籤會改為父標籤`);
      const tipStr = tips.length ? `（${tips.join("；")}）` : "";
      const ok = await window.MyWeb.modalConfirm(
        `確定要刪除標籤「${name}」嗎？${tipStr}`,
        { title: "刪除標籤", confirmText: "刪除", danger: true }
      );
      if (!ok) return;
      try {
        const res = await fetch("/api/tags/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          await window.MyWeb.modalAlert(data.error || "刪除失敗", "錯誤");
          return;
        }
        applySummary(data);
        window.MyWeb?.showToast(`已刪除標籤「${name}」`);
      } catch {
        await window.MyWeb.modalAlert("刪除請求失敗。", "連線錯誤");
      }
    }

    addTagForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const draftName = newTagInput.value.trim();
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
        applySummary(data);
        newTagInput.value = "";
        window.MyWeb?.showToast(
          spec.type === "child"
            ? `已建立子標籤「${spec.name}」（屬於「${spec.parent}」）`
            : `已建立父標籤「${spec.name}」`
        );
      } catch {
        await window.MyWeb.modalAlert("新增請求失敗。", "連線錯誤");
      }
    });

    tagSearchInput.addEventListener("input", render);
    loadTags();
  });
})();
