/* =========================================================
   首頁互動邏輯 (index.js)
   支援分類篩選、關鍵字搜尋與未完成模組提示
   ========================================================= */

(function () {
  document.addEventListener("DOMContentLoaded", () => {
    const pills = Array.from(document.querySelectorAll("#filterPills .pill"));
    const searchInput = document.getElementById("moduleSearch");
    const cards = Array.from(document.querySelectorAll(".module-card"));
    const sections = Array.from(document.querySelectorAll(".section-block"));

    let activeFilter = "all";

    function applyFilter() {
      const q = (searchInput?.value || "").trim().toLowerCase();

      cards.forEach((card) => {
        const category = card.dataset.category || "";
        const text = (
          card.textContent + " " + (card.dataset.keywords || "")
        ).toLowerCase();

        const matchCategory = activeFilter === "all" || category === activeFilter;
        const matchQuery = !q || text.includes(q);
        card.classList.toggle("hidden", !(matchCategory && matchQuery));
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
