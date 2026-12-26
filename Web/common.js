/* =========================================================
   MyWeb 共用腳本 (common.js)
   處理深淺色主題切換與 Toast 提示
   ========================================================= */

(function () {
  const THEME_KEY = "myweb_theme";

  function applyTheme(theme) {
    const resolved = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", resolved);
    const btn = document.getElementById("themeToggle");
    if (btn) {
      btn.textContent = resolved === "light" ? "🌙 深色" : "☀️ 淺色";
      btn.setAttribute("aria-label", resolved === "light" ? "切換至深色模式" : "切換至淺色模式");
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "dark";
    applyTheme(saved);
    const btn = document.getElementById("themeToggle");
    if (btn) {
      btn.addEventListener("click", () => {
        const next = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
        localStorage.setItem(THEME_KEY, next);
        applyTheme(next);
      });
    }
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
    applyTheme,
    showToast,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initTheme);
  } else {
    initTheme();
  }
})();
