/* =========================================================
   設定頁面互動邏輯 (settings.js)
   綁定主題預設、色票與圓角滑桿，即時預覽並同步至 localStorage
   ========================================================= */

(function () {
  document.addEventListener("DOMContentLoaded", () => {
    const api = window.MyWeb;
    if (!api) return;

    const presetGrid = document.getElementById("presetGrid");
    const bgInput = document.getElementById("cfgBg");
    const cardInput = document.getElementById("cfgCard");
    const accentInput = document.getElementById("cfgAccent");
    const textInput = document.getElementById("cfgText");
    const radiusInput = document.getElementById("cfgRadius");
    const radiusVal = document.getElementById("cfgRadiusVal");
    const resetBtn = document.getElementById("resetThemeBtn");
    const saveNoticeBtn = document.getElementById("saveNoticeBtn");

    let current = api.loadConfig();

    // 建立快速主題按鈕
    Object.entries(api.PRESETS).forEach(([key, p]) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-btn";
      btn.dataset.preset = key;
      btn.innerHTML = `
        <span class="preset-swatch" style="background: linear-gradient(135deg, ${p.bg} 50%, ${p.accent} 50%);"></span>
        <span>${p.name}</span>
      `;
      btn.addEventListener("click", () => {
        current = {
          preset: key,
          bg: p.bg,
          bgCard: p.bgCard,
          accent: p.accent,
          text: p.text,
          radius: p.radius,
        };
        updateAll();
      });
      presetGrid.appendChild(btn);
    });

    function syncUI() {
      bgInput.value = current.bg;
      cardInput.value = current.bgCard;
      accentInput.value = current.accent;
      textInput.value = current.text;
      radiusInput.value = String(current.radius);
      radiusVal.textContent = `${current.radius}px`;

      presetGrid.querySelectorAll(".preset-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.preset === current.preset);
      });
    }

    function updateAll() {
      api.saveConfig(current);
      api.applyConfig(current);
      syncUI();
    }

    [
      [bgInput, "bg"],
      [cardInput, "bgCard"],
      [accentInput, "accent"],
      [textInput, "text"],
    ].forEach(([input, key]) => {
      input.addEventListener("input", () => {
        current = { ...current, preset: "custom", [key]: input.value };
        updateAll();
      });
    });

    radiusInput.addEventListener("input", () => {
      current = { ...current, radius: Number(radiusInput.value) };
      updateAll();
    });

    resetBtn.addEventListener("click", () => {
      current = { ...api.DEFAULT_CONFIG };
      updateAll();
      api.showToast("已重設為預設主題");
    });

    saveNoticeBtn.addEventListener("click", () => {
      api.saveConfig(current);
      api.applyConfig(current);
      api.showToast("主題設定已儲存，所有頁面將自動套用");
    });

    syncUI();
  });
})();
