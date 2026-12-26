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

  window.MyWeb = {
    PRESETS,
    DEFAULT_CONFIG,
    loadConfig,
    saveConfig,
    applyConfig,
    showToast,
  };

  // 頁面載入立即套用主題，避免閃爍
  applyConfig(loadConfig());
})();
