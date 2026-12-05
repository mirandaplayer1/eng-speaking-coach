// 每日 10 分鐘：課程放在 lessons.json（每課一個日期），App 打開就顯示今天那一課。
// 題型：text（說明）、blanks（點選填空，立刻對答案）、say（跟讀，用 Azure 評分）、write（自己寫，看參考寫法，也可以唸自己寫的句子評分）。
// 完成紀錄和寫的內容存在這台手機；有登入帳號的話會跟著帳號同步（sync.js）。
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const md = s => esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(.+?)\*/g, "<i>$1</i>").replace(/~~(.+?)~~/g, "<s>$1</s>")
    .split(/\n\n+/).map(p => {
      // 一段裡可以混一般文字和清單：連續的「- 」或「1. 」行合成一個清單
      let out = "", list = null, buf = [];
      const flush = () => { if (buf.length) { out += `<p>${buf.join("<br>")}</p>`; buf = []; } if (list) { out += `<${list.t}>${list.items.map(x => `<li>${x}</li>`).join("")}</${list.t}>`; list = null; } };
      p.split("\n").forEach(r => {
        const m = r.match(/^(- |\d+\. )(.*)$/), t = m ? (m[1] === "- " ? "ul" : "ol") : null;
        if (t) { if (buf.length || (list && list.t !== t)) flush(); list = list || { t, items: [] }; list.items.push(m[2]); }
        else { if (list) flush(); buf.push(r); }
      });
      flush(); return out;
    }).join("");

  let lessons = [], idx = -1, st = null; // st: { picks:{}, checked:{}, shown:{} } 只在畫面開著時用
  let done = load("lesson-done", {}), writes = load("lesson-writes", {});
  const today = () => ymd(new Date());

  // 今天的課：有今天日期就用；不然用最近一堂還沒做完的過去的課；都做完就從頭複習
  function todayIdx() {
    const t = today();
    const i = lessons.findIndex(l => l.date === t);
    if (i >= 0) return i;
    const past = lessons.map((l, i) => i).filter(i => lessons[i].date <= t);
    const open = past.filter(i => !done[lessons[i].date]);
    if (open.length) return open[open.length - 1];
    return past.length ? past[Math.floor(Date.now() / 864e5) % past.length] : 0;
  }
  function streak() {
    let n = 0; const d = new Date();
    if (!done[ymd(d)]) d.setDate(d.getDate() - 1);
    while (done[ymd(d)]) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  function card() {
    if (!lessons.length) return "";
    const l = lessons[todayIdx()], ok = !!done[l.date], s = streak();
    return `<button class="today${ok ? " ok" : ""}" data-lesson="${todayIdx()}">
      <span class="today-k">今日 10 分鐘 · ${esc(l.kind)}${s ? ` · 連續 ${s} 天` : ""}</span>
      <b>${esc(l.title)}</b>
      <span class="today-go">${ok ? "今天完成了 ✓ 再看一次" : "開始 ›"}</span></button>`;
  }

  function blockHtml(b, k) {
    if (b.type === "text") return `<div class="lz-text">${md(b.md)}</div>`;
    if (b.type === "blanks") {
      const items = b.items.map((it, j) => {
        let n = 0;
        const q = esc(it.q).replace(/___/g, () => {
          const m = n++, key = `${k}.${j}.${m}`, pick = st.picks[key], chk = st.checked[`${k}.${j}`];
          const cls = chk ? (pick === it.a[m] ? " right" : " wrong") : "";
          return `<span class="gap${cls}">${pick ? esc(pick) : "＿＿"}</span>`;
        });
        const opts = (it.opts || []).map((o, m) => `<div class="lz-opts">${it.opts.length > 1 ? `<small>空格 ${m + 1}</small>` : ""}${o.map(x => `<button class="chip" data-pick="${k}.${j}.${m}" data-v="${esc(x)}" aria-pressed="${st.picks[`${k}.${j}.${m}`] === x}">${esc(x)}</button>`).join("")}</div>`).join("");
        const chk = st.checked[`${k}.${j}`], all = it.a.every((a, m) => st.picks[`${k}.${j}.${m}`] === a);
        return `<div class="lz-q"><p class="lz-qt"><span class="lz-n">${j + 1}</span>${q}</p>${chk ? "" : opts}
          ${chk ? `<div class="lz-ans ${all ? "good" : "bad"}"><b>${all ? "答對了" : "正確答案：" + it.a.map(esc).join("、")}</b><p>${esc(it.why || "")}</p>${all ? "" : `<button class="del" data-retry="${k}.${j}">再試一次</button>`}</div>`
            : `<button class="pill" data-check="${k}.${j}"${it.a.every((a, m) => st.picks[`${k}.${j}.${m}`]) ? "" : " disabled"}>對答案</button>`}</div>`;
      }).join("");
      return `<h3 class="lz-h">${esc(b.title || "填空")}</h3>${items}`;
    }
    if (b.type === "say") {
      return `<h3 class="lz-h">${esc(b.title || "跟讀")}</h3><div class="lz-say${b.words ? " words" : ""}">${b.items.map(t => `<span>${esc(t)}</span>`).join("")}</div>
        <button class="big" data-saygo="${k}">${b.words ? "唸這些字，逐字評分" : `跟讀這 ${b.items.length} 句，逐句評分`}</button>`;
    }
    if (b.type === "write") {
      const key = lessons[idx].date + "." + k, v = writes[key] || "";
      return `<h3 class="lz-h">寫寫看</h3><p>${esc(b.prompt)}</p>
        <textarea class="lz-w" data-wkey="${esc(key)}" rows="${b.hint ? 5 : 3}" placeholder="${esc(b.hint || "用英文寫在這裡")}">${esc(v)}</textarea>
        <div class="lz-row">${b.speak ? `<button class="pill" data-wsay="${k}"${v.trim() ? "" : " disabled"}>唸我寫的，逐句評分</button>` : ""}${b.sample ? `<button class="pill" data-sample="${k}">${st.shown[k] ? "收起參考寫法" : "看參考寫法"}</button>` : ""}</div>
        ${st.shown[k] && b.sample ? `<div class="lz-sample">${b.sample.map(esc).join("<br>")}<button class="del" data-saysample="${k}">跟讀參考寫法</button></div>` : ""}`;
    }
    return "";
  }

  function draw(keepScroll) {
    const el = $("#lesson"), l = lessons[idx];
    const body = el.querySelector(".sh-body"), y = keepScroll && body ? body.scrollTop : 0;
    const ok = !!done[l.date];
    el.innerHTML = `<div class="sh-top"><button class="x" data-lclose aria-label="關閉">×</button>
        <b class="sh-title">${l.date === today() ? "今日 10 分鐘" : esc(l.date.slice(5).replace("-", "/"))}</b>
        <button class="x" data-lnav="-1" aria-label="前一課"${idx > 0 ? "" : " disabled"}>‹</button><button class="x" data-lnav="1" aria-label="下一課"${idx < lessons.length - 1 && lessons[idx + 1].date <= today() ? "" : " disabled"}>›</button></div>
      <div class="sh-body lz"><div class="lz-kind">${esc(l.kind)}</div><h1 class="lz-title">${esc(l.title)}</h1>
        ${l.blocks.map(blockHtml).join("")}
        <button class="big${ok ? " secondary" : ""}" data-ldone style="margin-top:28px">${ok ? "已完成 ✓" : "完成今天的練習"}</button></div>`;
    el.hidden = false; document.getElementById("tabs").hidden = true;
    el.querySelector(".sh-body").scrollTop = y;
  }
  function open(i) { idx = i; st = { picks: {}, checked: {}, shown: {} }; draw(); }
  function close() { const el = $("#lesson"); if (!el || el.hidden) return; el.hidden = true; el.innerHTML = ""; document.getElementById("tabs").hidden = false; window.dispatchEvent(new Event("lessons-ready")); }
  const items = (ts, words, l) => ts.map(t => ({ t, word: !!words, label: "今日 · " + l.title }));
  const sentences = s => (s.match(/[^.!?\n]+[.!?]?/g) || []).map(x => x.trim()).filter(x => /[a-z]/i.test(x));

  document.addEventListener("click", e => {
    const t = e.target.closest("button"); if (!t) return;
    const d = t.dataset;
    if (d.lesson != null) return open(+d.lesson);
    if (!t.closest("#lesson")) return;
    const l = lessons[idx];
    if ("lclose" in d) return close();
    if (d.lnav) { open(idx + +d.lnav); return; }
    if (d.pick) { st.picks[d.pick] = d.v; return draw(true); }
    if (d.check) { st.checked[d.check] = true; return draw(true); }
    if (d.retry) { delete st.checked[d.retry]; Object.keys(st.picks).forEach(k => k.startsWith(d.retry + ".") && delete st.picks[k]); return draw(true); }
    if (d.saygo != null) { const b = l.blocks[+d.saygo]; return App.drill(items(b.items, b.words, l)); }
    if (d.sample != null) { st.shown[d.sample] = !st.shown[d.sample]; return draw(true); }
    if (d.saysample != null) return App.drill(items(l.blocks[+d.saysample].sample, false, l));
    if (d.wsay != null) { const s = sentences(writes[l.date + "." + d.wsay] || ""); if (!s.length) return App.toast("先用英文寫一句"); return App.drill(items(s, false, l)); }
    if ("ldone" in d) { done[l.date] = Date.now(); store("lesson-done", done); App.toast(streak() > 1 ? `完成！連續 ${streak()} 天` : "完成！明天見"); return close(); }
  });
  document.addEventListener("input", e => {
    const k = e.target.dataset && e.target.dataset.wkey; if (!k) return;
    writes[k] = e.target.value; store("lesson-writes", writes);
    const b = e.target.parentElement.querySelector("[data-wsay]"); if (b) b.disabled = !e.target.value.trim();
  });
  window.addEventListener("sync-auth", () => { done = load("lesson-done", {}); writes = load("lesson-writes", {}); });
  window.addEventListener("sync-pulled", () => { done = load("lesson-done", done); writes = load("lesson-writes", writes); });
  window.addEventListener("drill-closed", () => { if (idx >= 0 && !$("#lesson").hidden) document.getElementById("tabs").hidden = true; });

  fetch("lessons.json", { cache: "no-cache" }).then(r => r.json()).then(j => {
    lessons = (j.lessons || []).filter(l => l.date && l.blocks).sort((a, b) => a.date < b.date ? -1 : 1);
    window.dispatchEvent(new Event("lessons-ready"));
    if (/[?&]lesson=today/.test(location.search) || location.hash === "#today") open(todayIdx());
  }).catch(() => {});

  window.Lesson = { card, open: i => open(i ?? todayIdx()), close };
})();
