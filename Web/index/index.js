/* =========================================================
   首頁互動邏輯 (index.js)
   自動渲染卡片狀態（開發完畢不顯示／正在開發顯示／待開發顯示），
   支援分類或狀態篩選與關鍵字搜尋。
   ========================================================= */

(function () {
  const STATUS_MAP = {
    done: { label: "", cls: "", visible: false },
    "in-progress": { label: "正在開發", cls: "badge-warn", visible: true },
    todo: { label: "待開發", cls: "badge-muted", visible: true },
  };

  function renderStatusBadges(cards) {
    cards.forEach((card) => {
      const status = card.dataset.status || "todo";
      const badge = card.querySelector(".status-badge");
      if (!badge) return;

      const meta = STATUS_MAP[status] || STATUS_MAP.todo;
      badge.className = "badge status-badge";

      if (!meta.visible) {
        badge.textContent = "";
        badge.style.display = "none";
      } else {
        badge.textContent = meta.label;
        badge.classList.add(meta.cls);
        badge.style.display = "";
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    const pills = Array.from(document.querySelectorAll("#filterPills .pill"));
    const searchInput = document.getElementById("moduleSearch");
    const cards = Array.from(document.querySelectorAll(".module-card"));
    const sections = Array.from(document.querySelectorAll(".section-block"));

    renderStatusBadges(cards);

    let activeFilter = "all";

    function applyFilter() {
      const q = (searchInput?.value || "").trim().toLowerCase();

      cards.forEach((card) => {
        const category = card.dataset.category || "";
        const status = card.dataset.status || "todo";
        const text = (
          card.textContent + " " + (card.dataset.keywords || "")
        ).toLowerCase();

        const matchFilter =
          activeFilter === "all" ||
          category === activeFilter ||
          status === activeFilter;
        const matchQuery = !q || text.includes(q);
        card.classList.toggle("hidden", !(matchFilter && matchQuery));
      });

      sections.forEach((section) => {
        const hasVisible = section.querySelectorAll(".module-card:not(.hidden)").length > 0;
        section.classList.toggle("hidden", !hasVisible);
      });
    }

    pills.forEach((pill) => {
      pill.addEventListener("click", () => {
        pills.forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        activeFilter = pill.dataset.filter || "all";
        applyFilter();
      });
    });

    if (searchInput) {
      searchInput.addEventListener("input", applyFilter);
    }

    document.querySelectorAll("[data-toast]").forEach((el) => {
      el.addEventListener("click", () => {
        const msg = el.getAttribute("data-toast");
        if (msg && window.MyWeb?.showToast) {
          window.MyWeb.showToast(msg);
        }
      });
    });
  });
})();
