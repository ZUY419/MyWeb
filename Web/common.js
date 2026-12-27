/* =========================================================
   MyWeb 共用腳本 (common.js)
   提供主題讀取／套用／儲存（供所有頁面共用）與 Toast 提示
   ========================================================= */

(function () {
  const STORAGE_KEY = "myweb_theme_config_v1";

  const PRESETS = {
    dark: {
      name: "深色夜藍",
      bg: "#0f172a",
      bgCard: "#162033",
      text: "#f1f5f9",
      textMuted: "#94a3b8",
      textDim: "#64748b",
      border: "rgba(148, 163, 184, 0.16)",
      accent: "#3b82f6",
      radius: 14,
      shadow: "0 10px 30px rgba(0, 0, 0, 0.25)",
    },
    light: {
      name: "簡約淺色",
      bg: "#f8fafc",
      bgCard: "#ffffff",
      text: "#0f172a",
      textMuted: "#475569",
      textDim: "#94a3b8",
      border: "rgba(15, 23, 42, 0.1)",
      accent: "#2563eb",
      radius: 14,
      shadow: "0 8px 24px rgba(15, 23, 42, 0.06)",
    },
    nord: {
      name: "柔霧灰藍",
      bg: "#242933",
      bgCard: "#2b303b",
      text: "#eceff4",
      textMuted: "#aab4c5",
      textDim: "#7c889e",
      border: "rgba(216, 222, 233, 0.14)",
      accent: "#88c0d0",
      radius: 12,
      shadow: "0 10px 28px rgba(0, 0, 0, 0.25)",
    },
    forest: {
      name: "深林綠韻",
      bg: "#0f1b16",
      bgCard: "#14231c",
      text: "#ecfdf5",
      textMuted: "#95b5a6",
      textDim: "#668576",
      border: "rgba(110, 231, 183, 0.14)",
      accent: "#10b981",
      radius: 14,
      shadow: "0 10px 28px rgba(0, 0, 0, 0.28)",
    },
    sakura: {
      name: "櫻花粉彩",
      bg: "#fff5f7",
      bgCard: "#ffffff",
      text: "#3b1d2a",
      textMuted: "#7d4f62",
      textDim: "#b38798",
      border: "rgba(190, 24, 93, 0.12)",
      accent: "#ec4899",
      radius: 18,
      shadow: "0 8px 24px rgba(190, 24, 93, 0.08)",
    },
    sunset: {
      name: "暖橘暮光",
      bg: "#1c1411",
      bgCard: "#241915",
      text: "#fff7ed",
      textMuted: "#c2a898",
      textDim: "#8f7566",
      border: "rgba(251, 146, 60, 0.16)",
      accent: "#f97316",
      radius: 14,
      shadow: "0 10px 28px rgba(0, 0, 0, 0.3)",
    },
  };

  const DEFAULT_CONFIG = {
    preset: "dark",
    bg: PRESETS.dark.bg,
    bgCard: PRESETS.dark.bgCard,
    accent: PRESETS.dark.accent,
    text: PRESETS.dark.text,
    radius: PRESETS.dark.radius,
  };

  function isLightHex(hex) {
    const clean = (hex || "").replace("#", "");
    if (clean.length !== 6) return false;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 155;
  }

  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_CONFIG };
      return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  function saveConfig(cfg) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch {
      // ignore quota errors
    }
  }

  function applyConfig(cfg) {
    const root = document.documentElement;
    const lightMode = isLightHex(cfg.bg);
    const basePreset = PRESETS[cfg.preset] || (lightMode ? PRESETS.light : PRESETS.dark);

    root.style.setProperty("--bg", cfg.bg);
    root.style.setProperty("--bg-card", cfg.bgCard);
    root.style.setProperty(
      "--bg-elevated",
      lightMode
        ? `color-mix(in srgb, ${cfg.bgCard} 96%, #ffffff)`
        : `color-mix(in srgb, ${cfg.bgCard} 88%, #ffffff)`
    );
    root.style.setProperty(
      "--bg-card-hover",
      lightMode
        ? `color-mix(in srgb, ${cfg.bgCard} 92%, ${cfg.accent})`
        : `color-mix(in srgb, ${cfg.bgCard} 86%, #ffffff)`
    );
    root.style.setProperty("--accent", cfg.accent);
    root.style.setProperty("--text", cfg.text);
    root.style.setProperty("--text-muted", basePreset.textMuted);
    root.style.setProperty("--text-dim", basePreset.textDim);
    root.style.setProperty("--border", basePreset.border);
    root.style.setProperty("--shadow", basePreset.shadow);
    root.style.setProperty("--radius", `${cfg.radius}px`);
    root.style.setProperty("--radius-sm", `${Math.max(6, Math.round(cfg.radius * 0.72))}px`);
  }

  function showToast(message, duration = 2600) {
    let container = document.getElementById("toastContainer");
    if (!container) {
      container = document.createElement("div");
      container.id = "toastContainer";
      container.className = "toast-container";
      document.body.appendChild(container);
    }
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    container.appendChild(toast);

    requestAnimationFrame(() => toast.classList.add("show"));
    setTimeout(() => {
      toast.classList.remove("show");
      setTimeout(() => toast.remove(), 220);
    }, duration);
  }


  function createModalShell(titleText) {
    const overlay = document.createElement("div");
    overlay.className = "mw-modal-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");

    const modal = document.createElement("div");
    modal.className = "mw-modal";

    const title = document.createElement("h3");
    title.className = "mw-modal-title";
    title.textContent = titleText || "提示";

    const body = document.createElement("div");
    body.className = "mw-modal-body";

    const actions = document.createElement("div");
    actions.className = "mw-modal-actions";

    modal.appendChild(title);
    modal.appendChild(body);
    modal.appendChild(actions);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    return { overlay, modal, body, actions };
  }

  function modalAlert(message, title = "提示") {
    return new Promise((resolve) => {
      const { overlay, body, actions } = createModalShell(title);
      const p = document.createElement("div");
      p.textContent = message;
      body.appendChild(p);

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "btn btn-primary";
      okBtn.textContent = "確定";
      const close = () => {
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        resolve();
      };
      const onKey = (e) => {
        if (e.key === "Escape" || e.key === "Enter") {
          e.preventDefault();
          close();
        }
      };
      okBtn.addEventListener("click", close);
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) close();
      });
      actions.appendChild(okBtn);
      document.addEventListener("keydown", onKey);
      okBtn.focus();
    });
  }

  function modalConfirm(message, opts = {}) {
    return new Promise((resolve) => {
      const { overlay, body, actions } = createModalShell(opts.title || "確認操作");
      const p = document.createElement("div");
      p.textContent = message;
      body.appendChild(p);

      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        } else if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        }
      };

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = opts.cancelText || "取消";
      cancelBtn.addEventListener("click", () => finish(false));

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = opts.danger ? "btn btn-danger" : "btn btn-primary";
      okBtn.textContent = opts.confirmText || "確定";
      okBtn.addEventListener("click", () => finish(true));

      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) finish(false);
      });
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      document.addEventListener("keydown", onKey);
      okBtn.focus();
    });
  }

  function modalPrompt(message, defaultValue = "", opts = {}) {
    return new Promise((resolve) => {
      const { overlay, body, actions } = createModalShell(opts.title || "輸入內容");
      const p = document.createElement("div");
      p.textContent = message;
      body.appendChild(p);

      const input = document.createElement("input");
      input.type = "text";
      input.className = "mw-modal-input";
      input.value = defaultValue || "";
      input.placeholder = opts.placeholder || "";
      body.appendChild(input);

      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        } else if (e.key === "Enter") {
          e.preventDefault();
          finish(input.value);
        }
      };

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = opts.cancelText || "取消";
      cancelBtn.addEventListener("click", () => finish(null));

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "btn btn-primary";
      okBtn.textContent = opts.confirmText || "確定";
      okBtn.addEventListener("click", () => finish(input.value));

      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) finish(null);
      });
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      document.addEventListener("keydown", onKey);
      setTimeout(() => {
        input.focus();
        input.select();
      }, 10);
    });
  }

  function modalCreateTag(opts = {}) {
    const parentTags = Array.isArray(opts.parentTags) ? opts.parentTags : [];
    return new Promise((resolve) => {
      const { overlay, body, actions } = createModalShell(opts.title || "建立新標籤");

      const nameLabel = document.createElement("label");
      nameLabel.className = "mw-modal-label";
      nameLabel.textContent = "標籤名稱";
      const nameInput = document.createElement("input");
      nameInput.type = "text";
      nameInput.className = "mw-modal-input";
      nameInput.value = opts.name || "";
      nameInput.placeholder = "例如：原神、芙寧娜、桌布...";
      nameLabel.appendChild(nameInput);
      body.appendChild(nameLabel);

      const typeLabel = document.createElement("div");
      typeLabel.className = "mw-modal-label";
      typeLabel.textContent = "請選擇標籤類型";
      const radioRow = document.createElement("div");
      radioRow.className = "mw-modal-radio-row";

      const parentChoice = document.createElement("button");
      parentChoice.type = "button";
      parentChoice.className = "mw-modal-radio-card active";
      parentChoice.textContent = "📁 父標籤";

      const childChoice = document.createElement("button");
      childChoice.type = "button";
      childChoice.className = "mw-modal-radio-card";
      childChoice.textContent = "↳ 子標籤";

      radioRow.appendChild(parentChoice);
      radioRow.appendChild(childChoice);
      typeLabel.appendChild(radioRow);
      body.appendChild(typeLabel);

      const parentWrap = document.createElement("div");
      parentWrap.className = "mw-modal-label";
      parentWrap.style.display = "none";
      parentWrap.textContent = "要加到哪個父標籤裡面？";

      const parentSelect = document.createElement("select");
      parentSelect.className = "mw-modal-select";
      parentTags.forEach((pt) => {
        const opt = document.createElement("option");
        opt.value = pt;
        opt.textContent = pt;
        parentSelect.appendChild(opt);
      });
      const newOpt = document.createElement("option");
      newOpt.value = "__new__";
      newOpt.textContent = "＋ 直接輸入新的父標籤名稱...";
      parentSelect.appendChild(newOpt);
      parentWrap.appendChild(parentSelect);

      const newParentInput = document.createElement("input");
      newParentInput.type = "text";
      newParentInput.className = "mw-modal-input";
      newParentInput.placeholder = "輸入新的父標籤名稱...";
      newParentInput.style.display = parentTags.length === 0 ? "block" : "none";
      if (parentTags.length === 0) parentSelect.value = "__new__";
      parentWrap.appendChild(newParentInput);
      body.appendChild(parentWrap);

      const errorText = document.createElement("div");
      errorText.style.color = "var(--danger, #ef4444)";
      errorText.style.fontSize = "0.8rem";
      errorText.style.display = "none";
      body.appendChild(errorText);

      let selectedType = "parent";
      const updateTypeUI = () => {
        parentChoice.classList.toggle("active", selectedType === "parent");
        childChoice.classList.toggle("active", selectedType === "child");
        parentWrap.style.display = selectedType === "child" ? "flex" : "none";
      };
      parentChoice.addEventListener("click", () => {
        selectedType = "parent";
        errorText.style.display = "none";
        updateTypeUI();
      });
      childChoice.addEventListener("click", () => {
        selectedType = "child";
        errorText.style.display = "none";
        updateTypeUI();
      });
      parentSelect.addEventListener("change", () => {
        newParentInput.style.display = parentSelect.value === "__new__" ? "block" : "none";
        if (parentSelect.value === "__new__") newParentInput.focus();
      });

      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        resolve(val);
      };
      const submit = () => {
        const name = nameInput.value.trim();
        if (!name) {
          errorText.textContent = "請輸入標籤名稱。";
          errorText.style.display = "block";
          nameInput.focus();
          return;
        }
        if (name.includes("/")) {
          errorText.textContent = "標籤名稱請勿包含斜線「/」。";
          errorText.style.display = "block";
          nameInput.focus();
          return;
        }
        let parent = "";
        if (selectedType === "child") {
          parent = parentSelect.value === "__new__" ? newParentInput.value.trim() : parentSelect.value;
          if (!parent) {
            errorText.textContent = "請選擇或輸入要加入的父標籤。";
            errorText.style.display = "block";
            return;
          }
          if (parent.toLowerCase() === name.toLowerCase()) {
            errorText.textContent = "子標籤不能將自己設為父標籤。";
            errorText.style.display = "block";
            return;
          }
        }
        finish({ name, type: selectedType, parent });
      };
      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        } else if (e.key === "Enter" && document.activeElement !== parentChoice && document.activeElement !== childChoice) {
          e.preventDefault();
          submit();
        }
      };

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = "取消";
      cancelBtn.addEventListener("click", () => finish(null));

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "btn btn-primary";
      okBtn.textContent = opts.confirmText || "建立標籤";
      okBtn.addEventListener("click", submit);

      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) finish(null);
      });
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      document.addEventListener("keydown", onKey);
      setTimeout(() => nameInput.focus(), 10);
    });
  }

  function modalUploadImage(tagName) {
    return new Promise((resolve) => {
      const { overlay, body, actions } = createModalShell(`設定「${tagName}」的封面照片`);
      let chosen = null;

      const zone = document.createElement("div");
      zone.className = "mw-paste-zone";
      const hint = document.createElement("div");
      hint.textContent = "可以直接按 Ctrl+V 貼上剪貼簿圖片，或選擇本機檔案";
      const preview = document.createElement("img");
      preview.style.display = "none";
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
      pickBtn.textContent = "📁 選擇檔案";

      btnRow.appendChild(pasteBtn);
      btnRow.appendChild(pickBtn);
      body.appendChild(zone);
      body.appendChild(btnRow);
      body.appendChild(fileInput);

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "btn btn-primary";
      okBtn.textContent = "儲存封面";
      okBtn.disabled = true;

      const setFile = (blob, filename) => {
        if (!blob) return;
        if (blob.size > 15 * 1024 * 1024) {
          hint.textContent = "圖片太大（上限 15 MB），請換一張。";
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || "");
          chosen = { filename: filename || "pasted.png", dataUrl };
          preview.src = dataUrl;
          preview.style.display = "block";
          hint.textContent = `已準備好：${chosen.filename}`;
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
            hint.textContent = "剪貼簿裡目前沒有圖片，請先複製圖片再按貼上。";
          } catch {
            hint.textContent = "瀏覽器限制直接讀取剪貼簿，請直接按 Ctrl+V 貼上圖片！";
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

      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        document.removeEventListener("paste", onPaste);
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        } else if (e.key === "Enter" && chosen) {
          e.preventDefault();
          finish(chosen);
        }
      };

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = "取消";
      cancelBtn.addEventListener("click", () => finish(null));
      okBtn.addEventListener("click", () => finish(chosen));

      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) finish(null);
      });
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      document.addEventListener("paste", onPaste);
      document.addEventListener("keydown", onKey);
    });
  }


  function modalChooseTag(name, matches) {
    return new Promise((resolve) => {
      const { overlay, body, actions } = createModalShell(`找到多個名為「${name}」的標籤`);
      const p = document.createElement("div");
      p.textContent = "請選擇要套用的角色標籤，或在其他父標籤下建立同名新標籤：";
      body.appendChild(p);

      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        document.removeEventListener("keydown", onKey);
        overlay.remove();
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          finish(null);
        }
      };

      const list = document.createElement("div");
      list.style.display = "flex";
      list.style.flexDirection = "column";
      list.style.gap = "8px";
      matches.forEach((m) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn";
        btn.style.justifyContent = "flex-start";
        btn.style.textAlign = "left";
        btn.textContent = m.parent ? `↳ ${m.name}（屬於「${m.parent}」）` : `📁 ${m.name}（父標籤）`;
        btn.addEventListener("click", () => finish({ action: "use", key: m.key }));
        list.appendChild(btn);
      });

      const createBtn = document.createElement("button");
      createBtn.type = "button";
      createBtn.className = "btn btn-primary";
      createBtn.textContent = `＋ 建立另一個名為「${name}」的標籤`;
      createBtn.addEventListener("click", () => finish({ action: "create" }));
      list.appendChild(createBtn);

      body.appendChild(list);

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = "取消";
      cancelBtn.addEventListener("click", () => finish(null));
      actions.appendChild(cancelBtn);

      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) finish(null);
      });
      document.addEventListener("keydown", onKey);
    });
  }

  function modalCropImage(opts = {}) {
    const imgSrc = opts.imgSrc || "";
    const label = opts.label || "封面";
    const filenameHint = opts.filenameHint || "cover.png";
    const aspectRatio = Number(opts.aspectRatio) > 0 ? Number(opts.aspectRatio) : (16 / 10);
    const ratioLabel = opts.ratioLabel || "16:10";

    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.className = "mw-modal-overlay";
      const modal = document.createElement("div");
      modal.className = "mw-modal";
      modal.style.width = "min(680px, 100%)";

      const title = document.createElement("h3");
      title.className = "mw-modal-title";
      title.textContent = `裁切「${label}」封面（鎖定 ${ratioLabel} 顯示區）`;

      const hint = document.createElement("div");
      hint.style.fontSize = "0.8rem";
      hint.style.color = "var(--text-muted)";
      hint.textContent = `框框已鎖定為實際顯示區域比例 ${ratioLabel}。拖曳框內可移動位置，拖曳四角可等比例縮放。`;

      const stageWrap = document.createElement("div");
      stageWrap.style.textAlign = "center";
      const stage = document.createElement("div");
      stage.className = "mw-crop-stage";
      const canvas = document.createElement("canvas");
      canvas.style.maxWidth = "100%";
      canvas.style.touchAction = "none";
      stage.appendChild(canvas);
      stageWrap.appendChild(stage);

      const sizeInfo = document.createElement("div");
      sizeInfo.style.fontSize = "0.78rem";
      sizeInfo.style.color = "var(--text-dim)";
      sizeInfo.style.textAlign = "center";
      sizeInfo.textContent = "載入圖片中...";

      const actions = document.createElement("div");
      actions.className = "mw-modal-actions";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = "取消";
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "btn";
      resetBtn.textContent = "重設最大顯示區";
      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "btn btn-primary";
      okBtn.textContent = "確認裁切並設為封面";
      okBtn.disabled = true;
      actions.appendChild(cancelBtn);
      actions.appendChild(resetBtn);
      actions.appendChild(okBtn);

      modal.appendChild(title);
      modal.appendChild(hint);
      modal.appendChild(stageWrap);
      modal.appendChild(sizeInfo);
      modal.appendChild(actions);
      overlay.appendChild(modal);
      document.body.appendChild(overlay);

      const img = new Image();
      img.crossOrigin = "anonymous";
      let natW = 1, natH = 1, dispW = 1, dispH = 1;
      let crop = { x: 0, y: 0, w: 1, h: 1 };
      let dragMode = null;
      let startPt = null;
      let startCrop = null;

      const makeMaxCrop = () => {
        let w = dispW;
        let h = w / aspectRatio;
        if (h > dispH) {
          h = dispH;
          w = h * aspectRatio;
        }
        return {
          x: (dispW - w) / 2,
          y: (dispH - h) / 2,
          w,
          h,
        };
      };

      const clampRatioBox = (x, y, w, h) => {
        const minW = Math.min(dispW, Math.max(24, 24 * aspectRatio));
        const minH = minW / aspectRatio;
        let cw = Math.max(minW, w);
        let ch = cw / aspectRatio;
        if (ch < minH) {
          ch = minH;
          cw = ch * aspectRatio;
        }
        if (cw > dispW) {
          cw = dispW;
          ch = cw / aspectRatio;
        }
        if (ch > dispH) {
          ch = dispH;
          cw = ch * aspectRatio;
        }
        const cx = Math.max(0, Math.min(dispW - cw, x));
        const cy = Math.max(0, Math.min(dispH - ch, y));
        return { x: cx, y: cy, w: cw, h: ch };
      };

      const draw = () => {
        const ctx = canvas.getContext("2d");
        ctx.clearRect(0, 0, dispW, dispH);
        ctx.drawImage(img, 0, 0, dispW, dispH);
        ctx.fillStyle = "rgba(0,0,0,0.56)";
        ctx.fillRect(0, 0, dispW, dispH);
        ctx.save();
        ctx.beginPath();
        ctx.rect(crop.x, crop.y, crop.w, crop.h);
        ctx.clip();
        ctx.drawImage(img, 0, 0, dispW, dispH);
        ctx.restore();
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2;
        ctx.strokeRect(crop.x, crop.y, crop.w, crop.h);
        const hs = 8;
        ctx.fillStyle = "#ffffff";
        [
          [crop.x, crop.y],
          [crop.x + crop.w, crop.y],
          [crop.x, crop.y + crop.h],
          [crop.x + crop.w, crop.y + crop.h],
        ].forEach(([cx, cy]) => {
          ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
        });
        const rw = Math.round((crop.w / dispW) * natW);
        const rh = Math.round((crop.h / dispH) * natH);
        sizeInfo.textContent = `裁切尺寸：${rw} × ${rh} px（比例 ${ratioLabel}）`;
      };

      const getPt = (e) => {
        const r = canvas.getBoundingClientRect();
        const cx = e.touches ? e.touches[0].clientX : e.clientX;
        const cy = e.touches ? e.touches[0].clientY : e.clientY;
        return {
          x: Math.max(0, Math.min(dispW, ((cx - r.left) / r.width) * dispW)),
          y: Math.max(0, Math.min(dispH, ((cy - r.top) / r.height) * dispH)),
        };
      };

      const hitTest = (pt) => {
        const tol = 14;
        const corners = [
          ["nw", crop.x, crop.y],
          ["ne", crop.x + crop.w, crop.y],
          ["sw", crop.x, crop.y + crop.h],
          ["se", crop.x + crop.w, crop.y + crop.h],
        ];
        for (const [m, x, y] of corners) {
          if (Math.abs(pt.x - x) <= tol && Math.abs(pt.y - y) <= tol) return m;
        }
        if (pt.x >= crop.x && pt.x <= crop.x + crop.w && pt.y >= crop.y && pt.y <= crop.y + crop.h) {
          return "move";
        }
        return "recenter";
      };

      const onDown = (e) => {
        e.preventDefault();
        const pt = getPt(e);
        dragMode = hitTest(pt);
        startPt = pt;
        startCrop = { ...crop };
        if (dragMode === "recenter") {
          crop = clampRatioBox(pt.x - crop.w / 2, pt.y - crop.h / 2, crop.w, crop.h);
          dragMode = "move";
          startCrop = { ...crop };
          draw();
        }
      };

      const onMove = (e) => {
        if (!dragMode) return;
        e.preventDefault();
        const pt = getPt(e);
        const dx = pt.x - startPt.x;
        const dy = pt.y - startPt.y;
        const minW = Math.min(dispW, Math.max(24, 24 * aspectRatio));
        if (dragMode === "move") {
          crop.x = Math.max(0, Math.min(dispW - startCrop.w, startCrop.x + dx));
          crop.y = Math.max(0, Math.min(dispH - startCrop.h, startCrop.y + dy));
        } else {
          // 依對角固定點進行等比例縮放
          let anchorX = startCrop.x;
          let anchorY = startCrop.y;
          let dirX = 1;
          let dirY = 1;
          if (dragMode === "nw") { anchorX = startCrop.x + startCrop.w; anchorY = startCrop.y + startCrop.h; dirX = -1; dirY = -1; }
          if (dragMode === "ne") { anchorX = startCrop.x; anchorY = startCrop.y + startCrop.h; dirX = 1; dirY = -1; }
          if (dragMode === "sw") { anchorX = startCrop.x + startCrop.w; anchorY = startCrop.y; dirX = -1; dirY = 1; }
          if (dragMode === "se") { anchorX = startCrop.x; anchorY = startCrop.y; dirX = 1; dirY = 1; }

          const rawW = (pt.x - anchorX) * dirX;
          const rawH = (pt.y - anchorY) * dirY;
          let w = Math.max(rawW, rawH * aspectRatio, minW);
          let h = w / aspectRatio;

          const maxW = dirX > 0 ? (dispW - anchorX) : anchorX;
          const maxH = dirY > 0 ? (dispH - anchorY) : anchorY;
          if (w > maxW) { w = maxW; h = w / aspectRatio; }
          if (h > maxH) { h = maxH; w = h * aspectRatio; }

          const x = dirX > 0 ? anchorX : (anchorX - w);
          const y = dirY > 0 ? anchorY : (anchorY - h);
          crop = clampRatioBox(x, y, w, h);
        }
        draw();
      };

      const onUp = () => { dragMode = null; };

      const cleanup = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.removeEventListener("touchmove", onMove);
        window.removeEventListener("touchend", onUp);
      };

      const finish = (val) => {
        cleanup();
        overlay.remove();
        resolve(val);
      };

      cancelBtn.addEventListener("click", () => finish(null));
      overlay.addEventListener("click", (e) => { if (e.target === overlay) finish(null); });
      canvas.addEventListener("mousedown", onDown);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      canvas.addEventListener("touchstart", onDown, { passive: false });
      window.addEventListener("touchmove", onMove, { passive: false });
      window.addEventListener("touchend", onUp);

      resetBtn.addEventListener("click", () => {
        crop = makeMaxCrop();
        draw();
      });

      okBtn.addEventListener("click", () => {
        const sx = Math.round((crop.x / dispW) * natW);
        const sy = Math.round((crop.y / dispH) * natH);
        const sw = Math.max(1, Math.round((crop.w / dispW) * natW));
        const sh = Math.max(1, Math.round((crop.h / dispH) * natH));
        const out = document.createElement("canvas");
        out.width = sw;
        out.height = sh;
        const octx = out.getContext("2d");
        octx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        const dataUrl = out.toDataURL("image/png");
        finish({ dataUrl, filename: filenameHint, width: sw, height: sh });
      });

      img.onload = () => {
        natW = img.naturalWidth || 1;
        natH = img.naturalHeight || 1;
        const maxW = 600;
        const maxH = 420;
        const scale = Math.min(maxW / natW, maxH / natH, 1);
        dispW = Math.max(80, Math.round(natW * scale));
        dispH = Math.max(80, Math.round(natH * scale));
        canvas.width = dispW;
        canvas.height = dispH;
        crop = makeMaxCrop();
        okBtn.disabled = false;
        draw();
      };
      img.onerror = () => {
        sizeInfo.textContent = "載入圖片失敗";
      };
      img.src = imgSrc;
    });
  }

  window.MyWeb = {
    _backHandler: null,
    setBackHandler(fn) { this._backHandler = typeof fn === 'function' ? fn : null; },
    modalCropImage,
    PRESETS,
    DEFAULT_CONFIG,
    loadConfig,
    saveConfig,
    applyConfig,
    showToast,
    modalAlert,
    modalConfirm,
    modalPrompt,
    modalCreateTag,
    modalUploadImage,
    modalChooseTag,
  };

  // 頁面載入立即套用主題，避免閃爍
  applyConfig(loadConfig());

  // 記住頁面捲動位置（重新整理保留，關閉分頁自動清除）
  (function initScrollMemory() {
    try {
      if ("scrollRestoration" in history) {
        history.scrollRestoration = "manual";
      }
      const key = `myweb_scroll:${location.pathname}`;
      const savedRaw = sessionStorage.getItem(key);
      const savedY = savedRaw !== null ? Number(savedRaw) : NaN;
      let restoring = Number.isFinite(savedY) && savedY > 0;
      let saveTimer = null;

      const savePos = () => {
        if (restoring) return;
        try {
          sessionStorage.setItem(key, String(Math.round(window.scrollY || 0)));
        } catch {}
      };

      window.addEventListener("scroll", () => {
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(savePos, 80);
      }, { passive: true });
      window.addEventListener("pagehide", savePos);
      window.addEventListener("beforeunload", savePos);

      const navEntry = (performance && performance.getEntriesByType)
        ? performance.getEntriesByType("navigation")[0]
        : null;
      const navType = navEntry ? navEntry.type : "";
      const shouldRestore = restoring && (navType === "reload" || navType === "back_forward");
      restoring = shouldRestore;

      if (shouldRestore) {
        let userInteracted = false;
        let timers = [];

        const cancelRestore = () => {
          if (userInteracted) return;
          userInteracted = true;
          restoring = false;
          timers.forEach((id) => clearTimeout(id));
          timers = [];
          window.removeEventListener("wheel", cancelRestore);
          window.removeEventListener("touchstart", cancelRestore);
          window.removeEventListener("pointerdown", cancelRestore);
          window.removeEventListener("keydown", onKeyCancel);
        };

        const onKeyCancel = (e) => {
          if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) {
            cancelRestore();
          }
        };

        const tryRestore = () => {
          if (userInteracted) return;
          const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
          const targetY = Math.min(savedY, maxScroll);
          if (Math.abs((window.scrollY || 0) - targetY) > 2) {
            window.scrollTo(0, targetY);
          }
          // 若頁面高度已經足夠且已到達目標位置，提前結束還原
          if (maxScroll >= savedY - 2 && Math.abs((window.scrollY || 0) - savedY) <= 2) {
            cancelRestore();
          }
        };

        window.addEventListener("wheel", cancelRestore, { passive: true, once: true });
        window.addEventListener("touchstart", cancelRestore, { passive: true, once: true });
        window.addEventListener("pointerdown", cancelRestore, { passive: true, once: true });
        window.addEventListener("keydown", onKeyCancel, { passive: true });

        document.addEventListener("DOMContentLoaded", () => {
          tryRestore();
          if (userInteracted) return;
          timers.push(setTimeout(tryRestore, 150));
          timers.push(setTimeout(tryRestore, 450));
          timers.push(setTimeout(() => {
            tryRestore();
            cancelRestore();
          }, 900));
        });
      }
    } catch {}
  })();

  // 自動在所有子頁面頂部列加入「← 上一頁」按鈕（首頁除外）
  (function initBackButton() {
    document.addEventListener("DOMContentLoaded", () => {
      try {
        const path = String(location.pathname || "").toLowerCase();
        if (path.endsWith("/index/index.html") || path.endsWith("/index.html")) return;
        if (document.getElementById("mwBackPrevBtn")) return;

        const actions = document.querySelector(".topbar-actions");
        const brandWrap = document.querySelector(".brand-wrap");
        const container = actions || brandWrap;
        if (!container) return;

        const btn = document.createElement("button");
        btn.id = "mwBackPrevBtn";
        btn.type = "button";
        btn.className = actions ? "btn btn-sm" : "back-link";
        btn.textContent = "← 上一頁";
        btn.style.cursor = "pointer";
        btn.title = "返回上一頁";
        btn.addEventListener("click", () => {
          if (window.MyWeb && typeof window.MyWeb._backHandler === "function") {
            try {
              if (window.MyWeb._backHandler() === true) return;
            } catch {}
          }
          const sameOriginRef = document.referrer && (() => {
            try { return new URL(document.referrer).origin === location.origin; } catch { return false; }
          })();
          if (sameOriginRef && window.history.length > 1) {
            window.history.back();
          } else {
            window.location.href = "../index/index.html";
          }
        });

        const homeLink = container.querySelector('a[href*="index.html"]');
        if (homeLink && homeLink.parentElement === container) {
          container.insertBefore(btn, homeLink);
        } else if (actions) {
          actions.insertBefore(btn, actions.firstChild);
        } else {
          container.insertBefore(btn, container.firstChild);
        }
      } catch {}
    });
  })();
})();
