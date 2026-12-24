/* 首頁：顯示掃描到的資料夾總覽 */
(async function () {
  "use strict";
  const { $, getJSON, isFile } = Tool;
  const sum = $("summary"), box = $("overview");

  if (isFile) { sum.textContent = Tool.FILE_MSG; return; }
  try {
    const d = await getJSON("/api/folders");
    const dirs = d.folders.filter((f) => f.rel !== "");
    const photos = d.folders.reduce((a, f) => a + f.count, 0);
    if (!d.folders.length) {
      sum.textContent = "「" + d.root + "」這一層還沒有資料夾或圖片。把照片資料夾放到和 start_merger.py 同一層，再重新整理這個頁面。";
      return;
    }
    sum.textContent = "掃描位置：「" + d.root + "」這一層，共 " + dirs.length + " 個資料夾、" + photos + " 張照片。";
    d.folders.forEach((f) => {
      const li = document.createElement("li");
      li.className = "chip static";
      const nm = document.createElement("span"); nm.className = "cn"; nm.textContent = f.name;
      const ct = document.createElement("span"); ct.className = "cc"; ct.textContent = f.count + " 張";
      li.append(nm, ct);
      box.append(li);
    });
  } catch (e) {
    sum.textContent = Tool.NO_SERVER;
  }
})();
