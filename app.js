(function () {
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const cls = s => s == null ? "n" : s >= 80 ? "g" : s >= 60 ? "m" : "b";
const col = s => s >= 80 ? "var(--good)" : s >= 60 ? "var(--mid)" : "var(--bad)";
const catOf = id => CATS.find(c => c.id === id);
const ytSearch = q => "https://www.youtube.com/results?search_query=" + encodeURIComponent(q);
const IC = {
  spk: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg>',
  slow: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  play2: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 5l12 7-12 7z" fill="currentColor" stroke="none"/></svg>',
  ab: '<svg viewBox="0 0 24 24"><path d="M4 7h13l-3-3M20 17H7l3 3"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="#fff"><circle cx="12" cy="12" r="11" fill="rgb(0 0 0/.45)"/><path d="M10 8l6 4-6 4z"/></svg>'
};

let S = { tab: "practice", cat: CATS[0].id, kind: "sent", vcat: "mine" };
let stats = load("stats", { ph: {}, items: {}, days: {} });
let myVids = load("my-videos", []);
let prefs = load("prefs", { rate: 1, demo: false });
let ses = null; // {items, i, state, result, sel}

function toast(t) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 2600); }

/* ---------- TTS ---------- */
let voice = null;
function pickVoice() { const vs = speechSynthesis.getVoices(); voice = vs.find(v => /Samantha|Ava|Allison/.test(v.name) && /en-US/.test(v.lang)) || vs.find(v => v.lang === "en-US") || null; }
try { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; } catch (e) {}
// 示範語音。有 Azure 金鑰就用 Azure 的真人感語音（iPhone 上比內建語音穩，也比較自然）；沒有或失敗就用手機內建語音。
// iPhone Safari 的內建語音有幾個坑：cancel() 後馬上 speak() 會被吞掉、utterance 被回收就不會觸發 onend、有時卡在暫停。
// 所以：只在真的在唸的時候才 cancel、保留 utterance、先 resume()，並且設看門狗：播不出來就提示，畫面不會卡在「AI 示範中…」。
const ttsAudio = new Audio(); ttsAudio.playsInline = true;
const ttsCache = new Map(); let ttsJob = 0, keepU = null;
const SILENT = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
function unlockTts() { if (ttsAudio.dataset.ok) return; try { ttsAudio.src = SILENT; const p = ttsAudio.play(); p && p.then(() => { ttsAudio.dataset.ok = 1; }).catch(() => {}); } catch (e) {} }
async function azureTts(t, slow) {
  const c = Azure.getCreds() || {}; if (!c.key || !c.region) return null;
  const k = (slow ? "s|" : "n|") + t; if (ttsCache.has(k)) return ttsCache.get(k);
  const x = t.replace(/[&<>]/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[m]));
  const rate = Math.round(((slow ? .7 : 1) * prefs.rate - 1) * 100);
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await fetch(`https://${c.region}.tts.speech.microsoft.com/cognitiveservices/v1`, { method: "POST", signal: ctl.signal,
      headers: { "Ocp-Apim-Subscription-Key": c.key, "Content-Type": "application/ssml+xml", "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3" },
      body: `<speak version="1.0" xml:lang="en-US"><voice name="en-US-AvaMultilingualNeural"><prosody rate="${rate}%">${x}</prosody></voice></speak>` });
    if (!r.ok) return null;
    const blob = await r.blob(); if (!blob.size) return null;
    const url = URL.createObjectURL(blob); ttsCache.set(k, url); return url;
  } catch (e) { return null; } finally { clearTimeout(tm); }
}
function stopTts() { ttsJob++; try { ttsAudio.pause(); } catch (e) {} try { if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel(); } catch (e) {} }
function browserTts(t, slow, end, job) {
  let started = false, ended = false;
  const fin = ok => { if (ended || job !== ttsJob) return; ended = true; end(ok); };
  try {
    const go = () => {
      if (job !== ttsJob) return;
      const u = new SpeechSynthesisUtterance(t); keepU = u;
      u.lang = "en-US"; if (voice) u.voice = voice; u.rate = (slow ? .7 : 1) * prefs.rate;
      u.onstart = () => { started = true; };
      u.onend = () => fin(true); u.onerror = () => fin(started);
      try { speechSynthesis.resume(); } catch (e) {}
      speechSynthesis.speak(u);
    };
    if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); setTimeout(go, 80); } else go();
  } catch (e) { return fin(false); }
  setTimeout(() => { if (!started) { try { speechSynthesis.cancel(); } catch (e) {} fin(false); } }, 2500);          // 2.5 秒都沒開始：當作播不出來
  setTimeout(() => fin(true), 2500 + t.split(/\s+/).length * 700 / ((slow ? .7 : 1) * prefs.rate));            // onend 沒來也不要卡住
}
function say(t, slow, then, gap) {
  stopAudio(); stopTts();
  const job = ttsJob;
  const end = ok => { if (job !== ttsJob) return; if (!ok) toast("示範語音沒有播出來。檢查手機有沒有靜音，再按一次「聽示範」"); if (then) setTimeout(then, gap ?? 350); };
  const hasKey = !!(Azure.getCreds() || {}).key;
  if (hasKey) unlockTts();   // 在點擊當下解鎖播放器，等一下 Azure 的聲音回來才播得出來
  if (!hasKey) return browserTts(t, slow, end, job);
  azureTts(t, slow).then(url => {
    if (job !== ttsJob) return;
    if (!url) return browserTts(t, slow, end, job);
    ttsAudio.src = url; ttsAudio.onended = () => end(true);
    ttsAudio.play().catch(() => { if (job === ttsJob) browserTts(t, slow, end, job); });
  });
}

// 每一題先由 AI 唸一次，唸完提示換你說（設定裡可以關掉）
function modelFirst() {
  if (!ses || prefs.autoplay === false) return;
  const i = ses.i; ses.cue = "model"; drawSheet();
  say(ses.items[i].t, false, () => { if (ses && ses.i === i && ses.cue === "model") { ses.cue = "you"; if (ses.state === "idle") drawSheet(); } });
}

/* ---------- 我的錄音：IndexedDB 保存，每句留最近 10 次 ---------- */
const player = new Audio(); let playUrl = null, playEnd = null;
player.addEventListener("timeupdate", () => { if (playEnd != null && player.currentTime >= playEnd) { player.pause(); playEnd = null; } });
function stopAudio() { try { player.pause(); } catch (e) {} }
let loaded = null;   // 現在放在播放器裡的那段錄音
// 先把錄音放進播放器（還不播）。「示範→我」在示範還在唸的時候就先放好，示範一唸完可以馬上接
function prime(blob) {
  if (!blob || blob === loaded) return;
  if (playUrl) URL.revokeObjectURL(playUrl);
  playUrl = URL.createObjectURL(blob); player.src = playUrl; loaded = blob;
  try { player.load(); } catch (e) {}
}
function playBlob(blob, t0, t1) {
  if (!blob) return toast("找不到這次錄音");
  stopTts();
  prime(blob);
  const go = () => { if (t0 != null) player.currentTime = Math.max(0, t0 - .08); else if (player.currentTime) player.currentTime = 0; playEnd = t1 != null ? t1 + .12 : null; player.play().catch(() => toast("無法播放，請再按一次")); };
  if (t0 != null && player.readyState < 1) player.addEventListener("loadedmetadata", go, { once: true }); else go();
}
// 播我的整句，但是跳過開頭和結尾沒講話的空白（從第一個字開始，到最後一個字結束）
function playMine(r) {
  if (!r) return toast("找不到這次錄音");
  const ws = (r.words || []).filter(w => w.t0 != null && w.t1 != null && w.err !== "Omission");
  ws.length ? playBlob(r.audio, ws[0].t0, ws[ws.length - 1].t1 + .15) : playBlob(r.audio);
}
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => { const q = indexedDB.open("coach", 1); q.onupgradeneeded = () => { const os = q.result.createObjectStore("recs", { keyPath: "id", autoIncrement: true }); os.createIndex("ref", "ref"); }; q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  return dbp;
}
// 錄音只給錄的那個帳號看。以前沒標帳號的舊錄音，歸給這台手機上最早建立的帳號
function mineRec(r) {
  if (!window.Sync || !Sync.signedIn()) return true;
  return r.uid ? r.uid === Sync.uid() : Sync.recsOwner() === Sync.uid();
}
// 舊的單字錄音：總分改用準確度（跟新的規則一樣）
function fixOld(x) { if (x.result && x.result.scores && Azure.isShort(x.ref)) { x.result.scores = Azure.shortFix(x.ref, x.result.scores); x.score = x.result.scores.pron; } return x; }
async function recsFor(ref) {
  try { const d = await db(); return await new Promise(res => { const q = d.transaction("recs").objectStore("recs").index("ref").getAll(ref); q.onsuccess = () => res(q.result.filter(mineRec).map(fixOld).sort((a, b) => b.ts - a.ts)); q.onerror = () => res([]); }); } catch (e) { return []; }
}
async function saveRec(r) {
  try {
    const d = await db(), rec = { uid: window.Sync && Sync.uid() || null, ref: r.reference, ts: Date.now(), score: r.scores.pron, audio: r.audio, words: r.words.map(w => ({ w: w.w, t0: w.t0, t1: w.t1 })), result: { reference: r.reference, heard: r.heard, scores: r.scores, words: r.words } };
    await new Promise(res => { const tx = d.transaction("recs", "readwrite"); tx.objectStore("recs").add(rec); tx.oncomplete = res; tx.onerror = res; });
    const all = await recsFor(r.reference);
    if (all.length > 10) { const tx = d.transaction("recs", "readwrite"); all.slice(10).forEach(x => tx.objectStore("recs").delete(x.id)); }
  } catch (e) { toast("錄音沒有存起來（瀏覽器儲存空間不足？）"); }
}
const fmtTime = ts => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

/* ---------- 題目 ---------- */
function weakest() {
  const arr = Object.entries(stats.ph).filter(([, v]) => v.n >= 2).map(([p, v]) => ({ p, avg: v.s / v.n })).sort((a, b) => a.avg - b.avg);
  return arr;
}
function itemsFor(cat, kind) {
  if (kind === "scene") return SCENES.map(t => ({ t, cat: null }));
  if (cat === "weak") {
    const w = weakest().slice(0, 3).map(x => TIPS[x.p] && TIPS[x.p].cat).filter(Boolean);
    const cats = [...new Set(w)];
    if (!cats.length) return itemsFor(CATS[0].id, kind);
    return cats.flatMap(c => itemsFor(c, kind).slice(0, kind === "word" ? 4 : 2));
  }
  const c = catOf(cat);
  return kind === "word" ? c.words.map(t => ({ t, cat: c.id, word: true })) : c.sentences.map(([t, ipa]) => ({ t, ipa, cat: c.id }));
}

/* ---------- 主畫面 ---------- */
function circles(list, sel, attr) {
  return `<div class="circles">${list.map(c => `<button class="circ" data-${attr}="${c.id}" aria-pressed="${c.id === sel}"><i style="background:${c.color}">${esc(c.name)}</i>${esc(c.zh)}</button>`).join("")}</div>`;
}
function vPractice() {
  const hasWeak = weakest().length > 0;
  const list = (hasWeak ? [{ id: "weak", name: "弱", zh: "我的弱點", color: "#1c1c26" }] : []).concat(CATS);
  if (S.cat === "weak" && !hasWeak) S.cat = CATS[0].id;
  const c = S.cat === "weak" ? { zh: "我的弱點", color: "#1c1c26", what: "從你分數最低的音挑題目：" + weakest().slice(0, 3).map(x => "/" + x.p + "/").join("、") } : catOf(S.cat);
  const items = itemsFor(S.cat, S.kind);
  const kinds = [["sent", "句子"], ["word", "單字"], ["scene", "我的情境"]];
  const banner = !(Azure.getCreds() || {}).key ? `<div class="banner"><span>${prefs.demo ? "目前是<b>示範模式</b>：分數是假的，用來先看看怎麼用。" : "還沒設定 Azure 金鑰，錄音不能評分。"}</span><button class="pill" data-gotab="settings">設定金鑰 ›</button></div>` : "";
  const vids = S.kind !== "scene" && c.videos ? `<div class="tvids">${c.videos.map(([t, q]) => `<a href="${ytSearch(q)}" target="_blank" rel="noopener">${IC.play2}${esc(t)}</a>`).join("")}</div>` : "";
  return `${banner}<h1>練習</h1>${window.Lesson ? Lesson.card() : ""}${circles(list, S.cat, "cat")}
  <div class="chips">${kinds.map(([k, n]) => `<button class="chip" data-kind="${k}" aria-pressed="${k === S.kind}">${n}</button>`).join("")}</div>
  <div class="hero"><div class="bar" style="background:${S.kind === "scene" ? "var(--blue)" : c.color}"></div>
    <h3>${S.kind === "scene" ? "創業者會用到的句子" : esc(c.zh)}</h3>
    <p>${S.kind === "scene" ? "自我介紹、約會議、點咖啡。重音和語調也會被評分。" : esc(c.what)}</p>
    ${vids}<button class="big" data-start="0">${IC.mic.replace("<svg", '<svg width="22" height="22" fill="none" stroke="#fff" stroke-width="2.2"')}開始 ${items.length} 題</button>
  </div>
  <h2>題目</h2>
  <div class="list">${items.map((it, i) => { const s = stats.items[it.t]; return `<button class="item" data-start="${i}"><span>${esc(it.t)}</span><em class="badge ${cls(s)}">${s ?? "—"}</em></button>`; }).join("")}</div>`;
}
function vVideos() {
  return `<h1>影片跟讀</h1>
  <div class="add"><input id="vurl" inputmode="url" placeholder="貼上 YouTube 影片連結" autocomplete="off"><button class="small" id="vadd">加入</button></div>
  ${myVids.length ? `<div class="list">${myVids.map((v, i) => `<div class="vrow"><button class="vcard" data-shadow="${i}" style="width:100%;text-align:left"><span class="thumb"><img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" alt="">${IC.play}</span><span><b>${esc(v.title || "YouTube 影片")}</b><small>${v.title ? "點開逐句跟讀" : "點開產生逐句字幕"}</small></span></button><button class="del" data-del="${i}">${v.sure ? "再按一次移除" : "移除"}</button></div>`).join("")}</div>`
    : `<div class="hint" style="text-align:center">還沒有影片。貼上一個英文 YouTube 連結，會產生逐句字幕，點一句就能聽原聲、跟讀、評分。</div>`}`;
}
function vStats() {
  const days = Object.keys(stats.days).length, today = stats.days[new Date().toISOString().slice(0, 10)] || 0;
  const scored = Object.values(stats.items); const avg = scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null;
  const w = weakest().slice(0, 8);
  return `<h1>紀錄</h1>
  <div class="statbig"><div><b>${today}</b><span>今天練習</span></div><div><b>${days}</b><span>練習天數</span></div><div><b>${avg ?? "—"}</b><span>平均分數</span></div></div>
  <h2>最弱的音</h2>
  ${w.length ? `<div class="list">${w.map(x => { const a = Math.round(x.avg), t = TIPS[x.p]; return `<button class="pbar" data-weak="${esc(t && t.cat || "")}"><b>/${esc(x.p)}/</b><i><span style="width:${a}%;background:${col(a)}"></span></i><em style="color:${col(a)}">${a}</em><small>${esc(t ? t.n : "")}${t && t.cat ? "　點我練習 ›" : ""}</small></button>`; }).join("")}</div>`
    : `<div class="hint">練幾題之後，這裡會列出你分數最低的音素。</div>`}
  <p class="mute" style="margin-top:16px">${window.Sync && Sync.signedIn() ? "紀錄跟著你的帳號（" + esc(Sync.email()) + "）。錄音只留在這台手機。" : "紀錄只存在這台 iPhone 的 Safari 裡。到「設定」登入帳號，換手機也還在。"}</p>`;
}
function vSettings() {
  const c = Azure.getCreds() || {};
  const regions = [["eastasia", "East Asia（香港）"], ["southeastasia", "Southeast Asia（新加坡）"], ["japaneast", "Japan East"], ["westus2", "West US 2"], ["eastus", "East US"], ["westeurope", "West Europe"]];
  return `<h1>設定</h1>
  ${window.Sync ? Sync.card() : ""}
  <div class="hero">
    <h3 style="font-size:20px">Azure 語音金鑰</h3>
    <p>發音評分用 Azure Speech。金鑰跟著你的帳號，換手機登入就有，只有你讀得到。</p>
    <div class="field"><label for="key">金鑰（Key）</label><input id="key" type="password" autocomplete="off" value="${esc(c.key || "")}" placeholder="貼上 KEY 1"></div>
    <div class="field"><label for="region">區域（Region）</label><select id="region">${regions.map(([v, n]) => `<option value="${v}"${(c.region || "eastasia") === v ? " selected" : ""}>${n}</option>`).join("")}</select></div>
    <button class="big" id="savekey">儲存並測試</button>
    <p id="keymsg" style="margin:10px 0 0"></p>
  </div>
  <h2>還沒有金鑰？</h2>
  <ol class="steps"><li>到 portal.azure.com 登入，搜尋「Speech」並建立</li><li>定價層選 Free F0，區域選 East Asia</li><li>建好後點「Keys and Endpoint」，複製 KEY 1 和 Location</li></ol>
  <p class="mute">Free F0 每月 5 小時音訊免費，每天練 10 分鐘大約剛好。</p>
  <h2>其他</h2>
  <div class="field"><label for="rate">示範語速</label><select id="rate">${[[.8, "慢"], [1, "正常"], [1.15, "快"]].map(([v, n]) => `<option value="${v}"${prefs.rate == v ? " selected" : ""}>${n}</option>`).join("")}</select></div>
  <label class="item" style="cursor:pointer"><span>每題先由 AI 唸一次</span><input type="checkbox" id="autoplay" style="width:24px;height:24px"${prefs.autoplay !== false ? " checked" : ""}></label>
  <label class="item" style="cursor:pointer"><span>示範模式（沒有金鑰時，用假的分數先試用）</span><input type="checkbox" id="demo" style="width:24px;height:24px"${prefs.demo ? " checked" : ""}></label>
  <button class="big secondary" id="reset" style="margin-top:14px">清除練習紀錄</button>`;
}
function render() {
  $("#app").innerHTML = { practice: vPractice, videos: vVideos, stats: vStats, settings: vSettings }[S.tab]();
  document.querySelectorAll(".tabs button").forEach(b => b.toggleAttribute("aria-current", false) || (b.dataset.tab === S.tab && b.setAttribute("aria-current", "page")));
}

/* ---------- 練習畫面 ---------- */
function start(i, items) {
  ses = { items: items || itemsFor(S.cat, S.kind), i, state: "idle", result: null, sel: null };
  $("#sheet").hidden = false; $("#tabs").hidden = true; drawSheet(); loadHist(); modelFirst();
}
async function loadHist() { if (!ses) return; const ref = ses.items[ses.i].t, h = await recsFor(ref); if (ses && ses.items[ses.i].t === ref && ses.state === "idle") { ses.hist = h; drawSheet(); } }
function close() { Azure.cancel(); stopAudio(); ses = null; $("#sheet").hidden = true; const inLesson = !$("#lesson").hidden; $("#tabs").hidden = inLesson; if (inLesson) window.dispatchEvent(new Event("drill-closed")); else render(); }
function drawSheet() {
  const it = ses.items[ses.i], c = it.cat ? catOf(it.cat) : null, st = ses.state;
  const prog = ses.items.map((x, k) => `<i class="${k < ses.i ? "done" : k === ses.i ? "on" : ""}"></i>`).join("");
  let body;
  if (st === "result") body = `<p class="res-ref">${esc(it.t)}</p>` + resultView(ses.result, ses);
  else body = `<div class="cat-l" style="color:${c ? c.color : "var(--blue)"}">${esc(it.label || (c ? c.zh : "我的情境"))}</div>
    <div class="target${it.word ? " word" : ""}">${esc(it.t)}</div>${it.ipa ? `<p class="ipa"${it.word ? ' style="text-align:center"' : ""}>${esc(it.ipa)}</p>` : ""}
    <div class="listen"${it.word ? ' style="justify-content:center"' : ""}><button class="pill" data-say="0">${IC.spk}聽示範</button><button class="pill" data-say="1">${IC.slow}慢速</button></div>
    ${st === "idle" ? (ses.hist && ses.hist.length ? histView(ses.hist) : `<div class="hint">AI 會先唸一次，聽完再按下面的麥克風跟著唸。麥克風變紅、出現「請說」再開始唸。唸完停一下會自動結束，不用再按一次。你的聲音會存下來，之後可以跟示範對照。</div>`) : ""}
    ${st === "error" ? `<div class="fix"><h4>${esc(ses.err.message)}</h4>${ses.err.code === "no_key" || ses.err.code === "bad_key" ? `<div class="row"><button class="pill" data-gotab="settings">去設定</button><button class="pill" data-demo="1">先用示範模式</button></div>` : ""}</div>` : ""}`;
  const micCls = st === "listening" ? "on" : st === "processing" || st === "starting" ? "wait" : "";
  const status = { starting: "準備麥克風…先不要講", listening: "請說。唸完停一下就會自動結束", processing: "評分中…", result: "", idle: ses.cue === "model" ? "AI 示範中…" : ses.cue === "you" ? "換你說，按麥克風" : "", error: "" }[st];
  $("#sheet").innerHTML = `<div class="sh-top"><button class="x" data-close aria-label="關閉">×</button><div class="prog">${prog}</div></div>
  <div class="sh-body">${body}</div>
  <div class="sh-bot"><button class="side" data-say="0" aria-label="聽示範">${IC.spk}<span>示範</span></button>
    <div><button class="mic ${micCls}" id="rec" aria-label="${st === "listening" ? "停止" : "錄音"}">${IC.mic}</button><div class="status">${status || (st === "result" ? "再錄一次" : "")}</div></div>
    <button class="side" id="nextq" aria-label="下一題">${IC.next}<span>下一題</span></button></div>`;
}
function resultView(r, st, lb) {
  st = st || {}; lb = lb || { model: "示範" };
  const s = Azure.shortFix(r.reference, r.scores), R = 42, L = 2 * Math.PI * R;
  const ring = `<div class="ring"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="${R}" fill="none" stroke="var(--line)" stroke-width="10"/><circle cx="50" cy="50" r="${R}" fill="none" stroke="${col(s.pron)}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${L * s.pron / 100} ${L}"/></svg><b style="color:${col(s.pron)}">${s.pron}</b></div>`;
  const subs = [["準確", s.acc], ["流暢", s.flu], ["完整", s.comp], ["語調", s.pros]].filter(x => x[1] != null).map(([n, v]) => `<div><span>${n}</span><b style="color:${col(v)}">${v}</b></div>`).join("");
  const sel = st.sel ?? r.words.reduce((m, w, k) => (w.score < r.words[m].score ? k : m), 0);
  const words = r.words.map((w, k) => `<button class="wd ${cls(w.err === "Omission" ? 0 : w.score)}${k === sel ? " sel" : ""}" data-w="${k}">${esc(w.w)}</button>`).join("");
  const w = r.words[sel];
  let detail = "";
  if (w) {
    const phs = w.phon.map(p => `<span class="ph ${cls(p.score)}">${esc(p.p)}<small>${p.score}</small></span>`).join("");
    const bad = w.phon.filter(p => p.score < 70).sort((a, b) => a.score - b.score).slice(0, 2);
    const fixes = bad.map(p => {
      const t = TIPS[p.p], like = p.nbest.find(n => n.p !== p.p && n.score > p.score);
      const cat = t && t.cat ? catOf(t.cat) : null, vq = cat && cat.videos[0];
      return `<div class="fix"><h4>/${esc(p.p)}/ ${esc(t ? t.n : "")} 只有 ${p.score} 分${like ? `，聽起來像 /${esc(like.p)}/${ZHUYIN[like.p] ? "（" + esc(ZHUYIN[like.p]) + "）" : ""}` : ""}</h4><p>${esc(t ? t.how : "放慢速度，跟著示範把這個音單獨唸三次，再放回單字裡。")}</p>
      <div class="row"><button class="pill" data-sayw="${esc(w.w)}">${IC.spk}示範「${esc(w.w)}」</button>${vq ? `<a class="pill" style="text-decoration:none;color:inherit" href="${ytSearch(vq[1])}" target="_blank" rel="noopener">看教學影片 ›</a>` : ""}</div></div>`;
    }).join("");
    const errNote = w.err === "Omission" ? "這個字沒有被唸出來（漏掉了）。" : w.err === "Insertion" ? "多唸了這個字。" : w.prosody && w.prosody.Break && w.prosody.Break.ErrorTypes && w.prosody.Break.ErrorTypes.includes("UnexpectedBreak") ? "這個字前面停頓太久。" : "";
    detail = `<h2 style="margin-top:14px">${esc(w.w)} <span class="badge ${cls(w.score)}">${w.score}</span></h2>${errNote ? `<p class="mute">${errNote}</p>` : ""}<div class="phrow">${phs}</div>${r.audio && w.t0 != null ? `<div class="row" style="display:flex;gap:8px;margin-bottom:6px"><button class="pill" data-mineword="${sel}">${IC.play2}我唸的「${esc(w.w)}」</button><button class="pill" data-sayw="${esc(w.w)}">${IC.spk}示範</button></div>` : ""}${fixes || `<div class="fix good-box"><h4>這個字每個音都過關</h4><p>點其他紅色或黃色的字看細節。</p></div>`}`;
  }
  const prosNote = s.pros != null && s.pros < 70 ? `<div class="fix" style="border-left-color:var(--mid)"><h4>語調 ${s.pros} 分：太平了</h4><p>${esc(TIPS["ə"].how)} 重音節拉長、音高一點，其他音節輕輕帶過。</p></div>` : "";
  const cmp = r.audio ? `<div class="cmp"><button class="pill" data-mine>${IC.play2}我的整句</button><button class="pill" data-say="0">${IC.spk}${lb.model}整句</button><button class="pill" data-ab>${IC.ab}${lb.model}→我</button></div>` : "";
  return `${r.demo ? `<span class="demo">示範模式：分數是假的，設定金鑰才會真的評分</span>` : ""}<div class="res-top">${ring}<div class="subs">${subs}</div></div>${cmp}
  <div class="words">${words}</div><p class="mute" style="margin:0">點任一個字看每個音的分數</p>${detail}${prosNote}
  ${r.heard && !r.demo ? `<p class="heard">Azure 聽到：${esc(r.heard)}</p>` : ""}
  ${st.hist && st.hist.length ? histView(st.hist) : ""}`;
}
function histView(h) {
  const first = h[h.length - 1].score, last = h[0].score, diff = last - first;
  return `<h2>歷次錄音 <span class="mute" style="font-weight:500">${h.length > 1 ? (diff >= 0 ? "進步 +" + diff : "退步 " + diff) + " 分" : ""}</span></h2>
  <div class="list">${h.map((x, k) => `<button class="item hist" data-rec="${k}"><span>${IC.play2} ${fmtTime(x.ts)}${k === 0 ? "（最新）" : ""}</span><em class="badge ${cls(x.score)}">${x.score}</em></button>`).join("")}</div>`;
}
function record(r) {
  const day = new Date().toISOString().slice(0, 10);
  stats.days[day] = (stats.days[day] || 0) + 1;
  stats.items[r.reference] = r.scores.pron;
  r.words.forEach(w => w.phon.forEach(p => { const o = stats.ph[p.p] || (stats.ph[p.p] = { s: 0, n: 0 }); o.s += p.score; o.n++; }));
  store("stats", stats);
}
function doRecord() {
  if (ses.state === "listening") { Azure.stop(); ses.state = "processing"; return drawSheet(); }
  if (ses.state === "processing" || ses.state === "starting") return;
  stopTts();
  stopAudio(); ses.cue = null;
  const ref = ses.items[ses.i].t;
  ses.sel = null;
  const demo = prefs.demo && !(Azure.getCreds() || {}).key;
  ses.state = "starting"; drawSheet();
  Azure.assess(ref, st => { if (ses) { ses.state = st; drawSheet(); } }, { demo })
    .then(async r => { if (!ses) return; if (demo) { ses.result = r; ses.state = "result"; return drawSheet(); } record(r); await saveRec(r); ses.hist = await recsFor(r.reference); ses.result = r; ses.state = "result"; drawSheet(); })
    .catch(e => { if (!ses || e.code === "aborted") return; ses.err = e; ses.state = "error"; drawSheet(); });
}

/* ---------- 事件 ---------- */
document.addEventListener("click", e => {
  const t = e.target.closest("button"); if (!t || t.closest("#shadow")) return;
  const d = t.dataset;
  if (d.tab) { S.tab = d.tab; render(); scrollTo(0, 0); return; }
  if (d.cat) { S.cat = d.cat; render(); return; }
  if (d.kind) { S.kind = d.kind; render(); return; }
  if (d.start != null) return start(+d.start);
  if (d.gotab && !ses) { S.tab = d.gotab; render(); scrollTo(0, 0); return; }
  if (d.vcat) { S.vcat = d.vcat; render(); return; }
  if (d.gocat) { S.tab = "practice"; S.cat = d.gocat; S.kind = "sent"; render(); return; }
  if (d.weak != null) { if (d.weak) { S.tab = "practice"; S.cat = d.weak; render(); } return; }
  if (d.shadow != null) { const v = myVids[+d.shadow]; if (v) Shadow.open(v); return; }
  if (d.del != null) { const v = myVids[+d.del]; if (!v.sure) { myVids.forEach(x => delete x.sure); v.sure = true; render(); return; } myVids.splice(+d.del, 1); myVids.forEach(x => delete x.sure); store("my-videos", myVids); render(); return; }
  if (t.id === "vadd") {
    const u = $("#vurl").value.trim(), m = u.match(/(?:youtu\.be\/|v=|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{11})/);
    if (!m) return toast("看不懂這個連結，請貼 YouTube 影片網址");
    if (!myVids.some(v => v.id === m[1])) myVids.unshift({ id: m[1], note: "加入於 " + new Date().toLocaleDateString("zh-TW") }); store("my-videos", myVids); render(); Shadow.open(myVids.find(v => v.id === m[1])); return;
  }
  if (t.id === "savekey") {
    const key = $("#key").value.trim(), region = $("#region").value, msg = $("#keymsg");
    if (!key) { Azure.setCreds(null); msg.textContent = "已清除金鑰"; msg.className = ""; return; }
    Azure.setCreds({ key, region }); msg.textContent = "測試中…"; msg.className = "mute";
    fetch(`https://${region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, { method: "POST", headers: { "Ocp-Apim-Subscription-Key": key } })
      .then(r => { if (r.ok) { msg.innerHTML = '可以用了！ <button class="pill" data-gotab="practice">開始練習 ›</button>'; msg.className = "ok"; prefs.demo = false; store("prefs", prefs); } else { msg.textContent = "金鑰或區域不對（" + r.status + "）"; msg.className = "err"; } })
      .catch(() => { msg.textContent = "已儲存。無法在這裡測試，直接去練習試試看。"; msg.className = "mute"; });
    return;
  }
  if (t.id === "reset") { if (t.dataset.sure) { stats = { ph: {}, items: {}, days: {} }; store("stats", stats); toast("已清除"); render(); } else { t.dataset.sure = 1; t.textContent = "再按一次確認清除"; } return; }
  if (!ses) return;
  if ("close" in d) return close();
  if (d.say != null) return say(ses.items[ses.i].t, d.say === "1");
  if (d.sayw) return say(d.sayw, true);
  if ("mine" in d) return playMine(ses.result);
  if ("ab" in d) { prime(ses.result && ses.result.audio); return say(ses.items[ses.i].t, false, () => playMine(ses.result), 60); }   // 示範一唸完馬上接我的聲音，中間不留空白
  if (d.mineword != null) { const w = ses.result.words[+d.mineword]; return playBlob(ses.result.audio, w.t0, w.t1); }
  if (d.rec != null) { const x = ses.hist[+d.rec]; return playBlob(x && x.audio); }
  if (d.w != null) { ses.sel = +d.w; drawSheet(); return; }
  if (d.gotab) { close(); if (window.Lesson) Lesson.close(); S.tab = d.gotab; render(); return; }
  if (d.demo) { prefs.demo = true; store("prefs", prefs); ses.state = "idle"; doRecord(); return; }
  if (t.id === "rec") return doRecord();
  if (t.id === "nextq") { Azure.cancel(); if (ses.i + 1 >= ses.items.length) { toast("這組練完了"); return close(); } ses.i++; ses.state = "idle"; ses.result = null; ses.hist = null; modelFirst(); stopAudio(); drawSheet(); loadHist(); return; }
});
document.addEventListener("change", e => {
  if (e.target.id === "rate") { prefs.rate = +e.target.value; store("prefs", prefs); }
  if (e.target.id === "autoplay") { prefs.autoplay = e.target.checked; store("prefs", prefs); }
  if (e.target.id === "demo") { prefs.demo = e.target.checked; store("prefs", prefs); }
});
document.addEventListener("keydown", e => { if (e.target.id === "vurl" && e.key === "Enter") $("#vadd").click(); });

window.addEventListener("shadow-title", e => { const v = myVids.find(x => x.id === e.detail.id); if (v && e.detail.title && v.title !== e.detail.title) { v.title = e.detail.title; store("my-videos", myVids); if (S.tab === "videos") render(); } });
window.addEventListener("shadow-scored", e => { record(e.detail); });
// 帳號同步：別台裝置改過的資料拉下來之後，重新讀一次再畫（正在練習或看影片時不打斷，關掉後就是新的）
window.addEventListener("sync-pulled", () => {
  stats = load("stats", { ph: {}, items: {}, days: {} }); myVids = load("my-videos", []); prefs = load("prefs", prefs);
  if (!ses && $("#shadow").hidden && $("#lesson").hidden && S.tab !== "settings") render();
});
// 登入或登出：資料換人了，全部重讀再畫
window.addEventListener("sync-auth", () => {
  stats = load("stats", { ph: {}, items: {}, days: {} }); myVids = load("my-videos", []); prefs = load("prefs", prefs);
  if (!ses && $("#shadow").hidden && $("#lesson").hidden) render();
});
window.App = { drill: items => start(0, items), resultView, histView, saveRec, recsFor, record, playBlob, playMine, prime, stopAudio, say, toast, cls, isDemo: () => prefs.demo && !(Azure.getCreds() || {}).key, hasKey: () => !!(Azure.getCreds() || {}).key, goSettings: () => { S.tab = "settings"; render(); }, setDemo: v => { prefs.demo = v; store("prefs", prefs); } };
// 以前沒有金鑰會自動開示範模式，結果錄音直接跳假分數。改成不自動開：沒有金鑰時清楚說要先設定，示範模式只在使用者自己選的時候用。
if (prefs.v !== 2) { if (!(Azure.getCreds() || {}).key) prefs.demo = false; prefs.v = 2; store("prefs", prefs); }
// 一次性：以前單字的分數被流暢度拉低，用存下來的錄音重算（準確度）
(async () => {
  if (prefs.shortFix) return;
  const ks = Object.keys(stats.items).filter(k => Azure.isShort(k)); let ch = false;
  for (const k of ks) { const h = await recsFor(k); if (h[0] && h[0].result) { stats.items[k] = h[0].score; ch = true; } }
  if (ch) { store("stats", stats); if (!ses) render(); }
  prefs.shortFix = 1; store("prefs", prefs);
})();
window.addEventListener("lessons-ready", () => { if (S.tab === "practice" && !ses) render(); });
render();
})();
