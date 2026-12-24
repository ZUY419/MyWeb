(function () {
  const $ = (id) => document.getElementById(id);
  const FMT = { png: { mime: "image/png", ext: "png" }, jpg: { mime: "image/jpeg", ext: "jpg" }, webp: { mime: "image/webp", ext: "webp" } };
  const MIME_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
  const MAX_DIM = 16384, MAX_PIXELS = 268e6;

  const items = [];
  let uid = 0;
  const st = { dir: "horizontal" };
  let folderImgs = [];
  let folderRaw = [];
  let curFolder = null, curBtn = null;
  let rootName = "";
  const tileEls = new Map();
  let chipEls = [];

  const enc = (p) => p.split("/").map(encodeURIComponent).join("/");
  function rand() {
    const a = new Uint8Array(4);
    crypto.getRandomValues(a);
    return "merged_" + Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  function setNote(msg, err) {
    const n = $("note");
    n.textContent = msg || "";
    n.classList.toggle("err", !!err);
  }

  /* ---------- loading ---------- */
  function loadImage(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ id: ++uid, name: file.name, key: file._key || null, url, img, w: img.naturalWidth, h: img.naturalHeight });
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
      const img = document.createElement("img"); img.src = it.url; img.alt = "";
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

  /* ---------- download ---------- */
  function cleanName(s) {
    return s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").trim().replace(/\.(png|jpe?g|webp)$/i, "");
  }
  function toBlob(cv, mime) {
    return new Promise((res) => cv.toBlob(res, mime, 0.95));
  }
  async function download() {
    const f = FMT[$("fmt").value];
    const blob = await toBlob($("cv"), f.mime);
    if (!blob) { setNote("無法產生圖片檔，請換一種格式再試。", true); return; }
    const ext = MIME_EXT[blob.type] || f.ext;
    const base = cleanName($("fname").value) || rand();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = base + "." + ext;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setNote("已下載 " + base + "." + ext + "（在瀏覽器的下載資料夾）");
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

  /* ---------- folders & photos (served by start_merger.py) ---------- */
  async function loadFolders() {
    $("fscan").disabled = true;
    $("gempty").textContent = "正在讀取資料夾…";
    try {
      const r = await fetch("/api/folders", { cache: "no-store" });
      if (!r.ok) throw new Error("http " + r.status);
      renderFolders(await r.json());
      refreshState();
    } catch (e) {
      $("folders").replaceChildren();
      $("grid").replaceChildren();
      $("where").textContent = "";
      $("gempty").textContent = "連不上 start_merger.py。請確認它還在執行，並且是從它開啟的網址（http://127.0.0.1:…）進入這個頁面，而不是直接雙擊 .html 檔。";
    }
    $("fscan").disabled = false;
  }
  function renderFolders(d) {
    chipEls = [];
    tileEls.clear();
    folderImgs = [];
    $("grid").replaceChildren();
    $("gall").disabled = $("grename").disabled = true;
    $("gtitle").textContent = "選擇資料夾";
    folderRaw = [];
    $("gcount").textContent = "";
    $("where").textContent = "掃描位置：「" + d.root + "」這一層";
    rootName = d.base || d.root;
    curFolder = null; curBtn = null;
    const box = $("folders");
    box.replaceChildren();
    if (!d.folders.length) {
      $("gempty").textContent = "這一層沒有資料夾，也沒有圖片。把照片資料夾放到和 start_merger.py 同一層，再按「重新掃描」。";
      return;
    }
    $("gempty").textContent = "點上方的資料夾，查看裡面的照片。";
    d.folders.forEach((f) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "chip"; b.setAttribute("aria-pressed", "false");
      const nm = document.createElement("span"); nm.className = "cn"; nm.textContent = f.name;
      const ct = document.createElement("span"); ct.className = "cc"; ct.textContent = f.count + " 張";
      b.append(nm, ct);
      b.addEventListener("click", () => selectFolder(f, b));
      chipEls.push(b);
      box.append(b);
    });
  }
  async function selectFolder(f, btn) {
    curFolder = f; curBtn = btn;
    chipEls.forEach((c) => c.setAttribute("aria-pressed", c === btn ? "true" : "false"));
    tileEls.clear();
    folderImgs = [];
    $("grid").replaceChildren();
    $("gall").disabled = $("grename").disabled = true;
    $("gtitle").textContent = "「" + f.name + "」內的照片";
    folderRaw = [];
    $("gcount").textContent = "";
    $("gempty").textContent = "讀取中…";
    let d;
    try {
      const r = await fetch("/api/images?folder=" + encodeURIComponent(f.rel), { cache: "no-store" });
      if (!r.ok) throw new Error("http " + r.status);
      d = await r.json();
    } catch (e) {
      $("gempty").textContent = "讀取這個資料夾失敗，請按「重新掃描」再試。";
      return;
    }
    folderRaw = d.images;
    if (!folderRaw.length) { folderImgs = []; $("gempty").textContent = "這個資料夾裡沒有圖片檔。"; return; }
    $("gempty").textContent = "";
    renderTiles();
  }
  function fmtDate(sec) {
    if (!sec) return "";
    const d = new Date(sec * 1000), p = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function sortImgs(list) {
    const mode = $("gsort").value;
    const byName = (a, b) => a.sub.localeCompare(b.sub, undefined, { numeric: true, sensitivity: "base" });
    const out = list.slice();
    if (mode === "name") return out.sort(byName);
    const dir = mode === "mtime-asc" ? 1 : -1;
    return out.sort((a, b) => (a.mtime - b.mtime) * dir || byName(a, b));
  }
  function renderTiles() {
    tileEls.clear();
    $("grid").replaceChildren();
    folderImgs = sortImgs(folderRaw);
    const frag = document.createDocumentFragment();
    folderImgs.forEach((e) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "tile"; b.setAttribute("aria-pressed", "false"); b.title = e.sub + "\n" + fmtDate(e.mtime);
      const img = document.createElement("img");
      img.src = "/thumb/" + enc(e.path) + "?w=360"; img.alt = e.sub; img.loading = "lazy"; img.decoding = "async";
      const cap = document.createElement("span"); cap.className = "cap";
      const cn = document.createElement("span"); cn.textContent = e.sub;
      const cd = document.createElement("span"); cd.className = "cd"; cd.textContent = fmtDate(e.mtime);
      cap.append(cn, cd);
      const badge = document.createElement("span"); badge.className = "badge";
      b.append(img, cap, badge);
      b.addEventListener("click", () => toggleEntry(e));
      tileEls.set(e.path, { btn: b, badge });
      frag.append(b);
    });
    $("grid").append(frag);
    $("gall").disabled = $("grename").disabled = false;
    updateGallery();
  }
  function updateGallery() {
    if (!tileEls.size) return;
    const idx = new Map(items.filter((it) => it.key).map((it) => [it.key, items.indexOf(it)]));
    let added = 0;
    tileEls.forEach((t, key) => {
      const i = idx.get(key);
      const on = i !== undefined;
      if (on) added++;
      t.btn.setAttribute("aria-pressed", on ? "true" : "false");
      t.badge.textContent = on ? String(i + 1) : "";
    });
    $("gcount").textContent = folderImgs.length + " 張，已加入合併 " + added + " 張";
  }
  async function fetchEntry(e) {
    const r = await fetch("/file/" + enc(e.path));
    if (!r.ok) throw new Error(e.name);
    const b = await r.blob();
    const ext = (e.name.split(".").pop() || "png").toLowerCase().replace("jpg", "jpeg");
    const type = b.type && b.type.startsWith("image/") ? b.type : "image/" + ext;
    const f = new File([b], e.name, { type });
    f._key = e.path;
    return f;
  }
  async function toggleEntry(e) {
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
    const todo = folderImgs.filter((e) => !have.has(e.path));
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

  /* ---------- rename by order (start_merger.py renames the real files) ---------- */
  const extOf = (n) => { const i = n.lastIndexOf("."); return i > 0 ? n.slice(i) : ""; };
  async function post(url, body) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "image-merger" },
        body: JSON.stringify(body || {}),
      });
      const data = await r.json().catch(() => ({}));
      return { ok: r.ok, data };
    } catch (e) {
      return { ok: false, data: { error: "連不上 start_merger.py，請確認它還在執行。" } };
    }
  }
  async function refreshState() {
    try {
      const r = await fetch("/api/rename/state", { cache: "no-store" });
      $("gundo").disabled = !(await r.json()).available;
    } catch (e) {
      $("gundo").disabled = true;
    }
  }
  function remapItems(list) {
    const map = new Map(list.map((x) => [x.from, x]));
    items.forEach((it) => {
      const m = it.key && map.get(it.key);
      if (m) { it.key = m.to; it.name = m.name; }
    });
    renderList();
  }
  async function renameFolder() {
    if (!curFolder || !folderImgs.length) return;
    const base = curFolder.rel ? curFolder.name : rootName;
    const ordered = folderRaw.slice().sort((a, b) => (a.mtime - b.mtime) || a.sub.localeCompare(b.sub, undefined, { numeric: true, sensitivity: "base" }));
    const plan = ordered.map((e, i) => ({ from: e.sub, to: base + "-" + (i + 1) + extOf(e.name) }));
    const lines = plan.slice(0, 3).map((p) => "  " + p.from + "  →  " + p.to);
    if (plan.length > 4) lines.push("  …");
    if (plan.length > 3) lines.push("  " + plan[plan.length - 1].from + "  →  " + plan[plan.length - 1].to);
    if (!confirm("要把「" + base + "」內的 " + plan.length + " 張照片，依修改日期從最舊到最新（最舊的是 1）改名嗎？\n\n" +
        lines.join("\n") + "\n\n檔案會直接在你的電腦上改名。改完後可以按「復原改名」還原；改名紀錄也會寫進 rename_log.jsonl。")) return;
    $("grename").disabled = true;
    setNote("改名中…");
    const { ok, data } = await post("/api/rename", { folder: curFolder.rel, paths: ordered.map((e) => e.path) });
    if (!ok) {
      setNote(data.error || "改名失敗。", true);
      $("grename").disabled = false;
      return;
    }
    remapItems(data.renamed);
    setNote(data.renamed.length ? "已改名 " + data.renamed.length + " 張。不滿意可以按「復原改名」。" : "名稱本來就是這樣，沒有需要改的。");
    refreshState();
    await selectFolder(curFolder, curBtn);
  }
  async function undoRename() {
    if (!confirm("要復原上一次的改名嗎？檔案會改回原本的名稱。")) return;
    $("gundo").disabled = true;
    const { ok, data } = await post("/api/rename/undo");
    if (!ok) {
      setNote(data.error || "復原失敗。", true);
      refreshState();
      return;
    }
    remapItems(data.restored);
    setNote("已復原 " + data.restored.length + " 張的名稱。");
    refreshState();
    if (curFolder) await selectFolder(curFolder, curBtn);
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
  $("gap").addEventListener("input", render);
  $("bg").addEventListener("input", render);
  $("fmt").addEventListener("change", () => { $("ext").textContent = "." + FMT[$("fmt").value].ext; });
  $("dice").addEventListener("click", () => { $("fname").value = rand(); });
  $("download").addEventListener("click", download);
  $("fscan").addEventListener("click", loadFolders);
  $("gall").addEventListener("click", addAll);
  $("gsort").addEventListener("change", () => { if (folderRaw.length) renderTiles(); });
  $("gnone").addEventListener("click", clearItems);
  $("grename").addEventListener("click", renameFolder);
  $("gundo").addEventListener("click", undoRename);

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
  if (location.protocol === "file:") {
    $("gempty").textContent = "這個頁面是直接用檔案開啟的，無法讀取資料夾。請先執行 start_merger.py，再用它顯示的網址（http://127.0.0.1:…）開啟。";
    $("fscan").disabled = true;
  } else {
    loadFolders();
  }
})();
