(function () {
  "use strict";

  const STORAGE_HIDDEN_KEY = "tw_dl_widget_hidden_v1";
  const STORAGE_ACTIVE_KEY = "tw_dl_active_handles_v1";

  let isHidden = localStorage.getItem(STORAGE_HIDDEN_KEY) === "1";
  let pollTimer = null;
  let lastActiveCount = 0;
  let latestPayload = { ok: true, active: [], jobs: [] };
  let lastRenderSig = "";

  function readCachedActiveHandles() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_ACTIVE_KEY) || "[]");
      return Array.isArray(raw) ? raw.map((x) => String(x || "").toLowerCase()).filter(Boolean) : [];
    } catch (_) {
      return [];
    }
  }

  function writeCachedActiveHandles(activeList) {
    const handles = (activeList || [])
      .map((j) => String((j && (j.handle || j.id)) || "").toLowerCase())
      .filter(Boolean);
    localStorage.setItem(STORAGE_ACTIVE_KEY, JSON.stringify(handles));
    return handles;
  }

  function ensureStyles() {
    if (document.getElementById("twDlWidgetStyle")) return;
    const style = document.createElement("style");
    style.id = "twDlWidgetStyle";
    style.textContent = `
      .tw-dl-fab {
        position: fixed;
        right: 18px;
        bottom: 18px;
        z-index: 9999;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 10px 14px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,0.16);
        background: #181b20;
        color: #f3f4f6;
        font-size: 13px;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(0,0,0,0.35);
      }
      .tw-dl-fab .dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #6b7280;
      }
      .tw-dl-fab.is-running .dot {
        background: #38bdf8;
        box-shadow: 0 0 0 4px rgba(56,189,248,0.22);
      }
      .tw-dl-panel {
        position: fixed;
        right: 18px;
        bottom: 18px;
        width: 330px;
        max-width: calc(100vw - 36px);
        max-height: 55vh;
        z-index: 9999;
        display: flex;
        flex-direction: column;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,0.14);
        background: #14171c;
        color: #f3f4f6;
        box-shadow: 0 12px 32px rgba(0,0,0,0.45);
        overflow: hidden;
        font-size: 13px;
      }
      .tw-dl-panel[hidden], .tw-dl-fab[hidden] { display: none; }
      .tw-dl-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 12px;
        background: #1d222a;
        border-bottom: 1px solid rgba(255,255,255,0.08);
        font-weight: 600;
      }
      .tw-dl-toggle {
        border: 1px solid rgba(255,255,255,0.18);
        background: transparent;
        color: #e5e7eb;
        border-radius: 6px;
        padding: 3px 8px;
        font-size: 12px;
        cursor: pointer;
      }
      .tw-dl-time {
        color: #94a3b8;
        font-size: 11px;
        margin-top: 4px;
      }
      .tw-dl-body {
        padding: 10px 12px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .tw-dl-item {
        padding: 8px 10px;
        border-radius: 8px;
        background: rgba(255,255,255,0.04);
        border: 1px solid rgba(255,255,255,0.07);
      }
      .tw-dl-item-top {
        display: flex;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 4px;
      }
      .tw-dl-badge {
        font-size: 11px;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(56,189,248,0.18);
        color: #7dd3fc;
      }
      .tw-dl-item.is-done .tw-dl-badge {
        background: rgba(34,197,94,0.18);
        color: #86efac;
      }
      .tw-dl-item.is-queued .tw-dl-badge {
        background: rgba(245,158,11,0.2);
        color: #fcd34d;
      }
      .tw-dl-item.is-error .tw-dl-badge {
        background: rgba(239,68,68,0.2);
        color: #fca5a5;
      }
      .tw-dl-msg {
        color: #cbd5e1;
        font-size: 12px;
        line-height: 1.45;
        word-break: break-word;
      }
    `;
    document.head.appendChild(style);
  }

  function buildWidget() {
    ensureStyles();
    if (document.getElementById("twDlPanel")) return;

    const panel = document.createElement("aside");
    panel.id = "twDlPanel";
    panel.className = "tw-dl-panel";
    panel.setAttribute("aria-label", "下載進度視窗");

    const head = document.createElement("div");
    head.className = "tw-dl-head";
    const title = document.createElement("span");
    title.id = "twDlTitle";
    title.textContent = "下載任務";
    const hideBtn = document.createElement("button");
    hideBtn.type = "button";
    hideBtn.className = "tw-dl-toggle";
    hideBtn.textContent = "隱藏";
    hideBtn.addEventListener("click", () => setHidden(true));
    head.append(title, hideBtn);

    const body = document.createElement("div");
    body.id = "twDlBody";
    body.className = "tw-dl-body";
    body.textContent = "目前沒有下載中的帳號。";

    panel.append(head, body);

    const fab = document.createElement("button");
    fab.id = "twDlFab";
    fab.type = "button";
    fab.className = "tw-dl-fab";
    const dot = document.createElement("span");
    dot.className = "dot";
    const fabText = document.createElement("span");
    fabText.id = "twDlFabText";
    fabText.textContent = "下載視窗";
    fab.append(dot, fabText);
    fab.addEventListener("click", () => {
      setHidden(false);
      pollNow();
    });

    document.body.append(panel, fab);
    applyHiddenState();
  }

  function applyHiddenState() {
    const panel = document.getElementById("twDlPanel");
    const fab = document.getElementById("twDlFab");
    if (!panel || !fab) return;
    panel.hidden = isHidden;
    fab.hidden = !isHidden;
    if (!isHidden) {
      const body = document.getElementById("twDlBody");
      if (body) body.scrollTop = body.scrollHeight;
    }
  }

  function setHidden(hidden) {
    isHidden = !!hidden;
    localStorage.setItem(STORAGE_HIDDEN_KEY, isHidden ? "1" : "0");
    applyHiddenState();
  }

  function parseRunIdTs(job) {
    const runId = job && job.run_id ? String(job.run_id) : "";
    const m = runId.match(/-(\d{12,})$/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) return n;
    }
    return null;
  }

  function getJobOrderKey(job, fallbackIndex) {
    if (!job || typeof job !== "object") return null;
    const explicitTs = job.updated_at_ts ?? job.finished_at_ts ?? job.started_at_ts ?? job.ts ?? job.seq;
    if (typeof explicitTs === "number" && Number.isFinite(explicitTs)) return explicitTs;

    const runTs = parseRunIdTs(job);
    if (runTs !== null) return runTs;

    const raw = job.updated_at ?? job.finished_at ?? job.started_at;
    if (typeof raw === "string" && raw.trim()) {
      const num = Number(raw);
      if (Number.isFinite(num)) return num;
      const parsed = Date.parse(raw.replace(" ", "T"));
      if (Number.isFinite(parsed)) return parsed;
    }
    return fallbackIndex;
  }

  function sortJobsOldToNew(jobs) {
    const list = Array.isArray(jobs) ? jobs : [];
    const indexed = list.map((job, idx) => {
      const st = job && job.status;
      const rank = st === "running" ? 2 : st === "queued" ? 1 : 0;
      return {
        job,
        idx,
        rank,
        key: getJobOrderKey(job, list.length - 1 - idx),
      };
    });

    indexed.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (a.key !== b.key) return a.key - b.key;
      return b.idx - a.idx;
    });

    return indexed.map((x) => x.job);
  }

  function renderJobs(data) {
    latestPayload = data || { ok: true, active: [], jobs: [] };
    // 內容沒變就不要重建畫面（沒有下載時每幾秒就會收到一模一樣的資料）
    const sig = JSON.stringify([latestPayload.active, latestPayload.jobs]);
    if (sig === lastRenderSig) return;
    lastRenderSig = sig;
    const active = latestPayload.active || [];
    const jobs = latestPayload.jobs || [];
    const title = document.getElementById("twDlTitle");
    const body = document.getElementById("twDlBody");
    const fab = document.getElementById("twDlFab");
    const fabText = document.getElementById("twDlFabText");
    if (!title || !body || !fab || !fabText) return;

    const runningJobs = active.filter((j) => (j && j.status) === "running");
    const queuedJobs = active.filter((j) => (j && j.status) === "queued");
    fab.classList.toggle("is-running", active.length > 0);
    if (runningJobs.length > 0 || queuedJobs.length > 0) {
      if (queuedJobs.length > 0) {
        title.textContent = `下載中（${runningJobs.length}，排隊 ${queuedJobs.length}）`;
        const curName = runningJobs.length ? `@${runningJobs[0].handle}` : `@${queuedJobs[0].handle}`;
        fabText.textContent = `下載中：${curName}（排隊 ${queuedJobs.length}）`;
      } else {
        const names = runningJobs.map((j) => `@${j.handle}`).join("、");
        title.textContent = `下載中（${runningJobs.length}）`;
        fabText.textContent = `下載中：${names}`;
      }
    } else {
      title.textContent = "下載任務";
      fabText.textContent = jobs.length ? "下載紀錄" : "下載視窗";
    }

    body.replaceChildren();
    if (!jobs.length) {
      body.textContent = "目前沒有下載中的帳號。";
      return;
    }

    const deduped = [];
    const seenKeys = new Set();
    jobs.slice().reverse().forEach((j, idx) => {
      const k = (j && j.run_id) || `${(j && j.handle) || idx}-${(j && j.status) || ""}`;
      if (seenKeys.has(k)) return;
      seenKeys.add(k);
      deduped.push(j);
    });
    const ordered = sortJobsOldToNew(deduped);

    ordered.forEach((j) => {
      const status = j.status || "idle";
      const item = document.createElement("div");
      item.className = `tw-dl-item is-${status}`;

      const top = document.createElement("div");
      top.className = "tw-dl-item-top";
      const who = document.createElement("strong");
      who.textContent = `${j.name || j.handle} (@${j.handle})`;
      const badge = document.createElement("span");
      badge.className = "tw-dl-badge";
      badge.textContent = status === "running" ? "下載中" : status === "queued" ? "排隊中" : status === "done" ? "已完成" : "失敗";
      top.append(who, badge);

      const msg = document.createElement("div");
      msg.className = "tw-dl-msg";
      msg.textContent = j.message || "";

      item.append(top, msg);
      const ts = j.updated_at || j.started_at || "";
      if (ts) {
        const timeEl = document.createElement("div");
        timeEl.className = "tw-dl-time";
        timeEl.textContent = ts;
        item.append(timeEl);
      }
      body.append(item);
    });

    body.scrollTop = body.scrollHeight;
  }

  function markHandleRunning(handle) {
    const h = String(handle || "").toLowerCase().replace(/^@+/, "");
    if (!h) return;
    const handles = Array.from(new Set([...readCachedActiveHandles(), h]));
    localStorage.setItem(STORAGE_ACTIVE_KEY, JSON.stringify(handles));
    const active = (latestPayload.active || []).slice();
    if (!active.some((j) => String(j.handle || "").toLowerCase() === h)) {
      const hasRunning = active.some((j) => j && j.status === "running");
      active.push({
        id: h,
        handle: h,
        name: h,
        status: hasRunning ? "queued" : "running",
        message: hasRunning ? `排隊中（等待 @${h}）…` : `正在啟動 @${h} 下載…`,
      });
    }
    renderJobs({ ...latestPayload, active });
    window.dispatchEvent(new CustomEvent("twitter:download-status", {
      detail: { ...latestPayload, active, activeHandles: handles },
    }));
  }

  async function pollNow() {
    try {
      const res = await fetch("/api/twitter/download-status", { cache: "no-store" });
      if (!res.ok) {
        // 若後端尚未接好該路由，避免永久卡死在舊快取
        if (res.status === 404) {
          writeCachedActiveHandles([]);
          renderJobs({ ok: false, active: [], jobs: [] });
          window.dispatchEvent(new CustomEvent("twitter:download-status", {
            detail: { ok: false, active: [], jobs: [], activeHandles: [] },
          }));
        }
        schedulePoll(5000);
        return;
      }
      const data = await res.json();
      const activeHandles = writeCachedActiveHandles(data.active || []);
      renderJobs(data);

      const detail = { ...data, activeHandles };
      window.dispatchEvent(new CustomEvent("twitter:download-status", { detail }));

      const activeCount = activeHandles.length;
      if (lastActiveCount > 0 && activeCount === 0) {
        window.dispatchEvent(new CustomEvent("twitter:download-finished", { detail }));
      }
      lastActiveCount = activeCount;
      schedulePoll(activeCount > 0 ? 1500 : 6000);
    } catch (_) {
      schedulePoll(8000);
    }
  }

  function schedulePoll(ms) {
    if (pollTimer) clearTimeout(pollTimer);
    // 分頁在背景時不用一直輪詢；切回來時 visibilitychange 會立刻補一次
    if (document.hidden) { pollTimer = null; return; }
    pollTimer = setTimeout(pollNow, ms);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) pollNow();
  });

  window.TwitterDownloadWidget = {
    show: () => setHidden(false),
    hide: () => setHidden(true),
    refresh: pollNow,
    markRunning: markHandleRunning,
    getActiveHandles: () => {
      const live = (latestPayload.active || []).map((j) => String(j.handle || "").toLowerCase()).filter(Boolean);
      return live.length ? live : readCachedActiveHandles();
    },
  };

  document.addEventListener("DOMContentLoaded", () => {
    buildWidget();
    const cached = readCachedActiveHandles();
    if (cached.length) {
      renderJobs({
        ok: true,
        active: cached.map((h) => ({ id: h, handle: h, name: h, status: "running", message: `下載中（@${h}）…` })),
        jobs: [],
      });
    }
    pollNow();
  });
})();