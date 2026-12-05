// 帳號同步：資料跟著帳號，不是跟著瀏覽器。
// 登入：一打開 App 先看到登入畫面，Email 加密碼（Supabase Auth），登入並同步完才進 App。帳號和密碼在 Supabase 後台開，App 裡不能自己註冊。只有白名單裡的信箱能用（資料庫的規則在擋，不是這個檔案）。
// 同步什麼：我的影片、字幕（含改過的字和翻譯）、分數和練習紀錄、每日課程進度、設定、Azure 金鑰。
// 不同步：錄音檔（留在這台手機的 IndexedDB）、單字卡的快取。
// 做法：App 照舊讀寫 localStorage；這個檔案在旁邊看哪些 key 變了，傳到雲端的 shadowlearn_kv（一個 key 一列）。每個 key 都是「比較新的蓋掉舊的」。
// 這個檔案要排在其他 js 前面載入。
(function () {
  const API = "https://azgtjxznqdppistljerl.supabase.co";
  const KEY = "sb_publishable_ET5R-JGxO06EGWSAGrxOOw_9sEckOAE";   // 可以公開的 key；真正的保護是資料庫的 RLS 規則
  const SYNCED = k => /^(azure-creds|stats|my-videos|prefs|shadow-opt|lesson-done|lesson-writes|shadow-[A-Za-z0-9_-]{11})$/.test(k);
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- 這台裝置上的同步狀態（用原本的 setItem，才不會自己觸發自己） ---------- */
  const rawSet = Storage.prototype.setItem, rawDel = Storage.prototype.removeItem;
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const put = (k, v) => { try { rawSet.call(localStorage, k, JSON.stringify(v)); } catch (e) {} };
  let ses = get("sync-session", null);   // { access_token, refresh_token, expires_at, id, email }
  let meta = get("sync-meta", {});       // key -> 最後修改時間（毫秒）
  let dirty = get("sync-dirty", []);     // 還沒傳上去的 key
  let ui = { step: "idle", email: "", msg: "", err: "" };   // 設定頁那張卡片的狀態
  let state = "", busy = false, timer = null, lastPull = 0, entering = false;   // entering：剛登入、第一次同步還沒好，登入畫面先不要收

  // 看 localStorage 的寫入：要同步的 key 一變就記下來，等一下傳
  Storage.prototype.setItem = function (k, v) { rawSet.call(this, k, v); if (this === localStorage && SYNCED(k)) touch(k); };
  Storage.prototype.removeItem = function (k) { rawDel.call(this, k); if (this === localStorage && SYNCED(k)) touch(k); };
  function touch(k) {
    meta[k] = Date.now(); put("sync-meta", meta);
    if (!dirty.includes(k)) { dirty.push(k); put("sync-dirty", dirty); }
    if (ses) { clearTimeout(timer); timer = setTimeout(sync, 1500); }
  }

  // 每個帳號的資料各自分開：換帳號或登出時，把這台手機上要同步的資料清掉（雲端那份還在，再登入就拉回來）
  function wipeLocal() {
    const ks = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (SYNCED(k)) ks.push(k); }
    ks.forEach(k => { try { rawDel.call(localStorage, k); } catch (e) {} });
    meta = {}; dirty = []; put("sync-meta", meta); put("sync-dirty", dirty);
  }
  // 錄音檔（IndexedDB，不同步）以前沒有標是誰的。歸給這台手機上「最早建立的帳號」，其他帳號看不到
  function noteOwner(id, created) {
    if (!created) return;
    const o = get("recs-owner", null);
    if (!o || (o.created && created < o.created)) put("recs-owner", { id, created });
  }

  /* ---------- Supabase：登入 ---------- */
  async function call(path, { method = "GET", body, token, prefer } = {}) {
    const h = { apikey: KEY, "content-type": "application/json" };
    if (token) h.authorization = "Bearer " + token;
    if (prefer) h.prefer = prefer;
    const r = await fetch(API + path, { method, headers: h, body: body == null ? undefined : JSON.stringify(body) });
    const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
    if (!r.ok) { const e = new Error((j && (j.msg || j.message || j.error_description || j.error)) || "連線失敗（" + r.status + "）"); e.status = r.status; throw e; }
    return j;
  }
  function setSession(s, user) {
    ses = s ? { access_token: s.access_token, refresh_token: s.refresh_token, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (+s.expires_in || 3600), id: user.id, email: user.email, created: user.created_at || (ses && ses.created) || null } : null;
    if (ses) put("sync-session", ses); else { try { rawDel.call(localStorage, "sync-session"); } catch (e) {} }
  }
  // 拿一個還沒過期的通行證；快過期就換新的
  let refreshing = null;
  async function token() {
    if (!ses) return null;
    if (ses.expires_at - 60 > Date.now() / 1000) return ses.access_token;
    refreshing = refreshing || call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: ses.refresh_token } })
      .then(s => setSession(s, s.user || ses))
      .catch(e => { if (e.status >= 400 && e.status < 500) { setSession(null); ui = { step: "idle", email: "", msg: "", err: "登入過期了，請再登入一次。資料都還在這台手機裡。" }; draw(); } throw e; })
      .finally(() => { refreshing = null; });
    await refreshing;
    return ses && ses.access_token;
  }
  async function login(email, password) {
    ui = { step: "busy", email, msg: "", err: "" }; draw();
    try { const s = await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } }); await signedIn(s, s.user); }
    catch (e) { ui = { step: "idle", email, msg: "", err: e.status === 400 || e.status === 401 || e.status === 422 ? "信箱或密碼不對，再試一次。" : e.status === 429 ? "試太多次了，等一分鐘再試。" : "登入沒有成功：" + e.message }; draw(); }
  }
  async function signedIn(s, user) {
    // 白名單：資料庫說不行就不行（就算跳過這一步，資料庫的規則一樣會擋）
    let ok = false;
    try { ok = (await call("/rest/v1/rpc/shadowlearn_allowed", { method: "POST", body: {}, token: s.access_token })) === true; } catch (e) {}
    if (!ok) {
      call("/auth/v1/logout", { method: "POST", token: s.access_token }).catch(() => {});
      ui = { step: "idle", email: "", msg: "", err: "「" + user.email + "」還沒開放使用。請用有開放的信箱登入。" }; return draw();
    }
    // 這台手機上次登入的是別的帳號：以前記的「誰比較新」不能用了，當成第一次同步（兩邊合併）
    // 第一次在這台手機登入（以前沒登入時存的資料）：合併進這個帳號。換成另一個帳號：先清掉上一個帳號的資料，只拿這個帳號自己的
    const prev = get("sync-user", null);
    if (prev && prev !== user.id) wipeLocal();
    else if (prev !== user.id) { meta = {}; dirty = []; put("sync-meta", meta); put("sync-dirty", dirty); }
    put("sync-user", user.id); noteOwner(user.id, user.created_at);
    entering = true; setSession(s, user);
    ui = { step: "idle", email: "", msg: "", err: "" }; draw();
    await sync(true);
    entering = false;
    window.dispatchEvent(new Event("sync-auth"));   // App 重新讀資料、重畫，然後才收掉登入畫面
    draw();
  }
  async function signOut() {
    if (dirty.length) await sync(true);   // 還沒傳上去的先傳，清掉之前要確定雲端有一份
    if (dirty.length) { state = "還有資料沒傳上去，連上網路後再登出"; return draw(); }
    const t = ses && ses.access_token;
    setSession(null); state = ""; wipeLocal();
    if (t) call("/auth/v1/logout", { method: "POST", token: t }).catch(() => {});
    ui = { step: "idle", email: "", msg: "已登出。你的資料都在帳號裡，再登入就回來。", err: "" }; draw();
    window.dispatchEvent(new Event("sync-auth"));
  }

  /* ---------- 同步 ---------- */
  // 這台手機從來沒同步過、雲端又已經有資料時：兩邊合起來，不要直接蓋掉其中一邊
  function mergeFirst(k, mine, theirs) {
    try {
      if (k === "my-videos") return theirs.concat(mine.filter(v => !theirs.some(x => x.id === v.id)));
      if (k === "lesson-done" || k === "lesson-writes") return { ...mine, ...theirs };
      if (k === "stats") {
        const o = { ph: { ...theirs.ph }, items: { ...mine.items, ...theirs.items }, days: { ...theirs.days } };
        Object.entries(mine.ph || {}).forEach(([p, v]) => { const x = o.ph[p] || { s: 0, n: 0 }; o.ph[p] = { s: x.s + v.s, n: x.n + v.n }; });
        Object.entries(mine.days || {}).forEach(([d, n]) => { o.days[d] = (o.days[d] || 0) + n; });
        return o;
      }
    } catch (e) {}
    return theirs;   // 其他的（設定、字幕）：用雲端的
  }
  async function sync(force) {
    if (!ses || busy) return;
    if (!navigator.onLine) { state = "沒有網路，連上之後會自動同步"; return draw(); }
    busy = true; state = "同步中…"; draw();
    try {
      const t = await token(); if (!t) throw new Error("沒有登入");
      // 1. 拉：雲端比較新的，寫進這台手機
      const changed = [];
      if (force || Date.now() - lastPull > 20000) {
        const rows = await call("/rest/v1/shadowlearn_kv?select=key,value,ts", { token: t });
        lastPull = Date.now();
        const remote = {};
        rows.forEach(r => {
          if (!SYNCED(r.key)) return;
          remote[r.key] = 1;
          const local = localStorage.getItem(r.key), mine = meta[r.key] || 0;
          if (r.ts > mine) {
            let v = r.value;
            if (!mine && local != null && v != null) {   // 第一次碰到這個 key：合併，合出來的再傳回雲端
              v = mergeFirst(r.key, get(r.key, null), r.value);
              if (JSON.stringify(v) !== JSON.stringify(r.value)) { meta[r.key] = Date.now(); if (!dirty.includes(r.key)) dirty.push(r.key); } else meta[r.key] = r.ts;
            } else { meta[r.key] = r.ts; dirty = dirty.filter(k => k !== r.key); }
            const next = v == null ? null : JSON.stringify(v);   // 雲端是 null：這個 key 在別台被刪掉了
            if (next !== local) { if (next == null) rawDel.call(localStorage, r.key); else rawSet.call(localStorage, r.key, next); changed.push(r.key); }
          } else if (r.ts < mine && !dirty.includes(r.key)) dirty.push(r.key);
        });
        // 這台有、雲端沒有的：傳上去
        for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (SYNCED(k) && !remote[k] && !dirty.includes(k)) { meta[k] = meta[k] || Date.now(); dirty.push(k); } }
        put("sync-meta", meta); put("sync-dirty", dirty);
      }
      // 2. 推：這台改過的，傳上雲端（一次 20 個）
      while (dirty.length) {
        const keys = dirty.slice(0, 20);
        const rows = keys.map(k => ({ user_id: ses.id, key: k, value: get(k, null), ts: meta[k] || Date.now(), updated_at: new Date().toISOString() }));
        await call("/rest/v1/shadowlearn_kv?on_conflict=user_id,key", { method: "POST", body: rows, token: t, prefer: "resolution=merge-duplicates,return=minimal" });
        dirty = dirty.filter(k => !keys.includes(k) || (meta[k] || 0) > rows[keys.indexOf(k)].ts);   // 傳的時候又被改了的，留著下次傳
        put("sync-dirty", dirty);
      }
      const d = new Date(); state = `已同步 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      busy = false; draw();
      if (changed.length) window.dispatchEvent(new CustomEvent("sync-pulled", { detail: { keys: changed } }));
    } catch (e) {
      busy = false;
      state = !ses ? "" : e.status === 401 || e.status === 403 ? "這個帳號沒有同步的權限" : "同步沒有成功，等一下會再試（" + e.message + "）";
      draw();
    }
  }

  /* ---------- 登入畫面（沒登入時蓋住整個 App）和設定頁的「帳號」卡片 ---------- */
  function inner() {
    return `<h3 style="font-size:20px">帳號</h3>
      <p><b>${esc(ses.email)}</b><br><span class="mute" id="syncstate">${esc(state || "已登入")}</span></p>
      <p class="mute">影片、字幕、分數、課程進度、設定、Azure 金鑰都跟著這個帳號。錄音只留在這台手機。</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="pill" data-sync="now"${busy ? " disabled" : ""}>立刻同步</button><button class="pill" data-sync="out">登出</button></div>`;
  }
  function gateInner() {
    if (ses) return `<h3 style="font-size:20px">${esc(ses.email)}</h3><p class="ok">登入成功，正在把你的資料拿回來…</p>`;
    const on = ui.step === "busy";
    return `<h3 style="font-size:20px">登入</h3>
      <p>你的影片、字幕、分數和設定都跟著帳號。</p>
      ${ui.err ? `<p class="err">${esc(ui.err)}</p>` : ""}${ui.msg ? `<p class="ok">${esc(ui.msg)}</p>` : ""}
      <div class="field"><label for="syncemail">Email</label><input id="syncemail" type="email" inputmode="email" autocomplete="username" autocapitalize="off" value="${esc(ui.email)}" placeholder="you@example.com"></div>
      <div class="field"><label for="syncpw">密碼</label><input id="syncpw" type="password" autocomplete="current-password"></div>
      <button class="big" data-sync="login"${on ? " disabled" : ""}>${on ? "登入中…" : "登入"}</button>`;
  }
  const card = () => ses ? `<div class="hero" id="synccard">${inner()}</div>` : "";
  function draw() {
    const need = !ses || entering;
    let g = $("#gate");
    if (!need) { if (g) g.remove(); }
    else {
      if (!g) {
        g = document.createElement("div"); g.id = "gate";
        g.innerHTML = `<div class="gate-in"><h1>口音教練</h1><div class="hero" id="gatecard"></div></div>`;
        document.body.appendChild(g);
      }
      // 正在打字、又沒有新的錯誤要顯示，就不要把輸入框重畫掉
      const typing = g.contains(document.activeElement) && /INPUT/.test(document.activeElement.tagName);
      if (!(typing && !ses && !ui.err && ui.step === "idle")) $("#gatecard").innerHTML = gateInner();
    }
    const c = $("#synccard"); if (c && ses) c.innerHTML = inner();
  }
  document.addEventListener("click", e => {
    const t = e.target.closest("[data-sync]"); if (!t) return;
    const a = t.dataset.sync;
    if (a === "login") {
      const v = ($("#syncemail").value || "").trim().toLowerCase(), pw = $("#syncpw").value || "";
      document.activeElement && document.activeElement.blur();
      if (!/^\S+@\S+\.\S+$/.test(v)) { ui.err = "這不像 Email，再看一下。"; ui.email = v; return draw(); }
      if (!pw) { ui.err = "還沒打密碼。"; ui.email = v; return draw(); }
      return login(v, pw);
    }
    if (a === "now") return sync(true);
    if (a === "out") return signOut();
  });
  document.addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    if (e.target.id === "syncemail") { const p = $("#syncpw"); p && p.focus(); }
    if (e.target.id === "syncpw") { const b = $('[data-sync="login"]'); b && b.click(); }
  });

  /* ---------- 什麼時候同步 ---------- */
  window.addEventListener("online", () => sync());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sync(); else if (dirty.length && ses) sync(); });
  // 一次性：修正之前換帳號時，上一個帳號的資料被併進新帳號。這台手機的資料都已經同步過，就清掉重拉這個帳號自己的
  if (get("sync-scope", 0) !== 1) { put("sync-scope", 1); if (ses && !dirty.length) wipeLocal(); }
  window.Sync = { card, sync, signedIn: () => !!ses, email: () => ses && ses.email, uid: () => ses && ses.id, recsOwner: () => (get("recs-owner", null) || {}).id || null, _synced: SYNCED, _merge: mergeFirst };
  draw();
  if (ses) sync(true);
})();
