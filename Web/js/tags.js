/* 標籤編輯頁：內建照片編輯器與剪貼簿貼上／複製，以可移動與等比例縮放的 16:10 框裁切儲存為標籤圖片，並支援彈窗內重新命名（禁止重複標籤）與刪除標籤 */
(function () {
  "use strict";
  const { $, getJSON, post } = Tool;

  const textCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const CARD_RATIO = 16 / 10;
  const MIN_FRAME_W = 48;
  const teCanvas = $("teCanvas");
  const teCtx = teCanvas.getContext("2d", { willReadFrequently: true });

  let tagCounts = [];
  let tagImages = {};
  let tagGroupImages = {};
  let tagParents = {};
  let tagParentTags = [];

  let activeTag = "";
  let editingTag = "";
  let editingGroup = "";
  let busy = false;

  // 彈窗內編輯狀態
  const hist = [];
  let histIdx = -1;

  // 可移動與等比例縮放的 16:10 儲存框（畫布座標系）
  let frameRect = null; // { x, y, w, h }
  let frameDrag = null; // { mode: 'move' | 'resize', corner?, pointerId, startX, startY, orig }

  const normTagKey = (t) => String(t || "").trim().toLowerCase();

  function setNote(msg, err) {
    const n = $("note");
    if (!n) return;
    n.textContent = msg || "";
    n.classList.toggle("err", !!err);
  }

  function buildTagCounts(tagMap) {
    const map = new Map();
    Object.values(tagMap || {}).forEach((arr) => {
      if (!Array.isArray(arr)) return;
      arr.forEach((t) => {
        if (!t) return;
        map.set(t, (map.get(t) || 0) + 1);
      });
    });
    Object.keys(tagImages || {}).forEach((t) => {
      if (!map.has(t)) map.set(t, 0);
    });
    (tagParentTags || []).forEach((t) => {
      if (t && !map.has(t)) map.set(t, 0);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || textCollator.compare(a[0], b[0]));
  }

  function getExistingTagKeys(excludeTag) {
    const excludeKey = normTagKey(excludeTag);
    const keys = new Set();
    tagCounts.forEach(([t]) => {
      const k = normTagKey(t);
      if (k && k !== excludeKey) keys.add(k);
    });
    Object.keys(tagImages || {}).forEach((t) => {
      const k = normTagKey(t);
      if (k && k !== excludeKey) keys.add(k);
    });
    return keys;
  }

  function getGroupOverrideUrl(tag, group) {
    if (!group || !tagGroupImages || !tagGroupImages[group]) return "";
    return tagGroupImages[group][tag] || "";
  }

  function getTagImageUrl(tag, group) {
    return getGroupOverrideUrl(tag, group) || tagImages[tag] || "";
  }

  function normalizeParentList(val) {
    if (Array.isArray(val)) return val.map((x) => String(x || "").trim()).filter(Boolean);
    if (typeof val === "string" && val.trim()) return [val.trim()];
    return [];
  }

  function getTagParents(tag) {
    return normalizeParentList(tagParents && tagParents[tag]);
  }

  function isParentTagName(tag) {
    const key = String(tag || "").trim().toLowerCase();
    return tagParentTags.some((t) => String(t || "").trim().toLowerCase() === key);
  }

  function renderModalParentChecks(targetTag) {
    const box = $("teParentChecks");
    if (!box) return;
    box.replaceChildren();
    const targetKey = String(targetTag || "").trim().toLowerCase();
    const candidates = tagParentTags.filter((c) => String(c || "").trim().toLowerCase() !== targetKey);
    if (!candidates.length) {
      const hint = document.createElement("span");
      hint.className = "hint";
      hint.textContent = "（尚未設定其他母標籤）";
      box.append(hint);
      return;
    }
    const curSet = new Set(getTagParents(targetTag).map((x) => x.toLowerCase()));
    candidates.forEach((cand) => {
      const checked = curSet.has(cand.toLowerCase());
      const lbl = document.createElement("label");
      lbl.className = "te-parent-opt" + (checked ? " is-checked" : "");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = cand;
      cb.checked = checked;
      cb.disabled = !targetTag || busy;
      cb.addEventListener("change", async () => {
        if (!editingTag) return;
        const nextList = Array.from(box.querySelectorAll('input[type="checkbox"]:checked')).map((el) => el.value);
        box.querySelectorAll('input[type="checkbox"]').forEach((el) => { el.disabled = true; });
        const { ok, data } = await post("/api/tags/parent", { child: editingTag, parents: nextList });
        if (!ok) {
          setNote((data && data.error) || "更新所屬母標籤失敗。", true);
          syncModalParentControls();
          return;
        }
        tagParents = (data && data.parents) || {};
        tagParentTags = Array.isArray(data && data.parent_tags) ? data.parent_tags : tagParentTags;
        syncModalParentControls();
        render();
        setNote(
          nextList.length
            ? `已更新「${editingTag}」的母標籤：${nextList.join("、")}。`
            : `已將「${editingTag}」移出所有母標籤群組。`
        );
      });
      const txt = document.createElement("span");
      txt.textContent = cand;
      lbl.append(cb, txt);
      box.append(lbl);
    });
  }

  function syncModalParentControls() {
    const chk = $("teIsParentChk");
    const tag = editingTag;
    if (chk) {
      chk.checked = tag ? isParentTagName(tag) : false;
      chk.disabled = !tag || busy;
    }
    renderModalParentChecks(tag);
  }
  function syncModalTagButtons() {
    const modalBtn = $("teRenameBtn");
    if (modalBtn) modalBtn.disabled = busy || !editingTag;
    const delBtn = $("teDeleteTagBtn");
    if (delBtn) delBtn.disabled = busy || !editingTag;
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(file);
    });
  }

  function computeCenteredFrameRect(w, h) {
    if (!w || !h) return null;
    const imgRatio = w / h;
    let fw = w;
    let fh = h;
    if (imgRatio > CARD_RATIO) {
      fw = Math.min(w, h * CARD_RATIO);
      fh = h;
    } else {
      fw = w;
      fh = Math.min(h, w / CARD_RATIO);
    }
    return {
      x: Math.round((w - fw) / 2),
      y: Math.round((h - fh) / 2),
      w: Math.max(1, Math.round(fw)),
      h: Math.max(1, Math.round(fh)),
    };
  }

  function clampFrameRect(resetIfMissing) {
    if (!teCanvas.width || !teCanvas.height) {
      frameRect = null;
      return;
    }
    if (!frameRect || resetIfMissing) {
      frameRect = computeCenteredFrameRect(teCanvas.width, teCanvas.height);
      return;
    }
    const maxW = teCanvas.width;
    const maxH = teCanvas.height;
    const maxAllowed = computeCenteredFrameRect(maxW, maxH);
    const minW = Math.min(MIN_FRAME_W, maxAllowed.w);
    let w = Math.max(minW, Math.min(maxAllowed.w, frameRect.w));
    let h = w / CARD_RATIO;
    if (h > maxAllowed.h) {
      h = maxAllowed.h;
      w = h * CARD_RATIO;
    }
    const x = Math.max(0, Math.min(maxW - w, frameRect.x));
    const y = Math.max(0, Math.min(maxH - h, frameRect.y));
    frameRect = {
      x: Math.round(x),
      y: Math.round(y),
      w: Math.max(1, Math.round(w)),
      h: Math.max(1, Math.round(h)),
    };
  }

  function buildCroppedPngBlob() {
    if (!teCanvas.width || !teCanvas.height) return Promise.resolve(null);
    clampFrameRect(false);
    const r = frameRect || { x: 0, y: 0, w: teCanvas.width, h: teCanvas.height };

    const filtered = document.createElement("canvas");
    filtered.width = teCanvas.width;
    filtered.height = teCanvas.height;
    const fctx = filtered.getContext("2d");
    const bright = $("teBright").value;
    const contrast = $("teContrast").value;
    if (bright !== "100" || contrast !== "100") {
      fctx.filter = `brightness(${bright}%) contrast(${contrast}%)`;
    }
    fctx.drawImage(teCanvas, 0, 0);

    const out = document.createElement("canvas");
    out.width = r.w;
    out.height = r.h;
    out.getContext("2d").drawImage(filtered, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    return new Promise((resolve) => out.toBlob(resolve, "image/png", 0.95));
  }

  function ensureFrameHandles(frame) {
    if (frame.querySelector(".te-resize-handle")) return;
    ["nw", "ne", "sw", "se"].forEach((corner) => {
      const h = document.createElement("div");
      h.className = "te-resize-handle";
      h.dataset.corner = corner;
      h.title = "拖曳等比例縮放";
      frame.append(h);
    });
  }

  function ensurePreviewFrame() {
    let frame = $("tePreviewFrame");
    if (!frame && $("teStage")) {
      frame = document.createElement("div");
      frame.id = "tePreviewFrame";
      frame.className = "te-preview-frame";
      frame.title = "拖曳移動儲存範圍，拉動四角或滾輪可等比例縮放";
      $("teStage").append(frame);
    }
    if (frame) {
      ensureFrameHandles(frame);
      if (!frame.dataset.dragBound) {
        frame.dataset.dragBound = "1";
        bindFrameDrag(frame);
      }
    }
    return frame;
  }

  function bindFrameDrag(frame) {
    frame.addEventListener("pointerdown", (ev) => {
      if (!frameRect || !teCanvas.width || !teCanvas.height) return;
      ev.preventDefault();
      ev.stopPropagation();

      const handle = ev.target && ev.target.closest ? ev.target.closest(".te-resize-handle") : null;
      frame.setPointerCapture(ev.pointerId);
      frame.classList.add("is-dragging");

      frameDrag = {
        mode: handle ? "resize" : "move",
        corner: handle ? handle.dataset.corner : null,
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        orig: { ...frameRect },
      };
    });

    frame.addEventListener("pointermove", (ev) => {
      if (!frameDrag || frameDrag.pointerId !== ev.pointerId || !frameRect) return;
      const r = teCanvas.getBoundingClientRect();
      if (!r.width || !r.height) return;

      const scaleX = teCanvas.width / r.width;
      const scaleY = teCanvas.height / r.height;
      const dx = (ev.clientX - frameDrag.startX) * scaleX;
      const dy = (ev.clientY - frameDrag.startY) * scaleY;
      const o = frameDrag.orig;

      if (frameDrag.mode === "move") {
        frameRect.x = Math.max(0, Math.min(teCanvas.width - o.w, Math.round(o.x + dx)));
        frameRect.y = Math.max(0, Math.min(teCanvas.height - o.h, Math.round(o.y + dy)));
        syncPreviewFrame();
        return;
      }

      const c = frameDrag.corner;
      const signX = c.includes("e") ? 1 : -1;
      const signY = c.includes("s") ? 1 : -1;
      const anchorX = c.includes("e") ? o.x : o.x + o.w;
      const anchorY = c.includes("s") ? o.y : o.y + o.h;

      const candWFromX = o.w + dx * signX;
      const candWFromY = (o.h + dy * signY) * CARD_RATIO;
      const targetW = Math.abs(dx) >= Math.abs(dy * CARD_RATIO) ? candWFromX : candWFromY;

      const maxWByAnchor = c.includes("e") ? teCanvas.width - anchorX : anchorX;
      const maxHByAnchor = c.includes("s") ? teCanvas.height - anchorY : anchorY;
      const maxW = Math.min(maxWByAnchor, maxHByAnchor * CARD_RATIO);
      const minW = Math.min(MIN_FRAME_W, maxW);

      const newW = Math.max(minW, Math.min(maxW, targetW));
      const newH = newW / CARD_RATIO;

      const newX = c.includes("e") ? anchorX : anchorX - newW;
      const newY = c.includes("s") ? anchorY : anchorY - newH;

      frameRect = {
        x: Math.max(0, Math.round(newX)),
        y: Math.max(0, Math.round(newY)),
        w: Math.max(1, Math.round(newW)),
        h: Math.max(1, Math.round(newH)),
      };
      syncPreviewFrame();
    });

    function stopDrag(ev) {
      if (!frameDrag || (ev && frameDrag.pointerId !== ev.pointerId)) return;
      frameDrag = null;
      frame.classList.remove("is-dragging");
    }
    frame.addEventListener("pointerup", stopDrag);
    frame.addEventListener("pointercancel", stopDrag);

    frame.addEventListener("wheel", (ev) => {
      if (!frameRect || !teCanvas.width || !teCanvas.height) return;
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.06 : 0.94;
      const maxAllowed = computeCenteredFrameRect(teCanvas.width, teCanvas.height);
      const minW = Math.min(MIN_FRAME_W, maxAllowed.w);
      const cx = frameRect.x + frameRect.w / 2;
      const cy = frameRect.y + frameRect.h / 2;

      const newW = Math.max(minW, Math.min(maxAllowed.w, frameRect.w * factor));
      const newH = newW / CARD_RATIO;
      const newX = Math.max(0, Math.min(teCanvas.width - newW, cx - newW / 2));
      const newY = Math.max(0, Math.min(teCanvas.height - newH, cy - newH / 2));

      frameRect = {
        x: Math.round(newX),
        y: Math.round(newY),
        w: Math.max(1, Math.round(newW)),
        h: Math.max(1, Math.round(newH)),
      };
      syncPreviewFrame();
    }, { passive: false });
  }

  function syncPreviewFrame() {
    const frame = ensurePreviewFrame();
    if (!frame || editingTag === "" || !teCanvas.width || !teCanvas.height) {
      if (frame) frame.hidden = true;
      return;
    }

    clampFrameRect(false);
    if (!frameRect) {
      frame.hidden = true;
      return;
    }

    const r = teCanvas.getBoundingClientRect();
    if (!r.width || !r.height) {
      frame.hidden = true;
      return;
    }

    const sx = r.width / teCanvas.width;
    const sy = r.height / teCanvas.height;

    frame.hidden = false;
    frame.style.left = (teCanvas.offsetLeft + frameRect.x * sx) + "px";
    frame.style.top = (teCanvas.offsetTop + frameRect.y * sy) + "px";
    frame.style.width = (frameRect.w * sx) + "px";
    frame.style.height = (frameRect.h * sy) + "px";
  }

  function pushHist(resetFrame) {
    if (!teCanvas.width || !teCanvas.height) return;
    const snap = teCtx.getImageData(0, 0, teCanvas.width, teCanvas.height);
    hist.splice(histIdx + 1);
    hist.push(snap);
    if (hist.length > 15) hist.shift();
    histIdx = hist.length - 1;
    clampFrameRect(!!resetFrame);
    syncEditorButtons();
    requestAnimationFrame(syncPreviewFrame);
  }

  function syncEditorButtons() {
    $("teUndo").disabled = histIdx <= 0;
    requestAnimationFrame(syncPreviewFrame);
  }

  function resetTone() {
    $("teBright").value = 100;
    $("teContrast").value = 100;
    teCanvas.style.filter = "";
  }

  async function loadBlobIntoEditor(blob) {
    const url = URL.createObjectURL(blob);
    await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const maxSide = 1600;
        let w = img.naturalWidth;
        let h = img.naturalHeight;
        if (Math.max(w, h) > maxSide) {
          const s = maxSide / Math.max(w, h);
          w = Math.round(w * s);
          h = Math.round(h * s);
        }
        teCanvas.width = w;
        teCanvas.height = h;
        teCtx.clearRect(0, 0, w, h);
        teCtx.drawImage(img, 0, 0, w, h);
        hist.length = 0;
        histIdx = -1;
        resetTone();
        pushHist(true);
        resolve();
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("圖片載入失敗"));
      };
      img.src = url;
    });
  }

  async function openTagEditor(tag, group = "") {
    editingTag = tag;
    editingGroup = String(group || "").trim();
    activeTag = tag;
    renderActiveState();
    $("tagEditTitle").textContent = editingGroup
      ? `編輯「${tag}」在「${editingGroup}」群組的圖片`
      : `編輯「${tag}」的圖片`;
    const nameInp = $("teTagNameInput");
    if (nameInp) nameInp.value = tag;
    $("tagEditModal").hidden = false;
    $("tagEditModal").setAttribute("aria-hidden", "false");
    syncModalTagButtons();
    syncModalParentControls();

    const existingUrl = getTagImageUrl(tag, editingGroup);
    if (existingUrl) {
      try {
        const res = await fetch(existingUrl);
        if (res.ok) {
          await loadBlobIntoEditor(await res.blob());
          requestAnimationFrame(syncPreviewFrame);
          return;
        }
      } catch (_) {}
    }

    teCanvas.width = 640;
    teCanvas.height = 400;
    teCtx.fillStyle = "#111827";
    teCtx.fillRect(0, 0, 640, 400);
    hist.length = 0;
    histIdx = -1;
    resetTone();
    pushHist(true);
    requestAnimationFrame(syncPreviewFrame);
  }

  function closeTagEditor() {
    editingTag = "";
    editingGroup = "";
    frameRect = null;
    frameDrag = null;
    const frame = $("tePreviewFrame");
    if (frame) {
      frame.hidden = true;
      frame.classList.remove("is-dragging");
    }
    $("tagEditModal").hidden = true;
    $("tagEditModal").setAttribute("aria-hidden", "true");
    syncModalTagButtons();
  }

  async function uploadTagImage(tag, fileOrBlob, group = "") {
    if (!tag || !fileOrBlob || busy) return;
    const g = String(group || "").trim();
    busy = true;
    syncModalTagButtons();
    setNote(g ? `正在更新「${tag}」在「${g}」群組的圖片…` : `正在更新「${tag}」的圖片…`);
    try {
      const dataUrl = await fileToDataUrl(fileOrBlob);
      const { ok, data } = await post("/api/tags/image", { tag, data_url: dataUrl, group: g });
      if (!ok) {
        setNote((data && data.error) || "儲存失敗。", true);
        return;
      }
      if (data && data.url) {
        const freshUrl = data.url + "?v=" + Date.now();
        if (g) {
          if (!tagGroupImages[g]) tagGroupImages[g] = {};
          tagGroupImages[g][tag] = freshUrl;
        } else {
          tagImages[tag] = freshUrl;
        }
      }
      render();
      setNote(g ? `已更新「${tag}」在「${g}」群組的專屬圖片。` : `已更新「${tag}」的預設標籤圖片。`);
    } finally {
      busy = false;
      syncModalTagButtons();
    }
  }

  async function removeTagImage(tag, group = "") {
    if (!tag || busy) return;
    const g = String(group || "").trim();
    busy = true;
    syncModalTagButtons();
    setNote(g ? `正在還原「${tag}」在「${g}」群組的圖片…` : `正在移除「${tag}」的圖片…`);
    try {
      const { ok, data } = await post("/api/tags/image", { tag, remove: true, group: g });
      if (!ok) {
        setNote((data && data.error) || "移除失敗。", true);
        return;
      }
      if (g) {
        if (tagGroupImages[g]) {
          delete tagGroupImages[g][tag];
          if (!Object.keys(tagGroupImages[g]).length) delete tagGroupImages[g];
        }
      } else {
        delete tagImages[tag];
      }
      render();
      setNote(g ? `已將「${tag}」在「${g}」群組還原為預設圖片。` : `已移除「${tag}」的圖片。`);
    } finally {
      busy = false;
      syncModalTagButtons();
    }
  }

  async function executeRename(oldTag, rawNewTag, focusInp) {
    if (Tool.isFile || busy || !oldTag) return;
    const newTag = String(rawNewTag || "").trim();
    if (!newTag) {
      setNote("標籤名稱不可為空白。", true);
      if (focusInp) focusInp.focus();
      return;
    }
    if (newTag === oldTag) return;

    const existingKeys = getExistingTagKeys(oldTag);
    if (existingKeys.has(normTagKey(newTag))) {
      setNote(`標籤「${newTag}」已存在，禁止建立重複標籤。`, true);
      if (focusInp) focusInp.focus();
      return;
    }

    busy = true;
    syncModalTagButtons();
    setNote(`正在將「${oldTag}」重新命名為「${newTag}」…`);
    try {
      const { ok, data } = await post("/api/tags/rename", {
        old_tag: oldTag,
        new_tag: newTag,
        allow_duplicate: false,
      });
      if (!ok) {
        setNote((data && data.error) || "重新命名失敗。", true);
        return;
      }

      if (tagImages[oldTag] && !tagImages[newTag]) {
        tagImages[newTag] = tagImages[oldTag];
        delete tagImages[oldTag];
      }

      activeTag = newTag;
      if (editingTag === oldTag) {
        editingTag = newTag;
        $("tagEditTitle").textContent = `編輯「${newTag}」的圖片`;
        const nameInp = $("teTagNameInput");
        if (nameInp) nameInp.value = newTag;
      }

      await loadAll();
      setNote(`已將標籤「${oldTag}」重新命名為「${newTag}」（更新 ${Number((data && data.count) || 0)} 個檔案）。`);
    } finally {
      busy = false;
      syncModalTagButtons();
    }
  }

  async function renameModalTag() {
    if (!editingTag) return;
    const inp = $("teTagNameInput");
    await executeRename(editingTag, inp ? inp.value : "", inp);
  }

  async function deleteModalTag() {
    if (Tool.isFile || busy || !editingTag) return;
    const targetTag = editingTag;
    const found = tagCounts.find(([t]) => t === targetTag);
    const count = found ? found[1] : 0;
    const okConfirm = window.confirm(
      `確定要刪除標籤「${targetTag}」嗎？\n這會從 ${count} 張照片移除該標籤，並清除其標籤圖片。`
    );
    if (!okConfirm) return;

    busy = true;
    syncModalTagButtons();
    setNote(`正在刪除標籤「${targetTag}」…`);
    try {
      const { ok, data } = await post("/api/tags/delete", { tag: targetTag });
      if (!ok) {
        setNote((data && data.error) || "刪除標籤失敗。", true);
        return;
      }

      delete tagImages[targetTag];
      if (activeTag === targetTag) activeTag = "";
      closeTagEditor();
      await loadAll();
      setNote(`已刪除標籤「${targetTag}」（移除 ${Number((data && data.count) || 0)} 個檔案的標籤）。`);
    } finally {
      busy = false;
      syncModalTagButtons();
    }
  }

  function renderActiveState() {
    const grid = $("tagGrid");
    if (!grid) return;
    grid.querySelectorAll(".tag-card").forEach((card) => {
      const on = card.dataset.tag === activeTag;
      card.classList.toggle("is-active", on);
      card.classList.toggle("is-selected", on);
    });
  }

  function buildTagCard(tag, count, group = "") {
    const card = document.createElement("article");
    const g = String(group || "").trim();
    const isSel = activeTag === tag;
    const isPar = isParentTagName(tag);
    card.className = "tag-card" + (isSel ? " is-active is-selected" : "") + (isPar ? " is-parent-card" : "");
    card.dataset.tag = tag;

    const media = document.createElement("div");
    media.className = "tag-card-media";
    media.title = g
      ? `點此編輯「${tag}」在「${g}」群組的專屬圖片（預設沿用共通圖片）`
      : "點此開啟編輯器（支援 Ctrl+V 貼上、設定母標籤與複選群組）";
    const overrideUrl = getGroupOverrideUrl(tag, g);
    const imgUrl = getTagImageUrl(tag, g);
    if (imgUrl) {
      const img = document.createElement("img");
      img.src = imgUrl;
      img.alt = `${tag} 的標籤圖片`;
      img.loading = "lazy";
      media.append(img);
    } else {
      const ph = document.createElement("span");
      ph.className = "tag-card-ph";
      ph.textContent = "點此編輯／貼上圖片";
      media.append(ph);
    }
    media.addEventListener("click", () => openTagEditor(tag, g));

    const info = document.createElement("div");
    info.className = "tag-card-info";
    const nameEl = document.createElement("span");
    nameEl.className = "tag-card-name";
    nameEl.textContent = tag;
    if (isPar) {
      const pill = document.createElement("span");
      pill.className = "tag-parent-pill";
      pill.textContent = "母標籤";
      nameEl.append(pill);
    }
    const countEl = document.createElement("span");
    countEl.className = "tag-card-count";
    countEl.textContent = `${count} 張`;
    info.append(nameEl, countEl);

    const parentRow = document.createElement("div");
    parentRow.className = "tag-card-parents";
    const myParents = getTagParents(tag);
    if (myParents.length) {
      const lbl = document.createElement("span");
      lbl.textContent = "母標籤：";
      parentRow.append(lbl);
      myParents.forEach((pn) => {
        const chip = document.createElement("span");
        chip.className = "tag-card-parent-chip";
        chip.textContent = pn;
        parentRow.append(chip);
      });
    } else if (!isPar && tagParentTags.length) {
      parentRow.textContent = "未指定群組（點編輯可複選）";
    }

    const ops = document.createElement("div");
    ops.className = "tag-card-ops";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn";
    editBtn.textContent = imgUrl ? "編輯 / 貼上" : "設定 / 貼上";
    editBtn.addEventListener("click", () => openTagEditor(tag, g));
    ops.append(editBtn);

    if (g && overrideUrl) {
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "btn danger";
      resetBtn.textContent = "還原預設";
      resetBtn.addEventListener("click", () => removeTagImage(tag, g));
      ops.append(resetBtn);
    } else if (!g && imgUrl) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn danger";
      delBtn.textContent = "移除";
      delBtn.addEventListener("click", () => removeTagImage(tag, ""));
      ops.append(delBtn);
    }

    card.addEventListener("click", () => {
      activeTag = tag;
      renderActiveState();
    });

    card.append(media, info, ...(parentRow.childNodes.length ? [parentRow] : []), ops);
    return card;
  }
  function render() {
    const grid = $("tagGrid");
    const empty = $("tagEmpty");
    const totalEl = $("tagTotalCount");
    const q = String(($("tagSearch") && $("tagSearch").value) || "").trim().toLowerCase();
    const list = q ? tagCounts.filter(([t]) => t.toLowerCase().includes(q)) : tagCounts;

    if (activeTag && !tagCounts.some(([t]) => t === activeTag)) {
      activeTag = "";
    }

    if (totalEl) totalEl.textContent = `${tagCounts.length} 個標籤`;
    if (!grid) return;
    grid.replaceChildren();

    if (!list.length) {
      grid.classList.remove("is-grouped");
      if (empty) {
        empty.textContent = tagCounts.length ? "找不到符合的標籤。" : "目前還沒有任何標籤，可以先在「相簿整理」幫照片加上標籤。";
        empty.hidden = false;
      }
      return;
    }
    if (empty) empty.hidden = true;

    const countMap = new Map(tagCounts);
    const parentKeys = new Set(tagParentTags.map((t) => String(t || "").trim().toLowerCase()));
    const listSet = new Set(list.map(([t]) => t));

    // 建立每個母標籤底下的子標籤清單
    const childrenByParent = new Map();
    tagParentTags.forEach((par) => childrenByParent.set(par, []));
    const placed = new Set();

    const parentByLower = new Map(tagParentTags.map((t) => [t.toLowerCase(), t]));
    list.forEach(([tag, count]) => {
      const assignedList = getTagParents(tag);
      assignedList.forEach((assigned) => {
        const canonParent = parentByLower.get(assigned.toLowerCase());
        if (canonParent && canonParent.toLowerCase() !== tag.toLowerCase()) {
          childrenByParent.get(canonParent).push([tag, count]);
          placed.add(tag);
        }
      });
    });

    // 有母標籤時，改成以母標籤為首的群組版面
    if (tagParentTags.length > 0) {
      grid.classList.add("is-grouped");

      tagParentTags.forEach((par) => {
        const children = childrenByParent.get(par) || [];
        const parMatches = listSet.has(par);
        if (!parMatches && !children.length) return;

        const sec = document.createElement("section");
        sec.className = "tag-group";

        const head = document.createElement("div");
        head.className = "tag-group-head";
        const badge = document.createElement("span");
        badge.className = "tag-group-badge";
        badge.textContent = "母標籤群組";
        const title = document.createElement("span");
        title.className = "tag-group-title";
        title.textContent = par;
        const meta = document.createElement("span");
        meta.className = "tag-group-meta";
        meta.textContent = `${children.length} 個子標籤`;
        head.append(badge, title, meta);

        const ggrid = document.createElement("div");
        ggrid.className = "tag-group-grid";
        if (parMatches || !q) {
          ggrid.append(buildTagCard(par, countMap.get(par) || 0));
          placed.add(par);
        }
        children.forEach(([ct, cc]) => {
          ggrid.append(buildTagCard(ct, cc, par));
          placed.add(ct);
        });

        sec.append(head, ggrid);
        grid.append(sec);
      });

      const ungrouped = list.filter(([t]) => !placed.has(t) && !parentKeys.has(t.toLowerCase()));
      if (ungrouped.length) {
        const sec = document.createElement("section");
        sec.className = "tag-group is-ungrouped";

        const head = document.createElement("div");
        head.className = "tag-group-head";
        const badge = document.createElement("span");
        badge.className = "tag-group-badge";
        badge.textContent = "未分組";
        const title = document.createElement("span");
        title.className = "tag-group-title";
        title.textContent = "其他標籤";
        const meta = document.createElement("span");
        meta.className = "tag-group-meta";
        meta.textContent = `${ungrouped.length} 個標籤`;
        head.append(badge, title, meta);

        const ggrid = document.createElement("div");
        ggrid.className = "tag-group-grid";
        ungrouped.forEach(([t, c]) => ggrid.append(buildTagCard(t, c)));

        sec.append(head, ggrid);
        grid.append(sec);
      }
      return;
    }

    grid.classList.remove("is-grouped");
    list.forEach(([tag, count]) => grid.append(buildTagCard(tag, count)));
  }

  function rotateTe(dir) {
    if (histIdx < 0) return;
    const src = hist[histIdx];
    const tmp = document.createElement("canvas");
    tmp.width = src.width; tmp.height = src.height;
    tmp.getContext("2d").putImageData(src, 0, 0);
    teCanvas.width = src.height; teCanvas.height = src.width;
    teCtx.save();
    if (dir > 0) { teCtx.translate(teCanvas.width, 0); teCtx.rotate(Math.PI / 2); }
    else { teCtx.translate(0, teCanvas.height); teCtx.rotate(-Math.PI / 2); }
    teCtx.drawImage(tmp, 0, 0);
    teCtx.restore();
    pushHist(true);
  }

  $("teCloseBtn").addEventListener("click", closeTagEditor);
  $("teFileBtn").addEventListener("click", () => $("hiddenTagFile").click());
  $("hiddenTagFile").addEventListener("change", async (e) => {
    const f = e.target.files && e.target.files[0];
    if (f && editingTag) {
      await loadBlobIntoEditor(f);
    }
    e.target.value = "";
  });

  $("tePasteBtn").addEventListener("click", async () => {
    if (!navigator.clipboard || !navigator.clipboard.read) {
      setNote("請直接按 Ctrl+V 貼上剪貼簿圖片。", true);
      return;
    }
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const m = it.types.find((t) => t.startsWith("image/"));
      if (m) {
        await loadBlobIntoEditor(await it.getType(m));
        return;
      }
    }
  });

  $("teRotL").addEventListener("click", () => rotateTe(-1));
  $("teRotR").addEventListener("click", () => rotateTe(1));
  $("teFlipH").addEventListener("click", () => {
    if (histIdx < 0) return;
    const src = hist[histIdx];
    const tmp = document.createElement("canvas");
    tmp.width = src.width; tmp.height = src.height;
    tmp.getContext("2d").putImageData(src, 0, 0);
    teCtx.save(); teCtx.translate(teCanvas.width, 0); teCtx.scale(-1, 1);
    teCtx.drawImage(tmp, 0, 0); teCtx.restore();
    pushHist(false);
  });
  $("teUndo").addEventListener("click", () => {
    if (histIdx <= 0) return;
    histIdx--;
    const s = hist[histIdx];
    teCanvas.width = s.width; teCanvas.height = s.height;
    teCtx.putImageData(s, 0, 0);
    clampFrameRect(false);
    syncEditorButtons();
  });

  ["teBright", "teContrast"].forEach((id) => {
    $(id).addEventListener("input", () => {
      teCanvas.style.filter = `brightness(${$("teBright").value}%) contrast(${$("teContrast").value}%)`;
    });
  });
  $("teApplyTone").addEventListener("click", () => {
    if (histIdx < 0) return;
    const src = hist[histIdx];
    const tmp = document.createElement("canvas");
    tmp.width = src.width; tmp.height = src.height;
    tmp.getContext("2d").putImageData(src, 0, 0);
    teCtx.save();
    teCtx.filter = `brightness(${$("teBright").value}%) contrast(${$("teContrast").value}%)`;
    teCtx.clearRect(0, 0, teCanvas.width, teCanvas.height);
    teCtx.drawImage(tmp, 0, 0);
    teCtx.restore();
    resetTone();
    pushHist(false);
  });

  $("teCopyClip").addEventListener("click", async () => {
    if (!(navigator.clipboard && window.ClipboardItem)) return;
    const blob = await buildCroppedPngBlob();
    if (!blob) return;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    setNote("已將框選範圍複製到剪貼簿。");
  });

  $("teSave").addEventListener("click", async () => {
    if (!editingTag) return;
    const blob = await buildCroppedPngBlob();
    if (!blob) return;
    await uploadTagImage(editingTag, blob, editingGroup);
    closeTagEditor();
  });

  document.addEventListener("paste", async (ev) => {
    if (!editingTag) return;
    const files = ev.clipboardData && ev.clipboardData.files;
    const imgFile = files && Array.from(files).find((f) => f.type && f.type.startsWith("image/"));
    if (!imgFile) return;
    ev.preventDefault();
    await loadBlobIntoEditor(imgFile);
  });

  window.addEventListener("resize", syncPreviewFrame);

  if ($("teRenameBtn")) $("teRenameBtn").addEventListener("click", renameModalTag);
  if ($("teDeleteTagBtn")) $("teDeleteTagBtn").addEventListener("click", deleteModalTag);
  if ($("teIsParentChk")) {
    $("teIsParentChk").addEventListener("change", async () => {
      if (!editingTag) return;
      const chk = $("teIsParentChk");
      const wantParent = !!chk.checked;
      chk.disabled = true;
      const { ok, data } = await post("/api/tags/parent", { tag: editingTag, is_parent: wantParent });
      chk.disabled = false;
      if (!ok) {
        chk.checked = !wantParent;
        setNote((data && data.error) || "更新母標籤設定失敗。", true);
        return;
      }
      tagParents = (data && data.parents) || {};
      tagParentTags = Array.isArray(data && data.parent_tags) ? data.parent_tags : [];
      syncModalParentControls();
      render();
      setNote(wantParent ? `已將「${editingTag}」設為母標籤（群組主標籤）。` : `已取消「${editingTag}」的母標籤資格。`);
    });
  }
  if ($("teTagNameInput")) {
    $("teTagNameInput").addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        renameModalTag();
      }
    });
  }
  $("tagSearch").addEventListener("input", render);
  $("tagRefresh").addEventListener("click", loadAll);

  async function loadAll() {
    try {
      const [tagsData, metaData] = await Promise.all([
        getJSON("/api/tags"),
        getJSON("/api/tags/meta").catch(() => ({ images: {} })),
      ]);
      tagImages = (metaData && metaData.images) || {};
      tagGroupImages = (metaData && metaData.group_images) || {};
      tagParents = (metaData && metaData.parents) || {};
      tagParentTags = Array.isArray(metaData && metaData.parent_tags) ? metaData.parent_tags : [];
      tagCounts = buildTagCounts((tagsData && tagsData.tags) || {});
      setNote("");
      render();
    } catch (err) {
      setNote((err && err.message) || "讀取標籤資料失敗。", true);
    }
  }

  loadAll();
})();