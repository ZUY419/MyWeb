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
    const progressBar = document.getElementById("progressBar");
    const progressStatusText = document.getElementById("progressStatusText");
    const progressPercentText = document.getElementById("progressPercentText");
    const pDownloaded = document.getElementById("pDownloaded");
    const pSkipped = document.getElementById("pSkipped");
    const pSplit = document.getElementById("pSplit");
    const pElapsed = document.getElementById("pElapsed");
    const pSpeed = document.getElementById("pSpeed");
    const pPostDate = document.getElementById("pPostDate");
    const rlLastTime = document.getElementById("rlLastTime");
    const rlCountdown = document.getElementById("rlCountdown");
    const rlEstimate = document.getElementById("rlEstimate");
    let rlCooldownUntilMs = 0;

    // 帳號清單相關元素
    const accountCountBadge = document.getElementById("accountCountBadge");
    const clearAccountsBtn = document.getElementById("clearAccountsBtn");
    const checkListUpdatesBtn = document.getElementById("checkListUpdatesBtn");
    const listCheckNote = document.getElementById("listCheckNote");
    const openAddAccountBtn = document.getElementById("openAddAccountBtn");
    const dlQueueCount = document.getElementById("dlQueueCount");
    const dlQueueList = document.getElementById("dlQueueList");
    const clearQueueBtn = document.getElementById("clearQueueBtn");
    const accountSearch = document.getElementById("accountSearch");
    const accountsGrid = document.getElementById("accountsGrid");

    let pollTimer = null;
    let cachedAccounts = [];
    let lastListCheck = null;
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

    async function startDownload(target, forceAuto = false) {
      const clean = (target || "").trim();
      if (!clean) return;

      const isRange = !forceAuto && document.querySelector('input[name="dlMode"]:checked')?.value === "range";
      const payload = {
        target: clean,
        date_from: isRange ? (dateFrom ? dateFrom.value : "") : "",
        date_to: isRange ? (dateTo ? dateTo.value : "") : "",
        sleep_enabled: sleepEnabled ? sleepEnabled.checked : true,
        mode: "auto",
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
        window.MyWeb?.showToast(data.message || `已開始下載 @${clean.replace(/^@/, "")}`);
        await fetchStatus();
        fetchAccounts();
      } catch {
        window.MyWeb?.showToast("無法連線至後端，請確認已啟動 python Code/server.py");
      }
    }

    function formatElapsed(seconds) {
      const s = Math.max(0, Math.floor(seconds || 0));
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const sec = s % 60;
      const pad = (n) => String(n).padStart(2, "0");
      return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
    }


    function formatCountdown(sec) {
      const s = Math.max(0, Math.floor(sec));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
    }

    function renderCountdownTick() {
      if (!rlCountdown) return;
      if (rlCooldownUntilMs > Date.now()) {
        const remSec = Math.ceil((rlCooldownUntilMs - Date.now()) / 1000);
        rlCountdown.textContent = `剩餘 ${formatCountdown(remSec)}`;
        rlCountdown.className = "rl-cooling";
      } else {
        rlCountdown.textContent = "✅ 可安全下載";
        rlCountdown.className = "rl-ready";
      }
    }

    function updateRateLimitPanel(rl) {
      if (!rl || typeof rl !== "object") return;
      if (rlLastTime) {
        rlLastTime.textContent = rl.last_429_text
          ? `${rl.last_429_text}（累計 ${rl.total_429_count || 0} 次）`
          : "尚無紀錄";
      }
      const rem = Number(rl.cooldown_remaining_sec || 0);
      rlCooldownUntilMs = rem > 0 ? (Date.now() + rem * 1000) : 0;
      renderCountdownTick();
      if (rlEstimate) {
        const used = Number(rl.window_api_est || 0);
        const limit = Number(rl.estimated_limit || 50);
        const samples = Number(rl.sample_count || 0);
        const left = Math.max(0, limit - used);
        rlEstimate.textContent = `約 ${used} / ${limit} 次（剩約 ${left} 次${samples > 0 ? ` · ${samples} 筆實測` : " · 預設估算"}）`;
      }
    }

    setInterval(renderCountdownTick, 1000);

    function renderQueue(queue) {
      if (!dlQueueCount || !dlQueueList) return;
      const list = Array.isArray(queue) ? queue : [];
      dlQueueCount.textContent = `${list.length} 筆`;
      if (clearQueueBtn) clearQueueBtn.disabled = list.length === 0;
      if (list.length === 0) {
        dlQueueList.innerHTML = '<div class="dl-queue-empty">目前沒有排隊中的帳號</div>';
        return;
      }
      dlQueueList.innerHTML = "";
      list.forEach((q, idx) => {
        const row = document.createElement("div");
        row.className = "dl-queue-item";
        const left = document.createElement("div");
        left.style.minWidth = "0";
        const t = document.createElement("span");
        t.textContent = `${idx + 1}. ${q.target || ""}`;
        const meta = document.createElement("span");
        meta.className = "dl-queue-item-meta";
        meta.textContent = q.queued_at ? ` · ${q.queued_at}` : "";
        left.appendChild(t);
        left.appendChild(meta);
        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "btn btn-sm";
        rm.textContent = "移除";
        rm.addEventListener("click", async () => {
          try {
            const r = await fetch("/api/twitter/queue/remove", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ index: idx }),
            });
            if (r.ok) fetchStatus();
          } catch {}
        });
        row.appendChild(left);
        row.appendChild(rm);
        dlQueueList.appendChild(row);
      });
    }

    if (clearQueueBtn) {
      clearQueueBtn.addEventListener("click", async () => {
        try {
          const r = await fetch("/api/twitter/queue/clear", { method: "POST" });
          if (r.ok) {
        
    const redownloadTweetForm = document.getElementById("redownloadTweetForm");
    const redownloadTweetInput = document.getElementById("redownloadTweetInput");
    const redownloadTweetBtn = document.getElementById("redownloadTweetBtn");
    const redownloadTweetStatus = document.getElementById("redownloadTweetStatus");
    const redownloadUseCookie = document.getElementById("redownloadUseCookie");
    if (redownloadTweetForm) {
      redownloadTweetForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const raw = (redownloadTweetInput?.value || "").trim();
        if (!raw) return;
        redownloadTweetBtn.disabled = true;
        redownloadTweetBtn.textContent = "下載中...";
        if (redownloadTweetStatus) {
          redownloadTweetStatus.classList.remove("hidden");
          redownloadTweetStatus.textContent = redownloadUseCookie?.checked ? "正在使用 Cookie（gallery-dl）抓取私人貼文，請稍候..." : "正在使用 FxTwitter 公開端點抓取（不帶 Cookie），請稍候...";
        }
        try {
          const res = await fetch("/api/twitter/redownload-tweet", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ target: raw, use_cookie: Boolean(redownloadUseCookie?.checked) }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            const msg = data.error || "重新下載失敗";
            if (redownloadTweetStatus) redownloadTweetStatus.textContent = msg;
            window.MyWeb?.showToast(msg);
          } else {
            const srcTag = data.used_cookie ? "Cookie" : "FxTwitter 免登入";
            const msg = `已重新下載貼文 ${data.tweet_id}（${srcTag}，共 ${data.downloaded_count} 個媒體檔案）`;
            if (redownloadTweetStatus) {
              redownloadTweetStatus.textContent = data.files && data.files.length
                ? `${msg}：${data.files.join("、")}`
                : msg;
            }
            window.MyWeb?.showToast(msg);
            if (redownloadTweetInput) redownloadTweetInput.value = "";
          }
        } catch {
          const msg = "重新下載請求失敗";
          if (redownloadTweetStatus) redownloadTweetStatus.textContent = msg;
          window.MyWeb?.showToast(msg);
        } finally {
          redownloadTweetBtn.disabled = false;
          redownloadTweetBtn.textContent = "重新下載";
        }
      });
    }

    fetchStatus();
            window.MyWeb?.showToast("已清空下載排隊");
          }
        } catch {}
      });
    }

    function updateProgressPanel(job) {
      const p = job.progress || {};
      const dl = Number(p.downloaded || 0);
      const sk = Number(p.skipped || 0);
      const imgs = Number(p.images || 0);
      const vids = Number(p.videos || 0);
      const consSkip = Number(p.consecutive_skipped || 0);
      const rateLimit = Number(p.rate_limited_count || 0);

      pDownloaded.textContent = String(dl);
      pSkipped.textContent = String(sk);
      pSplit.textContent = `${imgs} / ${vids}`;
      pPostDate.textContent = p.current_post_date || "—";

      const startedAt = Number(p.started_at || 0);
      const endAt = job.running ? Date.now() / 1000 : Number(p.finished_at || startedAt);
      const elapsedSec = startedAt > 0 ? Math.max(0, endAt - startedAt) : 0;
      pElapsed.textContent = startedAt > 0 ? formatElapsed(elapsedSec) : "00:00";

      if (elapsedSec >= 3 && dl > 0) {
        const perMin = (dl / elapsedSec) * 60;
        pSpeed.textContent = `${perMin.toFixed(1)} 檔/分`;
      } else {
        pSpeed.textContent = "—";
      }

      // 進度條與狀態提示
      progressBar.className = "progress-fill";

      if (job.running) {
        // 若有日期區間且有 current_post_ts，可算出真實日期進度百分比（Twitter 由新往舊抓）
        let datePct = null;
        if (p.date_from && p.date_to && p.current_post_ts) {
          const fromTs = new Date(`${p.date_from}T00:00:00`).getTime() / 1000;
          const toTs = new Date(`${p.date_to}T23:59:59`).getTime() / 1000;
          if (toTs > fromTs) {
            const rawPct = ((toTs - Number(p.current_post_ts)) / (toTs - fromTs)) * 100;
            datePct = Math.max(0, Math.min(99, Math.round(rawPct)));
          }
        }

        if (datePct !== null) {
          progressBar.style.width = `${datePct}%`;
          progressPercentText.textContent = `日期進度 ${datePct}%`;
        } else {
          progressBar.classList.add("indeterminate");
          progressPercentText.textContent = `已掃描 ${dl + sk} 筆`;
        }

        if (rateLimit > 0) {
          progressStatusText.textContent = `遇到限流 (429 ×${rateLimit})，gallery-dl 自動冷卻重試中...`;
        } else if (consSkip >= 5) {
          progressStatusText.textContent = `連續略過 ${consSkip} 筆（已接上之前下載過的紀錄）`;
        } else if (p.current_post_date) {
          progressStatusText.textContent = `正在由新往舊掃描（目前已到 ${p.current_post_date}）`;
        } else {
          progressStatusText.textContent = "正在連線 Twitter 取得媒體清單...";
        }
      } else if (job.cancelled) {
        progressBar.classList.add("warn");
        progressBar.style.width = "100%";
        progressStatusText.textContent = "任務已手動取消（已下載的檔案已保留）";
        progressPercentText.textContent = "已取消";
      } else if (job.return_code === 0) {
        progressBar.classList.add("done");
        progressBar.style.width = "100%";
        if (dl === 0 && sk > 0) {
          progressStatusText.textContent = `✅ 沒有新貼文（已檢查 ${sk} 筆，皆已下載過）`;
        } else if (dl > 0) {
          progressStatusText.textContent = `✅ 已更新 ${dl} 筆新貼文（略過 ${sk} 筆重複）`;
        } else {
          progressStatusText.textContent = "任務完成（此範圍內沒有可下載的媒體）";
        }
        progressPercentText.textContent = "100%";
      } else if (job.return_code !== null && job.return_code !== undefined) {
        progressBar.classList.add("danger");
        progressBar.style.width = "100%";
        progressStatusText.textContent = `任務異常結束（代碼 ${job.return_code}）`;
        progressPercentText.textContent = "失敗";
      } else {
        progressBar.style.width = "0%";
        progressStatusText.textContent = "待命中（X 不提供帳號總數，下載時會即時顯示速度與抓到哪一天）";
        progressPercentText.textContent = "—";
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

        if (data.rate_limit) {
          updateRateLimitPanel(data.rate_limit);
        }
        updateProgressPanel(job);
        renderQueue(Array.isArray(job.queue) ? job.queue : []);
        startBtn.textContent = isJobRunning ? "加入排隊" : "開始下載";
        startBtn.disabled = false;
        cancelBtn.disabled = !isJobRunning;

        if (prevRunning !== isJobRunning || prevHandle !== activeHandle) {
          renderAccounts();
          fetchAccounts();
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
          const pDone = job.progress || {};
          const dlDone = Number(pDone.downloaded || 0);
          const skDone = Number(pDone.skipped || 0);
          if (dlDone === 0 && skDone > 0) {
            setBadge(jobBadge, "無新貼文", "badge-green");
          } else if (dlDone > 0) {
            setBadge(jobBadge, `已更新 ${dlDone} 筆`, "badge-green");
          } else {
            setBadge(jobBadge, "已完成", "badge-green");
          }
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

        const arch = item.archive_stats || {};
        const reachedOldest = Boolean(item.reached_oldest);
        const oldestDate = String(arch.oldest_date || "").trim();
        const newestDate = String(arch.newest_date || "").trim();
        const resumeUntil = String(arch.resume_until_date || "").trim();

        const src = document.createElement("div");
        src.className = "account-source";
        const createdText = String(item.created_at || "").trim();
        const rangeParts = [];
        // 已下載區間改以醒目標籤顯示於下方
        if (createdText) {
          rangeParts.push(`建立：${createdText}`);
        }
        const suffix = rangeParts.length ? ` · ${rangeParts.join(" · ")}` : "";

        if (isDownloading) {
          src.innerHTML = `<span class="account-dl-badge"><span class="account-dl-dot"></span>正在下載中</span>${suffix}`;
        } else if (reachedOldest) {
          src.textContent = `✅ 已抓完最舊（更新模式）${suffix}`;
        } else if (oldestDate) {
          src.textContent = `⏳ 補抓舊圖（接續 ${resumeUntil || oldestDate}）${suffix}`;
        } else if (createdText) {
          src.textContent = `待補抓舊圖 · 建立於：${createdText}`;
        } else {
          src.textContent = item.source ? `來源：${item.source}` : "待開始補抓";
        }

        const actions = document.createElement("div");
        actions.className = "account-actions";

        const fillBtn = document.createElement("button");
        fillBtn.type = "button";
        fillBtn.className = "btn";
        fillBtn.textContent = "填入";
        fillBtn.addEventListener("click", () => {
          targetInput.value = `@${handle}`;
          if (dateFrom) dateFrom.value = "";
          if (dateTo) dateTo.value = (!reachedOldest && resumeUntil) ? resumeUntil : "";
          const rangeRadio = document.querySelector('input[name="dlMode"][value="range"]');
          const allRadio = document.querySelector('input[name="dlMode"][value="all"]');
          if (!reachedOldest && resumeUntil && rangeRadio) {
            rangeRadio.checked = true;
            if (dateRangeFields) dateRangeFields.classList.remove("hidden");
          } else if (allRadio) {
            allRadio.checked = true;
            if (dateRangeFields) dateRangeFields.classList.add("hidden");
          }
          window.scrollTo({ top: 0, behavior: "smooth" });
          targetInput.focus();
        });

        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "btn btn-primary";
        if (isDownloading) {
          dlBtn.textContent = "下載中...";
        } else if (reachedOldest) {
          dlBtn.textContent = "更新最新";
        } else if (oldestDate) {
          dlBtn.textContent = "接續舊圖";
        } else {
          dlBtn.textContent = "開始抓圖";
        }
        if (!isDownloading && isJobRunning) {
          dlBtn.textContent = "加入排隊";
        }
        dlBtn.disabled = isDownloading;
        dlBtn.addEventListener("click", () => {
          targetInput.value = `@${handle}`;
          startDownload(`@${handle}`, true);
        });

        actions.appendChild(fillBtn);
        actions.appendChild(dlBtn);

        card.appendChild(removeBtn);
        card.appendChild(profile);
        card.appendChild(src);
        if (oldestDate || newestDate) {
          const rangeBadge = document.createElement("div");
          rangeBadge.className = "account-range-pill";
          const totalArch = Number(arch.total_count || arch.count || 0);
          rangeBadge.textContent = `已下載區間：${oldestDate || "?"} ~ ${newestDate || "?"}${totalArch > 0 ? `（${totalArch} 筆）` : ""}`;
          card.appendChild(rangeBadge);
        }
        const upd = item.update_status;
        if (upd && typeof upd === "object" && upd.checked_at) {
          const updBadge = document.createElement("div");
          if (upd.has_update) {
            updBadge.className = "account-update-pill has-new";
            updBadge.textContent = `🆕 有新貼文可下載（${upd.new_count || 1} 則）`;
          } else {
            updBadge.className = "account-update-pill up-to-date";
            updBadge.textContent = "✅ 目前沒有新貼文";
          }
          card.appendChild(updBadge);
        }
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
        lastListCheck = data.list_check || null;
        if (listCheckNote) {
          if (lastListCheck && lastListCheck.checked_at) {
            listCheckNote.classList.remove("hidden");
            listCheckNote.textContent = `上次清單檢查：${lastListCheck.checked_at} · 掃描 ${lastListCheck.scanned_posts || 0} 則貼文 · 發現 ${lastListCheck.updated_count || 0} 個帳號有新貼文可下載（不會自動下載）`;
          } else {
            listCheckNote.classList.add("hidden");
          }
        }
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

    function openAddAccountModal() {
      const overlay = document.createElement("div");
      overlay.className = "mw-modal-overlay";
      const modal = document.createElement("div");
      modal.className = "mw-modal";
      modal.style.width = "min(520px, 100%)";

      const title = document.createElement("h3");
      title.className = "mw-modal-title";
      title.textContent = "新增 Twitter 帳號";

      const tabs = document.createElement("div");
      tabs.className = "mw-tab-row";
      const tabManual = document.createElement("button");
      tabManual.type = "button";
      tabManual.className = "btn btn-primary btn-sm";
      tabManual.textContent = "手動新增帳號";
      const tabList = document.createElement("button");
      tabList.type = "button";
      tabList.className = "btn btn-sm";
      tabList.textContent = "從追蹤清單（List）匯入";
      tabs.appendChild(tabManual);
      tabs.appendChild(tabList);

      const paneManual = document.createElement("div");
      paneManual.innerHTML = `
        <label class="field" style="display:flex;flex-direction:column;gap:6px;">
          <span style="font-size:0.84rem;color:var(--text-muted);">輸入帳號名稱（可用空白或逗號分隔多個）</span>
          <input id="mwManualInput" class="mw-modal-input" type="text" placeholder="例如 @Genshin_7 @honkaisr_jp" autocomplete="off" />
        </label>
      `;

      const paneList = document.createElement("div");
      paneList.style.display = "none";
      paneList.innerHTML = `
        <label class="field" style="display:flex;flex-direction:column;gap:6px;">
          <span style="font-size:0.84rem;color:var(--text-muted);">貼上 X 追蹤清單網址或 List ID</span>
          <input id="mwListInput" class="mw-modal-input" type="text" placeholder="https://x.com/i/lists/..." autocomplete="off" />
        </label>
      `;

      let mode = "manual";
      tabManual.addEventListener("click", () => {
        mode = "manual";
        tabManual.className = "btn btn-primary btn-sm";
        tabList.className = "btn btn-sm";
        paneManual.style.display = "";
        paneList.style.display = "none";
      });
      tabList.addEventListener("click", () => {
        mode = "list";
        tabList.className = "btn btn-primary btn-sm";
        tabManual.className = "btn btn-sm";
        paneManual.style.display = "none";
        paneList.style.display = "";
      });

      const actions = document.createElement("div");
      actions.className = "mw-modal-actions";
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn";
      cancelBtn.textContent = "取消";
      const submitBtn = document.createElement("button");
      submitBtn.type = "button";
      submitBtn.className = "btn btn-primary";
      submitBtn.textContent = "新增";
      actions.appendChild(cancelBtn);
      actions.appendChild(submitBtn);

      const close = () => overlay.remove();
      cancelBtn.addEventListener("click", close);
      overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });

      submitBtn.addEventListener("click", async () => {
        submitBtn.disabled = true;
        try {
          if (mode === "manual") {
            const val = modal.querySelector("#mwManualInput").value.trim();
            if (!val) return;
            const res = await fetch("/api/twitter/accounts/add", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ handles: val }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) {
              window.MyWeb?.showToast(data.error || "新增失敗");
              return;
            }
            cachedAccounts = data.accounts || [];
            renderAccounts();
            window.MyWeb?.showToast(`已新增 ${data.added_count} 個帳號`);
            close();
          } else {
            const val = modal.querySelector("#mwListInput").value.trim();
            if (!val) return;
            submitBtn.textContent = "匯入中...";
            const res = await fetch("/api/twitter/list/import", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ list_url: val }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) {
              window.MyWeb?.showToast(data.error || "匯入失敗", 4800);
              fetchStatus();
              return;
            }
            cachedAccounts = data.accounts || [];
            renderAccounts();
            window.MyWeb?.showToast(`已掃描 ${data.scanned_handles} 個帳號（新增 ${data.added_count}／更新 ${data.updated_count || 0}）`);
            fetchStatus();
            close();
          }
        } catch {
          window.MyWeb?.showToast("無法連線至後端");
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "新增";
        }
      });

      modal.appendChild(title);
      modal.appendChild(tabs);
      modal.appendChild(paneManual);
      modal.appendChild(paneList);
      modal.appendChild(actions);
      overlay.appendChild(modal);
      document.body.appendChild(overlay);
      modal.querySelector("#mwManualInput").focus();
    }

    if (checkListUpdatesBtn) {
      checkListUpdatesBtn.addEventListener("click", async () => {
        let listUrl = (lastListCheck && lastListCheck.list_url) ? String(lastListCheck.list_url).trim() : "";
        if (!listUrl) {
          const prompted = await window.MyWeb.modalPrompt("請貼上要檢查的 X 追蹤清單網址或 List ID：", {
            title: "用追蹤清單檢查更新",
            placeholder: "https://x.com/i/lists/...",
            confirmText: "開始檢查",
          });
          if (!prompted) return;
          listUrl = prompted.trim();
        }
        checkListUpdatesBtn.disabled = true;
        const oldText = checkListUpdatesBtn.textContent;
        checkListUpdatesBtn.textContent = "檢查中...";
        try {
          const res = await fetch("/api/twitter/list/check-updates", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ list_url: listUrl, max_items: 150 }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            window.MyWeb?.showToast(data.error || "清單檢查失敗", 4800);
            return;
          }
          const lc = data.list_check || {};
          window.MyWeb?.showToast(`檢查完成：發現 ${lc.updated_count || 0} 個帳號有新貼文可下載`);
          await fetchAccounts();
          fetchStatus();
        } catch {
          window.MyWeb?.showToast("清單檢查請求失敗");
        } finally {
          checkListUpdatesBtn.disabled = false;
          checkListUpdatesBtn.textContent = oldText;
        }
      });
    }

    if (openAddAccountBtn) {
      openAddAccountBtn.addEventListener("click", openAddAccountModal);
    }

    clearAccountsBtn.addEventListener("click", async () => {
      if (cachedAccounts.length === 0) return;
      const ok = await window.MyWeb.modalConfirm(`確定要清空全部 ${cachedAccounts.length} 個帳號嗎？`, { title: "清空帳號清單", confirmText: "全部清空", danger: true });
      if (!ok) return;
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
        await fetchStatus();
        await fetchAccounts();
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
