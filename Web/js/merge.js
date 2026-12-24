/* 圖片合併工具頁 */
(function () {
  "use strict";
  const { $, enc, getJSON } = Tool;
  const FMT = { png: { mime: "image/png", ext: "png" }, jpg: { mime: "image/jpeg", ext: "jpg" }, webp: { mime: "image/webp", ext: "webp" } };
  const MIME_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
  const MAX_DIM = 16384, MAX_PIXELS = 268e6;

  const items = [];
  let uid = 0;
  let twitterMap = new Map();
  const st = { dir: "horizontal" };

  function matchTwitterAccount(f) {
    const candidates = [f && f.rel, f && f.name]
      .map((s) => String(s || "").trim().split("/").pop().replace(/^@+/, "").toLowerCase())
      .filter(Boolean);
    for (const key of candidates) {
      if (twitterMap.has(key)) return twitterMap.get(key);
    }
    return null;
  }

  function renderFolderChip(f, { isAll }) {
    const acc = isAll ? null : matchTwitterAccount(f);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip tw-fcard" + (isAll ? " all" : "");
    b.setAttribute("aria-pressed", "false");

    if (acc && acc.avatar) {
      const img = document.createElement("img");
      img.className = "tw-fcard-avatar";
      img.src = acc.avatar;
      img.alt = (acc.name || acc.handle) + " 頭像";
      img.loading = "lazy";
      b.append(img);
    } else {
      const ph = document.createElement("span");
      ph.className = "tw-fcard-ph";
      ph.textContent = isAll ? "ALL" : (acc && acc.name ? acc.name : f.name || "#").slice(0, 1).toUpperCase();
      b.append(ph);
    }

    const info = document.createElement("span");
    info.className = "tw-fcard-info";

    const title = document.createElement("span");
    title.className = "tw-fcard-name cn";
    title.textContent = acc ? (acc.name || acc.handle) : f.name;

    const sub = document.createElement("span");
    sub.className = "tw-fcard-sub";
    sub.textContent = isAll ? "全部子相簿" : (acc ? "@" + acc.handle : (f.rel || "Picture"));

    info.append(title, sub);

    const badge = document.createElement("span");
    badge.className = "tw-fcard-count cc";
    badge.textContent = f.count + " 檔";

    b.append(info, badge);
    return b;
  }

  const fb = Tool.folderBrowser({
    onTile: toggleEntry,
    onChange: updateGallery,
    renderFolderChip,
    onAppend: () => updateGallery(),
    extraCount: () => {
      const keys = new Set(items.map((it) => it.key));
      return "已加入合併 " + fb.state.sorted.filter((e) => keys.has(e.path)).length + " 張";
    },
  });

  async function loadTwitterLookup() {
    try {
      const data = await getJSON("/api/twitter");
      const list = Array.isArray(data.accounts) ? data.accounts : [];
      twitterMap = new Map(
        list.map((acc) => [
          String(acc.handle || acc.id || "").trim().replace(/^@+/, "").toLowerCase(),
          acc,
        ])
      );
    } catch (_) {
      twitterMap = new Map();
    }
  }

  function rand() {
    const a = new Uint8Array(4);
    crypto.getRandomValues(a);
    return "merged_" + Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  function setNote(msg, err) {
    const n = $("note");
    if (!n) return;
    n.textContent = msg || "";
    n.classList.toggle("err", !!err);
  }

  /* ---------- loading ---------- */
  function loadImage(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({
        id: ++uid,
        name: file.name,
        key: file._key || null,
        mtime: typeof file._mtime === "number" ? file._mtime : (file.lastModified ? file.lastModified / 1000 : null),
        url,
        img,
        w: img.naturalWidth,
        h: img.naturalHeight,
      });
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }
  async function addFiles(fileList, keepOrder) {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
    if (!files.length) { setNote("沒有找到可用的圖片檔。", true); return; }
    if (!keepOrder) files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    const loaded = await Promise.all(files.map(loadImage));
    const ok = loaded.filter(Boolean);
    if (ok.length < loaded.length) setNote("有 " + (loaded.length - ok.length) + " 個檔案無法讀取，已略過。", true);
    else setNote("");
    items.push(...ok);
    renderList();
    render();
  }

  /* ---------- merge list ---------- */
  function renderList() {
    updateGallery();
    const ol = $("list");
    ol.replaceChildren();
    items.forEach((it, i) => {
      const li = document.createElement("li");
      li.className = "item";
      const n = document.createElement("span"); n.className = "n"; n.textContent = i + 1;
      const img = document.createElement("img"); img.src = it.url; img.alt = ""; img.loading = "lazy"; img.decoding = "async";
      const meta = document.createElement("div"); meta.className = "meta";
      const nm = document.createElement("div"); nm.className = "nm"; nm.textContent = it.name; nm.title = it.name;
      const dim = document.createElement("div"); dim.className = "dim"; dim.textContent = it.w + " × " + it.h;
      meta.append(nm, dim);
      const ops = document.createElement("div"); ops.className = "ops";
      const mk = (txt, label, fn, dis) => {
        const b = document.createElement("button");
        b.type = "button"; b.className = "icon"; b.textContent = txt; b.setAttribute("aria-label", label); b.title = label;
        b.disabled = !!dis; b.addEventListener("click", fn); return b;
      };
      ops.append(
        mk("▲", "上移", () => move(i, -1), i === 0),
        mk("▼", "下移", () => move(i, 1), i === items.length - 1),
        mk("✕", "移除", () => removeAt(i))
      );
      li.append(n, img, meta, ops);
      ol.append(li);
    });
  }
  function move(i, d) {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    renderList(); render();
  }
  function removeAt(i) {
    URL.revokeObjectURL(items[i].url);
    items.splice(i, 1);
    renderList(); render();
  }
  function clearItems() {
    items.forEach((it) => URL.revokeObjectURL(it.url));
    items.length = 0;
    renderList(); render();
  }

  /* ---------- merge / render ---------- */
  let renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; render(); });
  }

  function layout() {
    const gap = Math.max(0, Math.min(500, parseInt($("gap").value, 10) || 0));
    let W, H;
    const boxes = [];
    if (st.dir === "horizontal") {
      H = Math.max(...items.map((it) => it.h));
      let x = 0;
      items.forEach((it) => {
        const w = Math.round(it.w * H / it.h);
        boxes.push({ x, y: 0, w, h: H });
        x += w + gap;
      });
      W = x - gap;
    } else {
      W = Math.max(...items.map((it) => it.w));
      let y = 0;
      items.forEach((it) => {
        const h = Math.round(it.h * W / it.w);
        boxes.push({ x: 0, y, w: W, h });
        y += h + gap;
      });
      H = y - gap;
    }
    return { W, H, boxes };
  }
  function render() {
    const cv = $("cv");
    $("empty").hidden = items.length >= 2;
    if (items.length < 2) {
      cv.hidden = true;
      $("download").disabled = true;
      $("info").textContent = "";
      $("empty").firstElementChild.textContent = items.length === 1 ? "再加一張就能合併" : "還沒有圖片";
      return;
    }
    const L = layout();
    if (L.W > MAX_DIM || L.H > MAX_DIM || L.W * L.H > MAX_PIXELS) {
      cv.hidden = true;
      $("download").disabled = true;
      $("info").textContent = "合併後尺寸 " + L.W + " × " + L.H + " 超過瀏覽器上限，請減少圖片或改用縱向／橫向。";
      return;
    }
    cv.hidden = false;
    cv.width = L.W; cv.height = L.H;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = $("bg").value;
    ctx.fillRect(0, 0, L.W, L.H);
    ctx.imageSmoothingQuality = "high";
    items.forEach((it, i) => {
      const b = L.boxes[i];
      ctx.drawImage(it.img, b.x, b.y, b.w, b.h);
    });
    $("info").textContent = "合併後尺寸：" + L.W + " × " + L.H + " px（" + items.length + " 張）";
    $("download").disabled = false;
  }

  /* ---------- download / save to original folder ---------- */
  function cleanName(s) {
    return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().replace(/\.(png|jpe?g|webp)$/i, "");
  }
  function toBlob(cv, mime) {
    return new Promise((res) => cv.toBlob(res, mime, 0.95));
  }
  function getSingleTargetFolder(sourcePaths) {
    if (Array.isArray(sourcePaths) && sourcePaths.length) {
      const first = String(sourcePaths[0] || "").replace(/\\/g, "/");
      const idx = first.lastIndexOf("/");
      if (idx > 0) return first.slice(0, idx);
    }
    const cur = fb.state && fb.state.cur;
    if (!cur) return "";
    const rel = typeof cur === "string" ? cur : String(cur.rel || "");
    if (!rel || rel === "__ALL__" || rel.includes("\n")) return "";
    return rel.trim();
  }
  async function download() {
    if (renderQueued) { renderQueued = false; render(); }
    const f = FMT[$("fmt").value];
    const cv = $("cv");
    const blob = await toBlob(cv, f.mime);
    if (!blob) { setNote("無法產生圖片檔，請換一種格式再試。", true); return; }

    const ext = MIME_EXT[blob.type] || f.ext;
    const base = cleanName($("fname").value) || rand();
    const filename = base + "." + ext;
    const sourcePaths = items.map((it) => it.key).filter(Boolean);
    const sourceMtimes = items.map((it) => it.mtime).filter((m) => typeof m === "number" && Number.isFinite(m) && m > 0);
    const folder = getSingleTargetFolder(sourcePaths);

    if (!Tool.isFile && folder) {
      const dataUrl = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(fr.error);
        fr.readAsDataURL(blob);
      }).catch(() => "");
      if (!dataUrl) { setNote("讀取合併結果失敗。", true); return; }
      const { ok, data } = await Tool.post("/api/images/save-merged", {
        folder,
        filename,
        data_url: dataUrl,
        source_paths: sourcePaths,
        source_mtimes: sourceMtimes,
      });
      if (!ok) {
        setNote((data && data.error) || "存入相簿失敗。", true);
        return;
      }
      const mtimeNote = typeof data.mtime === "number" ? "（mtime: " + data.mtime.toFixed(3) + "）" : "";
      setNote("已存回相簿：" + (data.path || (folder + "/" + filename)) + mtimeNote + "，已清空選取清單。");
      $("fname").value = rand();
      if (data && data.path && sourcePaths.length && typeof fb.setMergedAnchor === "function") {
        fb.setMergedAnchor(data.path, sourcePaths);
      }
      clearItems();
      await fb.load();
      await fb.reselect();
      return;
    }

    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setNote("未選取單一相簿，已下載 " + filename + "（在瀏覽器的下載資料夾）");
    $("fname").value = rand();
  }

  /* ---------- sample ---------- */
  async function makeSample() {
    const W = 960, H = 360, c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#ff7a59"); grad.addColorStop(0.5, "#7b61ff"); grad.addColorStop(1, "#13b5a5");
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    g.fillStyle = "rgba(255,255,255,.85)";
    g.beginPath(); g.arc(480, 180, 110, 0, Math.PI * 2); g.fill();
    g.fillStyle = "rgba(0,0,0,.25)";
    for (let i = 0; i < 12; i++) g.fillRect(i * 80 + 10, 300, 40, 40);
    const files = [];
    for (let i = 0; i < 3; i++) {
      const p = document.createElement("canvas");
      p.width = 320; p.height = H;
      p.getContext("2d").drawImage(c, i * 320, 0, 320, H, 0, 0, 320, H);
      const blob = await toBlob(p, "image/png");
      files.push(new File([blob], "範例-" + (i + 1) + ".png", { type: "image/png" }));
    }
    await addFiles(files);
  }

  /* ---------- 從資料夾加入照片 ---------- */
  function updateGallery() {
    const idx = new Map();
    items.forEach((it, i) => { if (it.key) idx.set(it.key, i + 1); });
    fb.mark((e) => idx.get(e.path));
    if ($("gall")) $("gall").disabled = !fb.state.sorted.length;
    fb.updateCount();
  }
  async function fetchEntry(e) {
    const r = await fetch("/file/" + enc(e.path));
    if (!r.ok) throw new Error(e.name);
    const b = await r.blob();
    const ext = (e.name.split(".").pop() || "png").toLowerCase().replace("jpg", "jpeg");
    const type = b.type && b.type.startsWith("image/") ? b.type : "image/" + ext;
    const f = new File([b], e.name, { type });
    f._key = e.path;
    const lm = r.headers.get("Last-Modified");
    const parsedLm = lm ? Date.parse(lm) / 1000 : NaN;
    f._mtime = Number.isFinite(parsedLm) && parsedLm > 0 ? parsedLm : (typeof e.mtime === "number" ? e.mtime : null);
    return f;
  }
  async function toggleEntry(e) {
    if (Tool.isVideo && Tool.isVideo(e)) {
      setNote("影片無法加入圖片合併清單。", true);
      return;
    }
    const i = items.findIndex((it) => it.key === e.path);
    if (i >= 0) { removeAt(i); return; }
    try {
      setNote("載入中…");
      await addFiles([await fetchEntry(e)], true);
    } catch (err) {
      setNote("無法載入 " + e.name, true);
    }
  }
  async function addAll() {
    const have = new Set(items.map((it) => it.key));
    const todo = fb.state.sorted.filter((e) => !have.has(e.path) && !(Tool.isVideo && Tool.isVideo(e)));
    if (!todo.length) return;
    setNote("載入 " + todo.length + " 張…");
    try {
      const files = [];
      for (let i = 0; i < todo.length; i += 6) {
        files.push(...await Promise.all(todo.slice(i, i + 6).map(fetchEntry)));
      }
      await addFiles(files, true);
    } catch (err) {
      setNote("載入失敗：" + ((err && err.message) || "未知錯誤"), true);
    }
  }

  /* ---------- wiring ---------- */
  function setDir(d) {
    st.dir = d;
    $("dirH").setAttribute("aria-pressed", d === "horizontal");
    $("dirV").setAttribute("aria-pressed", d === "vertical");
    render();
  }
  $("add").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
  $("sample").addEventListener("click", makeSample);
  $("dirH").addEventListener("click", () => setDir("horizontal"));
  $("dirV").addEventListener("click", () => setDir("vertical"));
  $("gap").addEventListener("input", scheduleRender);
  $("bg").addEventListener("input", scheduleRender);
  $("fmt").addEventListener("change", () => { $("ext").textContent = "." + FMT[$("fmt").value].ext; });
  $("dice").addEventListener("click", () => { $("fname").value = rand(); });
  $("download").addEventListener("click", download);
  if ($("gall")) $("gall").addEventListener("click", addAll);
  if ($("gnone")) $("gnone").addEventListener("click", clearItems);

  const scanEl = $("fscan");
  if (scanEl) {
    scanEl.addEventListener("click", async () => {
      if (!Tool.isFile) await loadTwitterLookup();
      await fb.load();
    });
  }

  const drop = $("drop");
  let depth = 0;
  window.addEventListener("dragenter", (e) => { e.preventDefault(); depth++; drop.classList.add("over"); });
  window.addEventListener("dragleave", () => { depth = Math.max(0, depth - 1); if (!depth) drop.classList.remove("over"); });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault(); depth = 0; drop.classList.remove("over");
    if (e.dataTransfer && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  });
  document.addEventListener("paste", (e) => {
    const fs = e.clipboardData && e.clipboardData.files;
    if (fs && fs.length) addFiles(fs);
  });

  $("fname").value = rand();
  renderList();
  render();

  async function init() {
    if (Tool.isFile) { await fb.load(); return; }
    const foldersReq = getJSON("/api/folders");
    foldersReq.catch(() => {});
    await loadTwitterLookup();
    await fb.load(foldersReq);
  }

  init();
})();