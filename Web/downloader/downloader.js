/* =========================================================
   媒體下載頁互動邏輯 (downloader.js)
   串接 Code/server.py 的 /api/twitter/* API 與追蹤清單匯入
   ========================================================= */

(function () {
  document.addEventListener("DOMContentLoaded", () => {
    const tabBtns = Array.from(document.querySelectorAll(".tab-btn"));
    const panels = {
      twitter: document.getElementById("panel-twitter"),
      ig: document.getElementById("panel-ig"),
      douyin: document.getElementById("panel-douyin"),
    };

    const serverWarning = document.getElementById("serverWarning");
    const envGalleryDl = document.getElementById("envGalleryDl");
    const envCookie = document.getElementById("envCookie");
    const envOutputDir = document.getElementById("envOutputDir");

    const form = document.getElementById("twitterForm");
    const targetInput = document.getElementById("targetInput");
    const dateRangeFields = document.getElementById("dateRangeFields");
    const dateFrom = document.getElementById("dateFrom");
    const dateTo = document.getElementById("dateTo");
    const sleepEnabled = document.getElementById("sleepEnabled");
    const startBtn = document.getElementById("startBtn");
    const cancelBtn = document.getElementById("cancelBtn");

    const jobBadge = document.getElementById("jobBadge");
    const jobMeta = document.getElementById("jobMeta");
    const logConsole = document.getElementById("logConsole");
    const dlFilesCount = document.getElementById("dlFilesCount");
    const dlFilesList = document.getElementById("dlFilesList");

    // 帳號清單相關元素
    const accountCountBadge = document.getElementById("accountCountBadge");
    const clearAccountsBtn = document.getElementById("clearAccountsBtn");
    const importListForm = document.getElementById("importListForm");
    const listUrlInput = document.getElementById("listUrlInput");
    const importListBtn = document.getElementById("importListBtn");
    const manualAddForm = document.getElementById("manualAddForm");
    const manualHandlesInput = document.getElementById("manualHandlesInput");
    const accountSearch = document.getElementById("accountSearch");
    const accountsGrid = document.getElementById("accountsGrid");

    let pollTimer = null;
    let cachedAccounts = [];
    let isJobRunning = false;
    let activeHandle = "";
    let lastRenderedFilesKey = "";

    // 平台分頁切換
    tabBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.tab;
        tabBtns.forEach((b) => b.classList.toggle("active", b === btn));
        Object.entries(panels).forEach(([k, el]) => {
          el.classList.toggle("hidden", k !== key);
        });
      });
    });

    // 下載模式切換
    document.querySelectorAll('input[name="dlMode"]').forEach((radio) => {
      radio.addEventListener("change", () => {
        const isRange = document.querySelector('input[name="dlMode"]:checked')?.value === "range";
        dateRangeFields.classList.toggle("hidden", !isRange);
      });
    });

    function setBadge(el, text, cls) {
      el.className = `badge ${cls}`;
      el.textContent = text;
    }

    async function startDownload(target) {
      const clean = (target || "").trim();
      if (!clean) return;

      const isRange = document.querySelector('input[name="dlMode"]:checked')?.value === "range";
      const payload = {
        target: clean,
        date_from: isRange ? dateFrom.value : "",
        date_to: isRange ? dateTo.value : "",
        sleep_enabled: sleepEnabled.checked,
      };

      try {
        const res = await fetch("/api/twitter/download", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || data.message || "啟動失敗");
          return;
        }
        window.MyWeb?.showToast(`已開始下載 @${clean.replace(/^@/, "")}`);
        await fetchStatus();
        fetchAccounts();
      } catch {
        window.MyWeb?.showToast("無法連線至後端，請確認已啟動 python Code/server.py");
      }
    }

    async function fetchStatus() {
      try {
        const res = await fetch("/api/twitter/status", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        serverWarning.classList.add("hidden");

        const env = data.env || {};
        setBadge(
          envGalleryDl,
          env.gallery_dl_installed ? "已安裝" : "未偵測到",
          env.gallery_dl_installed ? "badge-green" : "badge-danger"
        );
        setBadge(
          envCookie,
          env.cookie_exists ? "已就緒" : "未找到（僅能抓公開）",
          env.cookie_exists ? "badge-green" : "badge-warn"
        );
        if (env.output_dir) {
          envOutputDir.textContent = env.output_dir;
        }

        const job = data.job || {};
        const prevRunning = isJobRunning;
        const prevHandle = activeHandle;
        isJobRunning = Boolean(job.running);
        activeHandle = String(job.active_handle || "").trim().toLowerCase();

        startBtn.disabled = isJobRunning;
        cancelBtn.disabled = !isJobRunning;

        if (prevRunning !== isJobRunning || prevHandle !== activeHandle) {
          renderAccounts();
        }

        const files = Array.isArray(job.downloaded_files) ? job.downloaded_files : [];
        const filesKey = `${files.length}:${files[0]?.path || ""}`;
        if (filesKey !== lastRenderedFilesKey) {
          lastRenderedFilesKey = filesKey;
          dlFilesCount.textContent = `${files.length} 筆`;
          if (files.length === 0) {
            dlFilesList.innerHTML = '<div class="dl-files-empty">尚未偵測到新下載的圖片或影片</div>';
          } else {
            dlFilesList.innerHTML = "";
            files.forEach((f) => {
              const a = document.createElement("a");
              a.className = "dl-file-link";
              a.href = `/api/album/media?path=${encodeURIComponent(f.path)}`;
              a.target = "_blank";
              a.rel = "noopener noreferrer";

              const nameSpan = document.createElement("span");
              nameSpan.className = "dl-file-name";
              nameSpan.textContent = `${f.type === "video" ? "🎬" : "🖼️"} ${f.name}`;

              const metaSpan = document.createElement("span");
              metaSpan.className = "dl-file-meta";
              metaSpan.textContent = f.time || "";

              a.appendChild(nameSpan);
              a.appendChild(metaSpan);
              dlFilesList.appendChild(a);
            });
          }
        }

        if (job.running) {
          setBadge(jobBadge, "下載中", "badge-blue");
          jobMeta.textContent = `目標：${job.target}`;
        } else if (job.cancelled) {
          setBadge(jobBadge, "已取消", "badge-warn");
          jobMeta.textContent = `目標：${job.target || "-"}`;
        } else if (job.return_code === 0) {
          setBadge(jobBadge, "已完成", "badge-green");
          jobMeta.textContent = `上次目標：${job.target || "-"}`;
        } else if (job.return_code !== null && job.return_code !== undefined) {
          setBadge(jobBadge, "失敗", "badge-danger");
          jobMeta.textContent = `結束代碼：${job.return_code}`;
        } else {
          setBadge(jobBadge, "待命中", "badge-muted");
          jobMeta.textContent = "尚無執行中的任務。";
        }

        if (Array.isArray(job.logs) && job.logs.length > 0) {
          const atBottom =
            logConsole.scrollHeight - logConsole.scrollTop - logConsole.clientHeight < 40;
          logConsole.textContent = job.logs.join("\n");
          if (atBottom || job.running) {
            logConsole.scrollTop = logConsole.scrollHeight;
          }
        }
      } catch {
        serverWarning.classList.remove("hidden");
        setBadge(envGalleryDl, "未連線", "badge-muted");
        setBadge(envCookie, "未連線", "badge-muted");
      }
    }

    function renderAccounts() {
      const q = (accountSearch.value || "").trim().toLowerCase().replace(/^@/, "");
      const filtered = cachedAccounts.filter((item) => {
        const h = String(item.handle || "").toLowerCase();
        const dn = String(item.display_name || "").toLowerCase();
        const s = String(item.source || "").toLowerCase();
        return !q || h.includes(q) || dn.includes(q) || s.includes(q);
      });

      // 排序規則：1) 正在下載中的帳號放最前面  2) 依下載過的順序（最新下載在前）  3) 其餘保持原順序
      filtered.sort((a, b) => {
        const ah = String(a.handle || "").toLowerCase();
        const bh = String(b.handle || "").toLowerCase();
        const aActive = isJobRunning && activeHandle && ah === activeHandle ? 1 : 0;
        const bActive = isJobRunning && activeHandle && bh === activeHandle ? 1 : 0;
        if (aActive !== bActive) return bActive - aActive;

        const at = Number(a.last_downloaded_at || 0);
        const bt = Number(b.last_downloaded_at || 0);
        if (at !== bt) return bt - at;
        return 0;
      });

      accountCountBadge.textContent = `${cachedAccounts.length} 個帳號`;

      if (filtered.length === 0) {
        accountsGrid.innerHTML = `<div class="accounts-empty">${
          cachedAccounts.length === 0
            ? "目前尚未加入任何帳號。請貼上 Twitter 追蹤清單網址匯入，或手動新增。"
            : "找不到符合篩選條件的帳號。"
        }</div>`;
        return;
      }

      accountsGrid.innerHTML = "";
      filtered.forEach((item) => {
        const handle = String(item.handle || "");
        const displayName = String(item.display_name || "").trim();
        const avatarUrl = String(item.avatar || "").trim();

        const isDownloading = isJobRunning && activeHandle && handle.toLowerCase() === activeHandle;
        const card = document.createElement("div");
        card.className = `account-item${isDownloading ? " is-downloading" : ""}`;

        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "account-remove";
        removeBtn.title = "從清單移除";
        removeBtn.textContent = "×";
        removeBtn.addEventListener("click", () => removeAccount(handle));

        const profile = document.createElement("div");
        profile.className = "account-profile";

        if (avatarUrl) {
          const img = document.createElement("img");
          img.className = "account-avatar";
          img.src = avatarUrl;
          img.alt = `@${handle}`;
          img.loading = "lazy";
          img.referrerPolicy = "no-referrer";
          img.addEventListener("error", () => {
            const fallback = document.createElement("div");
            fallback.className = "account-avatar";
            fallback.textContent = (handle[0] || "@").toUpperCase();
            img.replaceWith(fallback);
          });
          profile.appendChild(img);
        } else {
          const fallback = document.createElement("div");
          fallback.className = "account-avatar";
          fallback.textContent = (handle[0] || "@").toUpperCase();
          profile.appendChild(fallback);
        }

        const identity = document.createElement("div");
        identity.className = "account-identity";

        const nameLink = document.createElement("a");
        nameLink.className = "account-display-name";
        nameLink.href = `https://x.com/${encodeURIComponent(handle)}`;
        nameLink.target = "_blank";
        nameLink.rel = "noopener noreferrer";
        nameLink.textContent = displayName || `@${handle}`;

        const handleLink = document.createElement("a");
        handleLink.className = "account-handle";
        handleLink.href = `https://x.com/${encodeURIComponent(handle)}`;
        handleLink.target = "_blank";
        handleLink.rel = "noopener noreferrer";
        handleLink.textContent = `@${handle}`;

        identity.appendChild(nameLink);
        identity.appendChild(handleLink);

        profile.appendChild(identity);

        const src = document.createElement("div");
        src.className = "account-source";
        if (isDownloading) {
          src.innerHTML = '<span class="account-dl-badge"><span class="account-dl-dot"></span>正在下載中</span>';
        } else if (item.last_downloaded_text) {
          src.textContent = `上次下載：${item.last_downloaded_text}`;
        } else {
          src.textContent = item.source ? `來源：${item.source}` : "";
        }

        const actions = document.createElement("div");
        actions.className = "account-actions";

        const fillBtn = document.createElement("button");
        fillBtn.type = "button";
        fillBtn.className = "btn";
        fillBtn.textContent = "填入";
        fillBtn.addEventListener("click", () => {
          targetInput.value = `@${handle}`;
          window.scrollTo({ top: 0, behavior: "smooth" });
          targetInput.focus();
        });

        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "btn btn-primary";
        dlBtn.textContent = isDownloading ? "下載中..." : "下載";
        dlBtn.disabled = isDownloading;
        dlBtn.addEventListener("click", () => {
          targetInput.value = `@${handle}`;
          startDownload(`@${handle}`);
        });

        actions.appendChild(fillBtn);
        actions.appendChild(dlBtn);

        card.appendChild(removeBtn);
        card.appendChild(profile);
        card.appendChild(src);
        card.appendChild(actions);
        accountsGrid.appendChild(card);
      });
    }

    async function fetchAccounts() {
      try {
        const res = await fetch("/api/twitter/accounts", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        cachedAccounts = Array.isArray(data.accounts) ? data.accounts : [];
        renderAccounts();
      } catch {
        // ignore when offline
      }
    }

    async function removeAccount(handle) {
      try {
        const res = await fetch("/api/twitter/accounts/remove", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ handle }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          cachedAccounts = data.accounts || [];
          renderAccounts();
          window.MyWeb?.showToast(`已移除 @${handle}`);
        }
      } catch {
        window.MyWeb?.showToast("移除失敗");
      }
    }

    importListForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const listUrl = listUrlInput.value.trim();
      if (!listUrl) return;

      importListBtn.disabled = true;
      const oldText = importListBtn.textContent;
      importListBtn.textContent = "匯入中...";

      try {
        const res = await fetch("/api/twitter/list/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ list_url: listUrl }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || "匯入失敗", 4800);
          fetchStatus();
          return;
        }
        cachedAccounts = data.accounts || [];
        renderAccounts();
        listUrlInput.value = "";
        window.MyWeb?.showToast(`已掃描 ${data.scanned_handles} 個帳號（新增 ${data.added_count}／更新 ${data.updated_count || 0}）`);
        fetchStatus();
      } catch {
        window.MyWeb?.showToast("無法連線至後端，請確認已啟動 python Code/server.py");
      } finally {
        importListBtn.disabled = false;
        importListBtn.textContent = oldText;
      }
    });

    manualAddForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const handles = manualHandlesInput.value.trim();
      if (!handles) return;

      try {
        const res = await fetch("/api/twitter/accounts/add", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ handles }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          window.MyWeb?.showToast(data.error || "新增失敗");
          return;
        }
        cachedAccounts = data.accounts || [];
        renderAccounts();
        manualHandlesInput.value = "";
        window.MyWeb?.showToast(`已新增 ${data.added_count} 個帳號`);
      } catch {
        window.MyWeb?.showToast("無法連線至後端");
      }
    });

    clearAccountsBtn.addEventListener("click", async () => {
      if (cachedAccounts.length === 0) return;
      if (!confirm(`確定要清空全部 ${cachedAccounts.length} 個帳號嗎？`)) return;
      try {
        const res = await fetch("/api/twitter/accounts/clear", { method: "POST" });
        const data = await res.json();
        if (res.ok && data.ok) {
          cachedAccounts = [];
          renderAccounts();
          window.MyWeb?.showToast("已清空帳號清單");
        }
      } catch {
        window.MyWeb?.showToast("清空失敗");
      }
    });

    accountSearch.addEventListener("input", renderAccounts);

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      startDownload(targetInput.value);
    });

    cancelBtn.addEventListener("click", async () => {
      try {
        const res = await fetch("/api/twitter/cancel", { method: "POST" });
        const data = await res.json();
        window.MyWeb?.showToast(data.message || "已送出取消指令");
        fetchStatus();
      } catch {
        window.MyWeb?.showToast("取消請求失敗");
      }
    });

    fetchStatus();
    fetchAccounts();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(fetchStatus, 1000);
  });
})();
