// Shadowing：YouTube 影片 + 逐句字幕。點一句重播那一句，錄自己跟讀，Azure 用那一句當標準評分。
// 字幕：先用 /api/captions（影片原本的字幕）、再用 /api/subs（Gemini）自動產生；失敗或在 GitHub Pages 上就手動貼逐字稿（YouTube「顯示逐字稿」、SRT、VTT）。存在這台手機。
// 切句：一行一句、一個角色。點現在這句裡的單字，會跳出中文、音標、發音。
(function () {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cls = s => s >= 80 ? "g" : s >= 60 ? "m" : "b";
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  const hasServer = !location.hostname.endsWith("github.io");   // GitHub Pages 沒有 /api
  const postJson = (url, data) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
  const IC = {
    play: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 5l12 7-12 7z" fill="currentColor"/></svg>',
    mic: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    prev: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
    res: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 20V11M12 20V5M19 20v-6"/></svg>',
    spk: '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg>',
    slow: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
    loop: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12a6 6 0 0 1 6-6h8l-3-3M20 12a6 6 0 0 1-6 6H6l3 3"/></svg>'
  };

  let V = null;      // { id, title, lines:[{start,end,text,spk?,turn?,zh?}], timed, err, editing }
  let player = null, ready = false, tick = null;
  let cur = -1;      // 現在這一句
  let stopAt = null; // 播到這裡暫停
  let after = null;  // 這一句播完之後要做的事（「原聲→我」用）
  let seekT = null, seekAt = 0; // 剛跳到這個時間。YouTube 回報的時間要過一下才會變，變之前的舊時間不能信
  let pausedAt = -1;
  let editI = -1;    // 正在改字的那一句
  let wd = null;     // 單字卡：{ i, k, word, zh, ipa, pos, audio, busy }
  const RATES = [1, .75, .5];
  let opt = Object.assign({ rate: 1, loop: false, pause: true, zh: false }, load("shadow-opt", {}));

  /* ---------- 字幕：解析 ---------- */
  const cacheKey = id => "shadow-" + id;
  function save() { if (V) store(cacheKey(V.id), { title: V.title, lines: V.lines, timed: V.timed, auto: V.auto, more: V.more, next: V.next, ver: 2 }); }
  function toSec(t) { const p = t.replace(",", ".").split(":").map(Number); return p.reduce((a, x) => a * 60 + x, 0); }
  // 貼上的逐字稿 -> [{start,end,text}]。YouTube「顯示逐字稿」複製的內容、SRT、VTT 都可以。沒有時間點也行（只是不能點句重播）。
  function parseCues(raw) {
    const TIME = /^(\d{1,2}:)?\d{1,2}:\d{2}([.,]\d+)?/;
    const rows = String(raw || "").replace(/\r/g, "").split("\n").map(x => x.trim())
      .filter(x => x && x !== "WEBVTT" && !/^\d+$/.test(x) && !/^\d+\s*(秒|分鐘|seconds?|minutes?|hours?)([,，、\s]*\d+\s*(秒|分鐘|seconds?|minutes?))*$/i.test(x) && !/^(NOTE|Kind:|Language:)/.test(x));
    const cues = []; let pend = null;
    for (const x of rows) {
      const srt = x.match(/^((?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d+)\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d+)/);
      if (srt) { pend = { start: toSec(srt[1]), end: toSec(srt[2]), text: "" }; cues.push(pend); continue; }
      const m = x.match(TIME);
      if (m) { pend = { start: toSec(m[0]), text: x.slice(m[0].length).trim() }; cues.push(pend); continue; }
      // 同一段裡的每一列用換行接起來：列首的「- 」「>>」「JOHN:」代表換人說話
      if (pend) pend.text = pend.text ? pend.text + "\n" + x : x; else cues.push({ start: null, text: x });
    }
    return cues;
  }

  /* ---------- 字幕：清理、角色、切句 ---------- */
  const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  const NOISE = /\([^)]*\b(?:laugh|music|applause|sigh|cheer|chuckl|gasp|cough|inaudible|crosstalk|silence|groan|scream|sniff|clears|whisper|singing|beep|bleep|noise|sound|foreign)[^)]*\)/gi;
  function decodeEnt(t) {
    return String(t || "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
      try { return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)); } catch (_) { return m; }
    });
  }
  // 拿掉不是「人說的話」的東西：HTML 標籤、[Music]、(laughs)、(Sean exhales) 這種短的括號說明、♪ 歌詞 ♪
  function clean(t) {
    t = String(t || "").replace(/<\/?(?:[a-z][^>]*|\d[\d:.]*)>/gi, "");
    if (/[♪♫♬]/.test(t)) return "";
    return t.replace(/\[[^\]]*\]/g, " ").replace(NOISE, " ").replace(/\(([^()]{1,60})\)/g, (m, x) => x.trim().split(/\s+/).length <= 6 && !/[.?!,]/.test(x) ? " " : m).replace(/[​‎‏﻿]/g, "").replace(/\s+/g, " ").trim();
  }
  // 把一段字幕拆成「列」：每個 >> 或句子後面的「 - 」都是新的一列（換人說話）
  function rowsOf(text) {
    return String(text || "").replace(/[ \t]*(>>+)/g, "\n$1").replace(/([.?!]["'”’]?)[ \t]+([-–—])[ \t]+(?=["'“A-Z0-9])/g, "$1\n$2 ")
      .split("\n").map(x => x.trim()).filter(Boolean);
  }
  // 列首是不是角色標記？是的話回傳 { name, rest }。name 是空字串代表「換人了，但不知道是誰」。
  function speakerOf(row, titled) {
    let m = row.match(/^>>+\s*(?:([A-Z][\w .'’-]{0,24}?):\s+)?/);
    if (m) return { name: m[1] || "", rest: row.slice(m[0].length) };
    m = row.match(/^[-–—]\s+(?=["'“A-Z0-9])/);
    if (m) return { name: "", rest: row.slice(m[0].length) };
    m = row.match(/^([A-Z][A-Z0-9 .'’-]{1,24}|[A-Z][a-z]+(?: [A-Z][a-z]+)?):\s+(?=\S)/);   // JOHN: 或（出現兩次以上的）John:
    if (m && (m[1] === m[1].toUpperCase() ? /[A-Z]{2}/.test(m[1]) : titled.has(m[1]))) return { name: m[1], rest: row.slice(m[0].length) };
    return null;
  }
  const NOT_NAME = /^(note|remember|warning|question|answer|example|tip|step|update|reminder|fact|rule|lesson|translation|summary|result|problem|solution|today|first|second|third|next|finally|also|well|look|listen|so|now|okay|yes|no)\b/i;
  const ABBR = /^(mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|mt|gen|col|lt|sgt|capt|inc|ltd|u\.s|u\.k|a\.m|p\.m)\.$/i;
  const endsS = w => /[.?!…]["'”’)\]]*$/.test(w);
  const UPPER = /^["'“‘(\[]?[A-Z0-9]/;
  const CONJ = /^(and|but|or|because|which|who|when|where|while|if|although|though|unless|until)$/i;
  const STARTER = /^(so|but|because|now|okay|ok|well|and|then)$/i;
  const MAX = 16;   // 一行最多幾個字
  // [{start,end,text}] -> 一行一句的字幕。先把每個字估一個時間，再照「角色 -> 句子 -> 太長才在逗號或連接詞切」分行。
  function buildLines(cues) {
    const timed = cues.some(c => c.start != null && c.text);
    const cs = cues.filter(c => c.text && (!timed || c.start != null)).map(c => ({ start: c.start, end: c.end, rows: rowsOf(decodeEnt(decodeEnt(c.text))) }));
    const count = {};
    cs.forEach(c => c.rows.forEach(r => { const m = r.match(/^([A-Z][a-z]+(?: [A-Z][a-z]+)?):\s+\S/); if (m) count[m[1]] = (count[m[1]] || 0) + 1; }));
    const sure = Object.keys(count).filter(k => count[k] >= 2);
    const titled = new Set(sure.length ? Object.keys(count).filter(k => count[k] >= 2 || !NOT_NAME.test(k)) : []);
    // 1. 攤平成一個一個字，每個字有估計的時間、是不是換人、是不是一段字幕的開頭
    const W = []; let pend = null;
    cs.forEach((c, ci) => {
      const parts = [];
      c.rows.forEach(r => {
        const s = speakerOf(r, titled), txt = clean(s ? s.rest : r);
        if (s) pend = s;
        if (!txt) return;
        txt.split(" ").forEach((w, k) => parts.push({ w, brk: k === 0 ? pend : null }));
        pend = null;
      });
      if (!parts.length) return;
      const s = c.start; let e = null;
      if (s != null) {
        // 這段字幕講到哪裡：有結束時間就用；沒有就用字數估（一個字約 0.55 秒再加 1 秒），而且不超過下一段的開頭
        e = c.end != null && c.end > s ? c.end : s + parts.length * .55 + 1;
        const nx = cs[ci + 1];
        if (nx && nx.start > s && nx.start < e) e = nx.start;
        e = Math.min(e, s + parts.length * .7 + 1.2);   // 自動字幕的結束時間常常拖很長：一兩個字的句子不要佔好幾秒
      }
      const total = parts.reduce((a, p) => a + p.w.length + 1, 0); let acc = 0;
      parts.forEach((p, k) => {
        const t0 = s == null ? null : s + (e - s) * acc / total; acc += p.w.length + 1;
        W.push({ w: p.w, brk: p.brk, cue: k === 0, t0, t1: s == null ? null : s + (e - s) * acc / total });
      });
    });
    if (!W.length) return [];
    // 2. 找句子的邊界
    const punct = W.filter(x => endsS(x.w)).length >= Math.max(1, W.length / 40);   // 這份字幕有沒有標點
    let nEnd = 0, nUp = 0;
    W.forEach((x, i) => { if (W[i + 1] && endsS(x.w)) { nEnd++; if (UPPER.test(W[i + 1].w)) nUp++; } });
    const needUpper = nUp >= nEnd / 2;   // 全小寫的字幕就不要求「下一個字大寫」
    const gap = i => W[i + 1] && W[i].t1 != null ? W[i + 1].t0 - W[i].t1 : 0;
    const isEnd = i => {
      const w = W[i].w.replace(/^[("'“‘\[]+/, "");
      if (!endsS(w) || ABBR.test(w) || /^[A-HJ-Z]\.$/.test(w)) return false;   // Dr. / U.S. / 名字縮寫 J. 不算句尾
      return !needUpper || UPPER.test(W[i + 1].w);
    };
    // 沒標點的自動字幕：靠停頓、字幕分段、so / but / because 這類開頭字來猜
    const cueLen = i => { let k = i + 1; while (W[k] && !W[k].cue) k++; return k - i; };   // 從第 i 個字開始的那段字幕有幾個字
    const capAt = new Set([0]);   // 這些位置像是新句子的開頭，才大寫
    const guess = (a, i) => {
      const n = i - a + 1, nx = W[i + 1];
      if (gap(i) > .7 || (STARTER.test(nx.w) && (n >= 9 || (n >= 6 && nx.cue)))) { capAt.add(i + 1); return true; }
      return n >= 14 || (nx.cue && (n >= 10 || (n >= 5 && n + cueLen(i + 1) > 14)));
    };
    let segs = [], a = 0;
    for (let i = 0; i < W.length; i++) {
      if (i === W.length - 1 || W[i + 1].brk || (punct ? isEnd(i) || gap(i) > 2 : guess(a, i))) { segs.push([a, i + 1]); a = i + 1; }
    }
    const len = s => s[1] - s[0];
    if (punct) segs.forEach(s => capAt.add(s[0]));   // 有標點：每個句子的第一個字都是真的句首
    // 3. 太短的句子（Yeah. / Okay.）併到同一個人的上一句，免得一行只有一兩個字
    const merged = [];
    segs.forEach(s => {
      const p = merged[merged.length - 1];
      if (p && !W[s[0]].brk && gap(s[0] - 1) <= 1 && (len(p) <= 3 || len(s) <= 2) && len(p) + len(s) <= 10) p[1] = s[1]; else merged.push(s.slice());
    });
    // 4. 太長的句子：優先在逗號後面或字幕原本分段的地方切，其次連接詞前面，都盡量靠中間
    const splitLong = s => {
      if (len(s) <= MAX) return [s];
      const mid = (s[0] + s[1]) / 2; let best = -1, top = -1e9;
      for (let k = s[0] + 4; k <= s[1] - 4; k++) {
        const pr = /[,;:—–]["'”’]?$/.test(W[k - 1].w) || W[k].cue ? 3 : CONJ.test(W[k].w) ? 2 : 0;   // 字幕原本的分段跟逗號一樣可靠
        const sc = pr * 6 - Math.abs(k - mid);
        if (sc > top) { top = sc; best = k; }
      }
      return best < 0 ? [s] : splitLong([s[0], best]).concat(splitLong([best, s[1]]));
    };
    // 5. 組成一行一行
    const out = [];
    merged.flatMap(splitLong).forEach(([a, b]) => {
      const f = W[a], l = W[b - 1];
      let text = W.slice(a, b).map(x => x.w).join(" ");
      if (!/[A-Za-z0-9]/.test(text)) return;
      text = text.replace(/(^|\s)i(?=(?:'(?:m|ll|ve|d))?(?:\s|$))/g, "$1I");   // 自動字幕常把 I 寫成小寫
      if (capAt.has(a) || f.brk) text = text.replace(/^(["'“‘(]?)([a-z])/, (m, q, c) => q + c.toUpperCase());   // 只有句首才大寫，從句子中間切開的那一行不動
      const o = { start: f.t0, end: l.t1, text };
      if (o.start != null) {   // 從一段字幕的中間開始或結束：時間是估的，前後多留一點。剛好在字幕分段上：時間是真的，幾乎不用留
        if (!f.cue) o.start = Math.max(0, o.start - .2);
        o.end += W[b] && !W[b].cue ? .3 : .05;
      }
      if (f.brk) { o.turn = true; if (f.brk.name) o.spk = f.brk.name; }
      out.push(o);
    });
    out.forEach((l, i) => {
      if (l.start == null) return;
      const nx = out[i + 1] && out[i + 1].start;
      if (l.end < l.start + .6) l.end = l.start + .6;
      if (nx != null && l.end > nx + .3) l.end = Math.max(nx + .3, l.start + .3);   // 不要蓋到下一句太多
      l.start = Math.round(l.start * 100) / 100; l.end = Math.round(l.end * 100) / 100;
    });
    return out;
  }
  const parseTranscript = raw => buildLines(parseCues(raw));

  /* ---------- 字幕：沒標點的自動字幕，請 Gemini 補標點（/api/punct） ---------- */
  function needsPunct(cues) {
    const ws = cues.flatMap(c => clean(c.text).split(/\s+/).filter(Boolean));
    return ws.length >= 30 && ws.filter(endsS).length < ws.length / 40;
  }
  // 把補好標點的文字，一個字一個字對回原本的字（字不能變，只多了標點和大寫）。對不上九成就整段不用。
  function align(orig, text) {
    const out = String(text || "").split(/\s+/).filter(Boolean), norm = s => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    let j = 0, hit = 0, all = 0;
    const res = orig.map(o => {
      const n = norm(o); if (!n) return o;
      all++;
      for (let k = j; k < Math.min(out.length, j + 4); k++) if (norm(out[k]) === n) { j = k + 1; hit++; return out[k]; }
      return o;
    });
    return all && hit / all >= .9 ? res : null;
  }
  async function punctuate(cues) {
    const toks = cues.map(c => String(c.text || "").split(/\s+/).filter(Boolean));
    const chunks = []; let a = 0, n = 0;
    toks.forEach((t, i) => { n += t.length; if (n >= 250) { chunks.push([a, i + 1]); a = i + 1; n = 0; } });
    if (a < toks.length) chunks.push([a, toks.length]);
    const out = cues.map(c => ({ ...c }));
    const run = async ([a, b]) => {
      const orig = toks.slice(a, b).flat(); if (!orig.length) return true;
      const r = await postJson("/api/punct", { text: orig.join(" ") });
      if (!r.ok) return false;
      const al = align(orig, (await r.json()).text); if (!al) return true;
      let k = 0;
      for (let i = a; i < b; i++) { out[i].text = al.slice(k, k + toks[i].length).join(" "); k += toks[i].length; }
      return true;
    };
    if (!(await run(chunks[0]))) return cues;   // 第一段就失敗（沒設定金鑰、額度用完）：不用再試後面的
    for (let i = 1; i < chunks.length; i += 3) await Promise.all(chunks.slice(i, i + 3).map(c => run(c).catch(() => false)));
    return out;
  }
  async function linesFrom(cues) {
    if (hasServer && needsPunct(cues)) { try { cues = await punctuate(cues); } catch (e) {} }
    return buildLines(cues);
  }

  /* ---------- 字幕：自動產生 ---------- */
  // /api/captions（影片原本的字幕）→ /api/subs（Gemini，一次 5 分鐘）。失敗就退回手動貼。
  async function autoSubs() {
    const v = V;
    if (!v || v.loading || v.more === false || !hasServer) { if (v && !v.lines.length) v.editing = true; return v && draw(); }
    v.loading = true; v.err = null; draw();
    // 第一步：影片原本就有的字幕（/api/captions）。有就直接用完整一份，不用再分段。
    let capErr = null;
    if (!v.lines.length && !v.next && !v.capTried) {
      v.capTried = true;
      try {
        const r = await fetch("/api/captions?v=" + encodeURIComponent(v.id));
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.cues && j.cues.length) {
          const lines = await linesFrom(j.cues);
          if (lines.length) {
            Object.assign(v, { lines, more: false, next: 0, timed: true, auto: true, loading: false, src: "captions" });
            if (V === v) { save(); draw(); loadScores(); ensureZh(); }
            return;
          }
        }
        capErr = j.error || null;
      } catch (e) { capErr = null; }
    }
    try {
      const r = await fetch("/api/subs?v=" + encodeURIComponent(v.id) + "&from=" + (v.next || 0));
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.setup && capErr ? capErr + (/SUPADATA/.test(capErr) ? "" : "Gemini 也還沒設定。") : j.error || "自動產生字幕失敗（" + r.status + "）");
      if (j.title) v.title = j.title;
      const last = v.lines.length ? v.lines[v.lines.length - 1].start : -1;
      v.lines = v.lines.concat((j.lines || []).filter(l => l.start > last + 0.5));
      v.more = !!j.more; v.next = j.to; v.timed = true; v.auto = true;
      if (V === v) save();
      if (v.title) window.dispatchEvent(new CustomEvent("shadow-title", { detail: { id: v.id, title: v.title } }));
    } catch (e) { v.err = e.message; if (!v.lines.length) v.editing = true; }
    v.loading = false;
    if (V === v) { draw(); loadScores(); ensureZh(); }
  }
  async function saveTranscript() {
    const v = V, cues = parseCues($("#tx").value);
    const old = v.lines;
    v.err = null; v.editing = false; v.loading = true; v.lines = []; draw();
    const lines = await linesFrom(cues);
    v.loading = false; v.lines = old;   // 貼的內容看不懂時，原本的字幕要還在
    if (!lines.length) { v.err = "看不懂這段內容，確定有貼上英文逐字稿嗎？"; v.editing = true; v.pasteErr = true; return V === v && draw(); }
    Object.assign(v, { lines, timed: lines.some(l => l.start != null), more: false, auto: false, pasteErr: false });
    if (V !== v) return;
    cur = -1; scores = {}; save();
    if (v.title) window.dispatchEvent(new CustomEvent("shadow-title", { detail: { id: v.id, title: v.title } }));
    draw(); loadScores(); ensureZh();
  }
  // 重新抓字幕：丟掉存在手機裡的那一份，從頭再產生一次
  function refetch() {
    try { localStorage.removeItem(cacheKey(V.id)); } catch (e) {}
    try { player && player.pauseVideo(); } catch (e) {}
    Object.assign(V, { lines: [], more: true, next: 0, auto: false, capTried: false, err: null, editing: false, sure: false, zhOff: false });
    cur = -1; stopAt = null; after = null; pausedAt = -1; editI = -1; wd = null; scores = {};
    drawWord(); autoSubs();
  }

  /* ---------- 中文翻譯：整句 ---------- */
  // 有伺服器：/api/tr 一次翻 40 句。沒有（或失敗）：只翻現在這一句，用免費的 MyMemory。
  async function ensureZh() {
    const v = V; if (!v || !opt.zh || v.zhBusy || !v.lines.length) return;
    if (!hasServer || v.zhOff) return zhOne(cur);
    const todo = v.lines.map((l, i) => i).filter(i => !v.lines[i].zh);
    if (!todo.length) return;
    v.zhBusy = true;
    try {
      for (let a = 0; a < todo.length && V === v && opt.zh; a += 40) {
        const ids = todo.slice(a, a + 40), texts = ids.map(i => v.lines[i].text);
        const r = await postJson("/api/tr", { lines: texts });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !Array.isArray(j.zh) || j.zh.length !== ids.length) throw new Error(j.error || "翻譯失敗");
        ids.forEach((i, k) => { if (v.lines[i] && v.lines[i].text === texts[k] && j.zh[k]) { v.lines[i].zh = j.zh[k]; if (V === v) drawLine(i); } });
        if (V === v) save();
      }
    } catch (e) { v.zhOff = true; }
    v.zhBusy = false;
    if (v.zhOff && V === v) zhOne(cur);
  }
  async function myMemory(text) {
    const r = await fetch("https://api.mymemory.translated.net/get?langpair=en|zh-TW&q=" + encodeURIComponent(text.slice(0, 450)));
    const j = await r.json();
    const t = j && j.responseData && j.responseData.translatedText;
    return t && /[一-鿿]/.test(t) ? t : "";
  }
  async function zhOne(i) {
    const v = V, l = v && v.lines[i]; if (!l || l.zh || l.zhBusy || !opt.zh) return;
    l.zhBusy = true; const text = l.text;
    try { const t = await myMemory(text); if (t && l.text === text) { l.zh = t; if (V === v) { save(); drawLine(i); } } } catch (e) {}
    delete l.zhBusy;
  }

  /* ---------- 單字卡：中文、音標、發音 ---------- */
  const dictMem = {}, zhMem = {}; let noAI = false;
  const wAudio = new Audio();
  const bare = w => String(w || "").replace(/[’‘]/g, "'").replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
  // 音標、詞性：免費字典 dictionaryapi.dev。真人錄音：維基共享資源的 En-us-<單字>.ogg（拿它轉好的 mp3，iPhone 才能播）。
  async function dict(word) {
    const k = word.toLowerCase(); if (dictMem[k]) return dictMem[k];
    const c = load("dict2-" + k, null); if (c) return dictMem[k] = c;
    let ok = true;
    const info = fetch("https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(k)).then(async r => {
      if (!r.ok) { if (r.status !== 404) ok = false; return {}; }
      const j = await r.json(), ph = j.flatMap(e => e.phonetics || []);
      return { ipa: (ph.find(p => p.text && /-us\./.test(p.audio || "")) || ph.find(p => p.text) || {}).text || j[0].phonetic || "", pos: [...new Set(j.flatMap(e => (e.meanings || []).map(m => m.partOfSpeech)))].slice(0, 3).join(" / ") };
    }).catch(() => { ok = false; return {}; });
    const audio = fetch("https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&prop=videoinfo&viprop=derivatives&titles=" + encodeURIComponent("File:En-us-" + k + ".ogg")).then(async r => {
      if (!r.ok) { ok = false; return ""; }
      const pg = Object.values((await r.json()).query.pages)[0], vi = pg && pg.videoinfo && pg.videoinfo[0];
      const mp3 = vi && (vi.derivatives || []).find(d => /^audio\/mpeg/.test(d.type || ""));
      return mp3 ? mp3.src : "";
    }).catch(() => { ok = false; return ""; });
    const [i, au] = await Promise.all([info, audio]);
    const o = { ipa: i.ipa || "", pos: i.pos || "", audio: au };
    if (!ok) return o;   // 有一邊暫時失敗：這次先這樣，不要記住
    store("dict2-" + k, o);
    return dictMem[k] = o;
  }
  // 中文意思：/api/word（Gemini，看整句的上下文）；沒有就用 MyMemory 直接翻那個字
  async function wordZh(word, ctx) {
    const k = word.toLowerCase() + "|" + ctx; if (zhMem[k]) return zhMem[k];
    let o = null;
    if (hasServer && !noAI) {
      try {
        const r = await fetch("/api/word?w=" + encodeURIComponent(word) + "&ctx=" + encodeURIComponent(ctx));
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.zh) o = { zh: j.zh, ipa: j.ipa || "", pos: j.pos || "" }; else if (j.setup) noAI = true;
      } catch (e) {}
    }
    if (!o) { try { const t = await myMemory(word); if (t) o = { zh: t, ipa: "", pos: "" }; } catch (e) {} }
    if (o) zhMem[k] = o;
    return o;
  }
  function openWord(i, k) {
    const l = V.lines[i], word = l && bare(l.text.split(" ")[k]);
    if (!word || !/[A-Za-z]/.test(word)) return;
    try { player && player.pauseVideo(); } catch (e) {}
    stopAt = null; after = null;
    const me = wd = { i, k, word, zh: "", ipa: "", pos: "", audio: "", busy: 2 };
    drawLine(i); drawWord();
    try { wAudio.pause(); } catch (e) {}
    App.say(word);   // 一點就先唸一次（手機語音），真人錄音載好之後按「真人發音」
    // 音標以字典為準（沒有才用 AI 的）；詞性用 AI 的中文（沒有才用字典的英文）
    let d = {}, ai = {};
    const fill = () => { me.ipa = d.ipa || ai.ipa || ""; me.pos = ai.pos || d.pos || ""; me.audio = d.audio || ""; me.zh = ai.zh || ""; me.busy--; if (wd === me) drawWord(); };
    dict(word).then(o => { d = o || {}; fill(); });
    wordZh(word, l.text).then(o => { ai = o || {}; fill(); });
  }
  function closeWord() { const i = wd && wd.i; wd = null; drawWord(); if (i != null) drawLine(i); }
  function sayWord(slow) {
    if (!wd) return;
    try { player && player.pauseVideo(); speechSynthesis.cancel(); } catch (e) {} App.stopAudio();
    if (!wd.audio) return App.say(wd.word, slow);
    const word = wd.word;
    wAudio.src = wd.audio; wAudio.defaultPlaybackRate = wAudio.playbackRate = slow ? .65 : 1;
    wAudio.play().catch(() => { if (wd && wd.word === word) { wd.audio = ""; drawWord(); } App.say(word, slow); });   // 錄音播不出來：改用手機語音，按鈕也不再寫「真人」
  }
  function drawWord() {
    const b = $("#sword"); if (!b) return;
    if (!wd) { b.hidden = true; b.innerHTML = ""; return; }
    b.hidden = false;
    b.innerHTML = `<div class="wcard"><div class="wc-h"><b>${esc(wd.word)}</b>${wd.ipa ? `<span>${esc(wd.ipa)}</span>` : ""}${wd.pos ? `<small>${esc(wd.pos)}</small>` : ""}<button class="x" data-wclose aria-label="關閉單字卡">×</button></div>
      <p class="wc-zh${wd.zh ? "" : " mute"}">${wd.zh ? esc(wd.zh) : wd.busy ? "查詢中…" : "查不到中文意思"}</p>
      <div class="wc-act"><button class="pill" data-wsay="0">${IC.spk}${wd.audio ? "真人發音" : "聽發音"}</button><button class="pill" data-wsay="1">${IC.slow}慢速</button></div></div>`;
  }

  /* ---------- YouTube 播放器 ---------- */
  function ytApi() {
    return new Promise(res => {
      if (window.YT && YT.Player) return res();
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev && prev(); res(); };
      if (!document.getElementById("yt-api")) { const s = document.createElement("script"); s.id = "yt-api"; s.src = "https://www.youtube.com/iframe_api"; document.head.appendChild(s); }
    });
  }
  async function mountPlayer() {
    await ytApi();
    if (!V) return;
    player = new YT.Player("yt", {
      videoId: V.id,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, cc_load_policy: 0 },
      events: { onReady: () => { ready = true; try { player.setPlaybackRate(opt.rate); } catch (e) {} } }
    });
    tick = setInterval(onTick, 80);
  }
  function onTick() {
    if (!ready || !V) return;
    let t = 0, state = -1; try { t = player.getCurrentTime(); state = player.getPlayerState(); } catch (e) { return; }
    if (seekT != null) { if ((t > seekT - 1 && t < seekT + .5) || Date.now() - seekAt > 1500) seekT = null; else return; }
    // YouTube 回報的時間大約 0.2 秒才更新一次，所以提早 0.1 秒喊停，才不會聽到下一句的開頭
    if (stopAt != null && (t >= stopAt - .1 || state === 0)) {
      if (after) { const f = after; after = null; stopAt = null; player.pauseVideo(); return setTimeout(f, 60); }   // 原聲真的播完了，才播我的錄音
      if (opt.loop && cur >= 0) return seek(Math.max(0, V.lines[cur].start - .1));
      player.pauseVideo(); stopAt = null;
      return;   // 這一輪就停在這句，不要順手跳到下一句
    }
    if (!V.timed) return;
    if (V.auto && V.more && !V.loading && !V.err && V.lines.length && t > V.lines[V.lines.length - 1].start - 60) autoSubs();
    // 自動暫停：連續播放時，每句播完停下來讓你跟讀（同一句只停一次）。要在換到下一句之前檢查。
    if (opt.pause && stopAt == null && cur >= 0 && V.lines[cur] && pausedAt !== cur && state === 1) {
      const l = V.lines[cur], nx = V.lines[cur + 1], end = Math.min(l.end, nx ? nx.start : Infinity);
      if (t >= end - .1 && t < end + 1) { pausedAt = cur; return player.pauseVideo(); }
    }
    const i = V.lines.findIndex((l, k) => t >= l.start - 0.05 && t < (V.lines[k + 1] ? V.lines[k + 1].start : l.end + 1));
    // 跟著影片換句。剛播完一句停下來時，時間可能已經碰到下一句的開頭：暫停中、而且還在這句附近，就不要跳走（不然會錄到下一句）
    const c = V.lines[cur], far = !c || t < c.start - .5 || t > c.end + .5;
    if (i >= 0 && i !== cur && stopAt == null && editI < 0 && (state === 1 || far)) { cur = i; highlight(true); drawBar(); }
  }
  function seek(t) { seekT = t; seekAt = Date.now(); player.seekTo(t, true); }
  // 播第 i 句。then：這句播完之後要做的事。
  function playLine(i, then) {
    if (!V.lines[i]) return;
    after = null;
    if (!ready || V.lines[i].start == null) {   // 沒有時間點：用語音合成唸這句
      cur = i; highlight(false); drawBar();
      try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(V.lines[i].text); u.lang = "en-US"; u.rate = opt.rate; if (then) u.onend = () => setTimeout(then, 60); speechSynthesis.speak(u); } catch (e) { then && then(); }
      return;
    }
    try { speechSynthesis.cancel(); } catch (e) {} App.stopAudio();
    cur = i; pausedAt = i; const l = V.lines[i];
    stopAt = l.end; after = then || null;
    seek(Math.max(0, l.start - 0.1)); player.playVideo();
    highlight(true); drawBar();
  }

  /* ---------- 錄音跟讀：底部固定一列「上一句／重播／跟讀／結果／下一句」，結果開在獨立畫面 ---------- */
  let recState = "idle", recErr = null; // idle | starting | listening | processing | error
  let det = null;                       // 結果畫面：{ i, result, hist, sel }
  let scores = {};                      // 句子 index -> 最近一次分數
  function playBlob(b, t0, t1) { try { player && player.pauseVideo(); } catch (e) {} App.playBlob(b, t0, t1); }
  function playMine(r) { try { player && player.pauseVideo(); } catch (e) {} App.playMine(r); }   // 我的整句，去掉頭尾的空白
  function sel() { return cur >= 0 ? cur : 0; }
  function doRec() {
    if (!V || !V.lines.length) return;
    if (recState === "listening") { Azure.stop(); recState = "processing"; return drawBar(); }
    if (recState === "processing" || recState === "starting") return;
    const i = sel(), text = V.lines[i].text;
    try { player && player.pauseVideo(); speechSynthesis.cancel(); } catch (e) {}
    App.stopAudio(); stopAt = null; after = null; if (cur < 0) { cur = i; highlight(true); }
    recErr = null;
    const demo = App.isDemo();
    recState = "starting"; drawBar();
    Azure.assess(text, st => { recState = st; drawBar(); }, { demo })
      .then(async r => {
        if (demo) { recState = "idle"; drawBar(); if (V) showDetail(i, r, []); return; }
        App.record(r); await App.saveRec(r);
        const hist = await App.recsFor(text);
        scores[i] = r.scores.pron; recState = "idle"; drawBar(); drawLine(i);
        if (V) showDetail(i, r, hist);
      })
      .catch(e => { if (e.code === "aborted") { recState = "idle"; return drawBar(); } recState = "error"; recErr = e; drawBar(); });
  }
  function go(step) {
    if (!V || !V.lines.length) return;
    const i = Math.max(0, Math.min(V.lines.length - 1, sel() + (cur < 0 ? 0 : step)));
    closeDetail(); playLine(i);
  }
  function openRes(i) {
    const l = V.lines[i]; if (!l) return;
    App.recsFor(l.text).then(h => { if (V && h[0] && h[0].result) showDetail(i, { ...h[0].result, audio: h[0].audio }, h); });
  }
  async function loadScores() {
    const v = V;
    for (let i = 0; i < v.lines.length; i++) {
      const text = v.lines[i].text, h = await App.recsFor(text);
      if (V !== v) return;
      if (h.length && v.lines[i] && v.lines[i].text === text) { scores[i] = h[0].score; drawLine(i); if (i === sel()) drawBar(); }
    }
  }

  /* ---------- 結果畫面 ---------- */
  function showDetail(i, result, hist) { det = { i, result, hist, sel: null }; drawDetail(); }
  function closeDetail() { det = null; after = null; const d = $("#sdetail"); if (d) { d.hidden = true; d.innerHTML = ""; } App.stopAudio(); }
  function drawDetail() {
    const d = $("#sdetail"); if (!d || !det) return;
    const l = V.lines[det.i];
    d.innerHTML = `<div class="sh-top"><button class="x" data-dclose aria-label="回到影片">‹</button><b class="sh-title">第 ${det.i + 1} 句的結果</b></div>
      <div class="sh-body"><p class="res-ref">${esc(l.text)}</p>${App.resultView(det.result, det, { model: "原聲" })}</div>
      <div class="sh-bot"><button class="side" data-say="0">${IC.play}<span>原聲</span></button>
        <div><button class="mic" data-drec aria-label="再錄一次">${IC.mic.replace('width="18" height="18"', 'width="36" height="36"')}</button><div class="status">再錄一次</div></div>
        <button class="side" data-snext>${IC.next}<span>下一句</span></button></div>`;
    d.hidden = false; d.querySelector(".sh-body").scrollTop = 0;
  }

  /* ---------- 畫面 ---------- */
  function lineHtml(l, i) {
    const on = i === cur, sc = scores[i];
    if (editI === i) return `<div class="ln on" id="ln${i}" data-li="${i}"><textarea id="lnedit" rows="2" aria-label="改這一句的字">${esc(l.text)}</textarea><div class="ln-act"><button class="pill rec" data-editsave>儲存</button><button class="pill" data-editcancel>取消</button></div></div>`;
    const who = l.spk ? `<i class="spk">${esc(l.spk)}</i>` : l.turn ? `<i class="spk">換人</i>` : "";
    // 現在這一句：每個字都可以點（查中文、音標、發音）
    const text = on ? l.text.split(" ").map((w, k) => `<span class="w${wd && wd.i === i && wd.k === k ? " sel" : ""}" data-wd="${k}">${esc(w)}</span>`).join(" ") : esc(l.text);
    return `<div class="ln${on ? " on" : ""}${l.turn ? " turn" : ""}" id="ln${i}" data-li="${i}"><span class="ln-t">${l.start != null ? clock(l.start) : "第 " + (i + 1) + " 句"}${who}${sc != null ? `<em class="badge ${cls(sc)}" data-open="${i}">${sc}</em>` : ""}${on ? `<button class="ln-edit" data-edit="${i}">改字</button>` : ""}</span><span class="ln-x">${text}</span>${opt.zh && l.zh ? `<span class="ln-zh">${esc(l.zh)}</span>` : ""}</div>`;
  }
  function drawLine(i, force) {
    if (i === editI && !force) return;   // 正在打字的那一句不要重畫
    const el = document.getElementById("ln" + i); if (el && V && V.lines[i]) el.outerHTML = lineHtml(V.lines[i], i);
  }
  function highlight(scroll) {
    const box = $("#lines"); if (!box) return;
    if (wd && wd.i !== cur) { wd = null; drawWord(); }
    box.querySelectorAll(".ln.on").forEach(el => { const k = +el.dataset.li; if (k !== cur) drawLine(k); });
    drawLine(cur);
    if (scroll) { const el = document.getElementById("ln" + cur); el && el.scrollIntoView({ block: "center", behavior: "smooth" }); }
    if (opt.zh && V && (V.zhOff || !hasServer)) zhOne(cur);
  }
  function drawBar() {
    const b = $("#sbar"); if (!b || !V) return;
    const has = V.lines.length && !V.editing;
    b.hidden = !has;
    const pg = $("#sprog"); if (pg) pg.textContent = has ? `${cur < 0 ? "–" : cur + 1} / ${V.lines.length}${V.more ? "+" : ""}` : "";
    const micCls = recState === "listening" ? "on" : recState === "processing" || recState === "starting" ? "wait" : "";
    const status = recState === "starting" ? "準備麥克風…先不要講" : recState === "listening" ? "請說。唸完停一下自動結束" : recState === "processing" ? "評分中…" : cur < 0 ? "先點一句，或直接跟讀第 1 句" : "跟讀這句・點單字查意思";
    b.innerHTML = `${recState === "error" && recErr ? `<div class="sbar-err"><b>${esc(recErr.message)}</b>${recErr.code === "no_key" || recErr.code === "bad_key" ? `<span><button class="pill" data-sset>去設定</button><button class="pill" data-sdemo>先用示範模式</button></span>` : ""}</div>` : ""}
      <div class="sh-bot s5"><button class="side" data-sprev${cur <= 0 ? " disabled" : ""}>${IC.prev}<span>上一句</span></button>
        <button class="side" data-replay>${IC.play}<span>重播</span></button>
        <div><button class="mic ${micCls}" data-srec aria-label="跟讀">${IC.mic.replace('width="18" height="18"', 'width="36" height="36"')}</button></div>
        <button class="side" data-sres${scores[sel()] == null ? " disabled" : ""}>${IC.res}<span>結果</span></button>
        <button class="side" data-snext${cur >= V.lines.length - 1 ? " disabled" : ""}>${IC.next}<span>下一句</span></button></div>
      <div class="status">${status}</div>`;
  }
  function draw() {
    const box = $("#lines"); if (!box || !V) return;
    $("#shtitle").textContent = V.title || "影片跟讀";
    drawBar();
    if (!V.lines.length && V.loading) { box.innerHTML = `<div class="hint">正在整理逐句字幕（補標點、照角色和句子分行），大約 20 到 60 秒…</div>`; return; }
    if (!V.lines.length || V.editing) {
      box.innerHTML = `<div class="paste">
        <h3>${V.err ? (V.pasteErr ? "這段內容看不懂" : "自動產生沒有成功，改用手動貼") : "貼上這支影片的英文逐字稿"}</h3>
        ${V.err ? `<p class="err">${esc(V.err)}</p>` : ""}
        <ol class="steps"><li>在電腦或 iPad 打開這支 YouTube 影片</li><li>按影片說明下方的「顯示逐字稿」</li><li>全選逐字稿（含時間）複製，貼到下面</li></ol>
        <p class="mute">也可以貼 .srt 或 .vtt 字幕檔的內容。沒有時間點也能練，只是不能點句子跳到影片那一段。</p>
        <textarea id="tx" rows="8" placeholder="0:01&#10;Hi everyone, welcome back.&#10;0:04&#10;Today we're talking about..."></textarea>
        <div style="display:flex;gap:8px;margin-top:10px"><button class="big" data-txsave style="flex:1">產生逐句字幕</button>${V.lines.length ? `<button class="big secondary" data-txcancel style="flex:none;width:auto;padding:0 18px">取消</button>` : V.auto !== false && hasServer ? `<button class="big secondary" data-more style="flex:none;width:auto;padding:0 18px">再試自動</button>` : ""}</div>
      </div>`;
      return;
    }
    box.innerHTML = V.lines.map(lineHtml).join("") +
      (V.loading ? `<div class="hint">載入後面的字幕中…</div>` : V.auto && V.err ? `<div class="hint"><b class="err">${esc(V.err)}</b> <button class="pill" data-more>再試一次</button></div>` : V.auto && V.more ? `<button class="pill" data-more style="margin:12px auto;display:flex">載入後面 5 分鐘</button>` : "") +
      `<p class="mute ln-foot">${V.timed ? "" : "這份逐字稿沒有時間點，點句子不會跳到影片。<br>"}字幕有錯？點那一句再按「改字」。<br>${hasServer ? `<button class="del" data-refetch>${V.sure ? "再按一次確認（改過的字會不見）" : "重新抓字幕"}</button>` : ""}<button class="del" data-txedit>重新貼逐字稿</button></p>`;
  }
  function opts() {
    return `<button class="chip" data-sopt="rate" aria-pressed="${opt.rate < 1}" aria-label="播放速度 ${opt.rate} 倍，點一下切換">速度 ${opt.rate}×</button>
      <button class="chip" data-sopt="pause" aria-pressed="${opt.pause}">每句停</button>
      <button class="chip" data-sopt="loop" aria-pressed="${opt.loop}">${IC.loop} 循環</button>
      <button class="chip" data-sopt="zh" aria-pressed="${opt.zh}" aria-label="顯示每句的中文翻譯">中文</button>`;
  }

  function open(v) {
    const cached = load(cacheKey(v.id), null);
    V = { id: v.id, title: (cached && cached.title) || v.title || "", lines: cached && cached.lines || [], timed: cached ? cached.timed !== false : true, auto: !!(cached && cached.auto), more: cached ? cached.more !== false && !!cached.auto : true, next: cached && cached.next || 0, err: null, editing: false, loading: false };
    if (!V.title) fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + v.id)).then(r => r.ok ? r.json() : null).then(j => { if (j && j.title && V && V.id === v.id) { V.title = j.title; $("#shtitle").textContent = j.title; window.dispatchEvent(new CustomEvent("shadow-title", { detail: { id: v.id, title: j.title } })); } }).catch(() => {});
    cur = -1; stopAt = null; after = null; seekT = null; pausedAt = -1; ready = false; scores = {}; det = null; recState = "idle"; recErr = null; editI = -1; wd = null;
    if (!RATES.includes(opt.rate)) opt.rate = 1;
    const el = $("#shadow");
    el.innerHTML = `<div class="sh-top"><button class="x" data-sclose aria-label="關閉">×</button><b id="shtitle" class="sh-title"></b><span id="sprog" class="sprog" aria-label="第幾句"></span></div>
      <div class="sh-video"><div class="frame"><div id="yt"></div></div><div class="chips" id="sopts">${opts()}</div></div>
      <div class="sh-body" id="lines"></div>
      <div id="sword" class="sword" hidden></div>
      <div id="sbar" class="sbar"></div>
      <div id="sdetail" class="sheet sdetail" hidden></div>`;
    el.hidden = false; document.getElementById("tabs").hidden = true;
    draw(); mountPlayer(); loadScores();
    if (!V.lines.length) autoSubs(); else ensureZh();
  }
  function close() {
    clearInterval(tick); tick = null;
    try { player && player.destroy(); } catch (e) {}
    try { wAudio.pause(); speechSynthesis.cancel(); } catch (e) {}
    player = null; ready = false; Azure.cancel(); App.stopAudio(); V = null; det = null; wd = null; after = null; editI = -1;
    $("#shadow").hidden = true; $("#shadow").innerHTML = ""; document.getElementById("tabs").hidden = false;
  }

  document.addEventListener("click", e => {
    if (!V) return;
    if (e.target.closest("textarea")) return;
    const t = e.target.closest("button,[data-wd],[data-li],[data-open]"); if (!t || !t.closest("#shadow")) return;
    const d = t.dataset;
    if (V.sure && !("refetch" in d)) { V.sure = false; const b = $("[data-refetch]"); if (b) b.textContent = "重新抓字幕"; }
    if ("sclose" in d) return close();
    if ("dclose" in d) return closeDetail();
    if ("txsave" in d) return saveTranscript();
    if ("txedit" in d) { V.editing = true; return draw(); }
    if ("more" in d) { V.err = null; V.more = true; V.editing = false; return autoSubs(); }
    if ("txcancel" in d) { V.editing = false; V.err = null; return draw(); }
    if ("refetch" in d) { if (!V.sure) { V.sure = true; t.textContent = "再按一次確認（改過的字會不見）"; return; } return refetch(); }
    if (d.sopt) {
      if (d.sopt === "rate") { opt.rate = RATES[(RATES.indexOf(opt.rate) + 1) % RATES.length]; try { player.setPlaybackRate(opt.rate); } catch (e) {} }
      else opt[d.sopt] = !opt[d.sopt];
      store("shadow-opt", opt); $("#sopts").innerHTML = opts();
      if (d.sopt === "zh") { draw(); ensureZh(); }
      return;
    }
    // 單字卡
    if (d.wd != null) return openWord(+t.closest("[data-li]").dataset.li, +d.wd);
    if ("wclose" in d) return closeWord();
    if (d.wsay != null) return sayWord(d.wsay === "1");
    // 改一句的字
    if (d.edit != null) { try { player && player.pauseVideo(); } catch (e) {} stopAt = null; after = null; wd = null; drawWord(); editI = +d.edit; drawLine(editI, true); const x = $("#lnedit"); x && x.focus(); return; }
    if ("editcancel" in d) { const i = editI; editI = -1; return drawLine(i); }
    if ("editsave" in d) {
      const i = editI, l = V.lines[i], text = clean($("#lnedit").value);
      editI = -1;
      if (l && text && text !== l.text) { l.text = text; delete l.zh; delete scores[i]; save(); ensureZh(); App.recsFor(text).then(h => { if (V && V.lines[i] === l && h.length) { scores[i] = h[0].score; drawLine(i); drawBar(); } }); }
      drawLine(i); return drawBar();
    }
    if ("srec" in d) return doRec();
    if ("drec" in d) { const i = det.i; closeDetail(); cur = i; return doRec(); }
    if ("replay" in d) return playLine(sel());
    if ("sprev" in d) return go(-1);
    if ("snext" in d) return go(1);
    if ("sres" in d) return openRes(sel());
    if ("sset" in d) { close(); return App.goSettings(); }
    if ("sdemo" in d) { App.setDemo(true); recState = "idle"; return doRec(); }
    if (d.open != null) { e.stopPropagation(); return openRes(+d.open); }
    // 結果畫面裡的按鈕
    if (det) {
      const r = det.result;
      if (d.say != null) return playLine(det.i);
      if (d.sayw) return App.say(d.sayw, true);
      if ("mine" in d) { after = null; return playMine(r); }
      if ("ab" in d) { App.prime(r.audio); return playLine(det.i, () => { if (det) playMine(r); }); }   // 原聲播完馬上接我的，中間不留空白
      if (d.mineword != null) { const w = r.words[+d.mineword]; return playBlob(r.audio, w.t0, w.t1); }
      if (d.rec != null) { const x = det.hist[+d.rec]; if (x && x.result) { det.result = { ...x.result, audio: x.audio }; det.sel = null; drawDetail(); } return playBlob(x && x.audio); }
      if (d.w != null) { det.sel = +d.w; return drawDetail(); }
    }
    // 點哪一句就播哪一句（已選的那句點空白處也會重播）
    if (d.li != null && t.tagName !== "BUTTON" && editI < 0) return playLine(+d.li);
  });

  // 帳號同步拉到別台改過的設定：下次用到就是新的
  window.addEventListener("sync-pulled", () => { opt = Object.assign({ rate: 1, loop: false, pause: true, zh: false }, load("shadow-opt", {})); if (V && $("#sopts")) $("#sopts").innerHTML = opts(); });
  window.Shadow = { open, close, _parse: parseTranscript, _build: buildLines, _align: align, _needsPunct: needsPunct };
})();
