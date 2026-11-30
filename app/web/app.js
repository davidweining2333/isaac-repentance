/* 以撒图鉴前端：模糊搜索 + 拍照识别。默认像素模板；可选 OpenCV ORB / DINOv2。 */
(function () {
  const G = window.GUIDE, R = window.RECOG || [];
  const IMG = (r) => r.image ? "../../" + r.image : (r.image_url || "");
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* 顶部导航是 sticky，搜索栏要吸在它下面；高度由 JS 实测后写入 CSS 变量 */
  const hdr = document.querySelector("header");
  const syncHeaderH = () => document.documentElement.style.setProperty("--header-h", hdr.offsetHeight + "px");
  syncHeaderH();
  window.addEventListener("resize", syncHeaderH);
  if (window.ResizeObserver) new ResizeObserver(syncHeaderH).observe(hdr);

  /* ---------- 顶部标签切换 ---------- */
  $$(".tabs .tab[data-view]").forEach(t => t.onclick = () => {
    $$(".tabs .tab[data-view]").forEach(x => x.classList.remove("on"));
    t.classList.add("on");
    ["search", "recognize", "about"].forEach(v => $("#view-" + v).style.display = (v === t.dataset.view ? "" : "none"));
    window.scrollTo(0, 0);
  });

  /* ---------- 模糊搜索：默认全类型 ---------- */
  const KIND_LABEL = { items: "道具", trinkets: "饰品", cards: "卡牌", pills: "药丸", rooms: "房间", sets: "套装" };
  const TYPE_LABEL = { active: "主动道具", passive: "被动道具" };
  const ROOM_META = {
    treasure: { label: "宝箱房", color: "#b58343" },
    shop: { label: "商店", color: "#5bb97a" },
    devil: { label: "恶魔房", color: "#e8654f" },
    angel: { label: "天使房", color: "#8fc7e8" },
    boss: { label: "Boss 房", color: "#d97a9e" },
    secret: { label: "秘密房", color: "#58b6c9" },
    library: { label: "图书馆", color: "#c08b2e" },
    planetarium: { label: "星球房", color: "#8a5bb0" },
    curse: { label: "诅咒房", color: "#7a5bb0" },
    golden: { label: "金箱子", color: "#d9a441" },
    redchest: { label: "红箱子", color: "#b84a4a" },
    wooden: { label: "木箱子", color: "#9a714a" },
    momschest: { label: "妈妈的箱子", color: "#c77d9a" },
    oldchest: { label: "旧箱子", color: "#8f8a78" },
    beggar: { label: "乞丐", color: "#a0a0a0" },
    keymaster: { label: "钥匙大师", color: "#c9b458" },
    shellgame: { label: "猜壳游戏", color: "#7aa2f7" },
    crane: { label: "夹娃娃机", color: "#d97a9e" }
  };
  const setById = new Map(((G && G.sets) || []).map(s => [s.id, s]));
  const itemById = new Map(((G && G.items) || []).map(x => [x.id, x]));
  const trinketById = new Map(((G && G.trinkets) || []).map(x => [x.id, x]));
  const setsFor = (r) => (r && r.sets ? r.sets.map(id => setById.get(id)).filter(Boolean) : []);

  /* 主动道具充能：数字=房间数；Ns=随时间自动充能；其余是特殊值。
     pip = 电池角标里显示的充能数量。 */
  function chargeInfo(r) {
    if (!r || r.type !== "active") return null;
    const raw = String(r.recharge ?? "").trim();
    const timed = raw.match(/^(\d+(?:\.\d+)?)s$/);
    if (timed) return {
      pip: raw, auto: true, value: `${timed[1]} 秒`,
      note: "自动充能（随时间恢复）",
      title: `自动充能 ${timed[1]} 秒（随时间恢复）`
    };
    if (/^\d+(?:\.\d+)?$/.test(raw)) return {
      pip: raw, auto: false, value: `${raw} 房间`,
      note: "非自动（清房间充能）",
      title: `充能 ${raw} 房间（非自动，清房间充能）`
    };
    const special = {
      unlimited: ["∞", "无限", "无充能条，可无限使用", "充能", "无限使用（无充能条）"],
      "one time": ["1", "1 次", "一次性使用（使用后消失）", "使用次数", "一次性使用（使用后消失）"],
      variable: ["?", "可变", "特殊（充能数可变）", "充能", "充能数可变（特殊）"],
      damage: ["?", "伤害", "伤害积累（非时间自动）", "充能", "伤害充能（造成伤害时积累）"],
      "1f": ["1", "每层 1 次", "特殊（每层重置）", "频率", "每层 1 次（特殊）"],
      "": ["?", "无数据", "特殊（未记录充能）", "充能", "特殊（未记录充能）"]
    }[raw];
    if (special) return {
      pip: special[0], auto: false, value: special[1],
      note: special[2], label: special[3], title: special[4]
    };
    return { pip: raw || "?", auto: false, value: raw, note: "特殊充能", label: "充能", title: `充能 ${raw}` };
  }
  const SEARCH_KINDS = [
    { key: "items", label: KIND_LABEL.items },
    { key: "trinkets", label: KIND_LABEL.trinkets },
    { key: "cards", label: KIND_LABEL.cards },
    { key: "sets", label: KIND_LABEL.sets },
    { key: "pills", label: KIND_LABEL.pills },
    { key: "rooms", label: KIND_LABEL.rooms }
  ];
  /* 「全部」只混合道具/饰品/卡牌；套装、药丸和房间只有切到各自分类才显示 */
  const ALL_KINDS = SEARCH_KINDS.filter(g => !["sets", "pills", "rooms"].includes(g.key));
  let kind = "all", query = "";
  let activeRoom = "all", activeRoomIds = null, activeRoomLabel = "";
  const activeQualities = new Set();
  const qualityKey = (q) => q == null ? "none" : String(q);

  function syncFilterRows() {
    const show = kind === "all" || kind === "items";
    ["#roomRow", "#qualityRow"].forEach(s => {
      const row = $(s);
      if (row) row.style.display = show ? "" : "none";
    });
  }

  function syncQualityChips() {
    $$("#qualityFilter .qopt").forEach(btn => {
      const q = btn.dataset.q;
      const on = q === "all" ? activeQualities.size === 0 : activeQualities.has(q);
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function qualitySummary() {
    const nums = [...activeQualities].filter(q => q !== "none").sort((a, b) => +b - +a);
    let out = nums.length ? "品质 " + nums.join("/") : "";
    if (activeQualities.has("none")) out += (out ? " + " : "") + "无品质";
    return out;
  }

  function setKind(k) {
    kind = k;
    /* 房间/品质筛选只属于道具；切到其他分类（含「全部」）时清掉，避免隐藏的筛选条件继续生效。 */
    if (k !== "items") {
      activeRoom = "all";
      activeRoomIds = null;
      activeRoomLabel = "";
      activeQualities.clear();
      syncQualityChips();
      const rs = $("#roomFilter");
      if (rs) rs.value = "all";
    }
    $$("#kindTabs .tab").forEach(x => x.classList.toggle("on", x.dataset.kind === k));
    syncFilterRows();
    render();
  }
  $$("#kindTabs .tab").forEach(t => t.onclick = () => setKind(t.dataset.kind));
  $("#q").addEventListener("input", e => {
    const had = !!query;
    query = e.target.value.trim().toLowerCase();
    /* 开始一次新搜索时自动回到「全部」，不被上次选中的分类限制；
       药丸/房间分类除外，否则输入会立刻跳到不含它们的「全部」。 */
    if (query && !had && activeRoom === "all" && !activeQualities.size && (kind === "items" || kind === "trinkets" || kind === "cards")) setKind("all");
    else render();
  });

  function score(rec, q) {
    if (!q) return 1;
    let s = 0;
    const zh = (rec.name_zh || "").toLowerCase(), en = (rec.name || "").toLowerCase();
    if (zh === q || en === q) s += 100;
    if (zh.includes(q)) s += 45;
    if (en.includes(q)) s += 40;
    for (const n of rec.nick || []) { const v = n.toLowerCase(); if (v === q) s += 90; else if (v.includes(q)) s += 50; }
    for (const l of rec.look || []) if (l.toLowerCase().includes(q)) s += 30;
    for (const p of rec.pinyin || []) if (p.includes(q.replace(/\s/g, ""))) s += 35;
    if ((rec.search || "").includes(q)) s += 12;
    return s;
  }

  function cardHTML(r, i, groupKey) {
    const name = r.name_zh || r.name || "";
    /* 套装：一张卡直接显示外观、效果和成员数量，点开看完整成员 */
    if (groupKey === "sets") {
      const effect = r.effect_zh || r.effect_en || "（暂无效果描述）";
      const count = ((r.item_ids || []).length + (r.trinket_ids || []).length);
      const pillNames = (r.pills_zh && r.pills_zh.length) ? r.pills_zh : (r.pills || []);
      const meta = [count ? `${count} 件可参与` : "", pillNames.length ? `药丸：${pillNames.join(" / ")}` : ""].filter(Boolean).join(" · ") || "暂无成员数据";
      const thresholdLabel = (!count && pillNames.length) ? `${r.threshold || 3} 颗药丸` : `集齐 ${r.threshold || 3} 件`;
      const thumb = (r.image || r.image_url)
        ? `<img class="set-thumb" src="${IMG(r)}" alt="${esc(name)}" loading="lazy" onerror="this.style.visibility='hidden'">`
        : `<div class="set-thumb ph">套</div>`;
      return `<div class="card k-sets set-card" data-idx="${i}" data-kind="sets"
        title="${esc(name)}：${esc(effect)}" aria-label="${esc(name)}，${esc(effect)}">
        ${thumb}
        <div class="set-info">
          <div class="set-name">${esc(name)}<span class="set-count">${thresholdLabel}</span></div>
          <div class="set-effect">${esc(effect)}</div>
          <div class="set-meta">${esc(meta)}</div>
        </div>
      </div>`;
    }
    /* 药丸外观随机、房间没有图标，直接展示名称和说明文字 */
    if (groupKey === "pills" || groupKey === "rooms") {
      const effect = r.desc_zh || "（暂无效果描述）";
      return `<div class="card k-${groupKey} pill-card" data-idx="${i}" data-kind="${groupKey}"
        title="${esc(name)}：${esc(effect)}" aria-label="${esc(name)}，${esc(effect)}">
        <div class="pill-name">${esc(name)}</div>
        <div class="pill-desc">${esc(effect)}</div>
      </div>`;
    }
    const thumb = (r.image || r.image_url)
      ? `<img class="thumb" src="${IMG(r)}" alt="${esc(name)}" loading="lazy" onerror="this.classList.add('noimg');this.src='${r.image_url || ""}'">`
      : `<div class="thumb ph" aria-label="${esc(name)}">?</div>`;
    /* 主动道具：左上角电池角标显示充能数量（被动道具无电池） */
    const label = groupKey === "items" && TYPE_LABEL[r.type]
      ? `${TYPE_LABEL[r.type]} · ${name}`
      : name;
    const qual = groupKey === "items" && r.quality != null
      ? `<span class="quality q${r.quality}" title="品质 ${r.quality}" aria-label="品质 ${r.quality}">${r.quality}</span>`
      : "";
    const charge = groupKey === "items" ? chargeInfo(r) : null;
    const chargeHTML = charge
      ? `<span class="battery${charge.auto ? " auto" : ""}" title="${esc(charge.title)}" aria-label="${esc(charge.title)}">${esc(charge.pip)}</span>`
      : "";
    /* 套装标记：右下角紫色「套」；房间来源：左下角彩色小点 */
    const setList = (groupKey === "items" || groupKey === "trinkets") ? setsFor(r) : [];
    const setMark = setList.length
      ? `<span class="setmark" title="${esc("套装：" + setList.map(s => s.name_zh || s.name).join(" / "))}" aria-label="${esc("可参与套装：" + setList.map(s => s.name_zh || s.name).join("、"))}">套</span>`
      : "";
    const roomList = groupKey === "items" ? (r.rooms || []) : [];
    const roomMark = roomList.length
      ? `<span class="roommarks" title="${esc("房间：" + roomList.map(x => x.label).join(" / "))}" aria-label="${esc("房间：" + roomList.map(x => x.label).join("、"))}">${roomList.slice(0, 4).map(x => `<i style="background:${(ROOM_META[x.key] || {}).color || "#98a0b0"}"></i>`).join("")}${roomList.length > 4 ? `<b>+${roomList.length - 4}</b>` : ""}</span>`
      : "";
    const extras = [setList.length ? "套装：" + setList.map(s => s.name_zh || s.name).join(" / ") : "", roomList.length ? "房间：" + roomList.map(x => x.label).join(" / ") : ""].filter(Boolean);
    const fullLabel = [charge ? `${label} · ${charge.title}` : label, ...extras].join(" · ");
    return `<div class="card k-${groupKey}" data-idx="${i}" data-kind="${groupKey}" title="${esc(fullLabel)}" aria-label="${esc(fullLabel)}">${thumb}${qual}${chargeHTML}${setMark}${roomMark}</div>`;
  }

  let lastList = [];

  function render() {
    const groups = kind === "all" ? ALL_KINDS : SEARCH_KINDS.filter(g => g.key === kind);
    const buckets = [];

    for (const g of groups) {
      const all = G[g.key] || [];
      let rows = all.map(r => ({ r, k: g.key, s: score(r, query) }))
        .filter(x => x.s > 0);
      if (g.key === "items") {
        if (activeRoomIds) rows = rows.filter(x => activeRoomIds.has(x.r.id));
        if (activeQualities.size) rows = rows.filter(x => activeQualities.has(qualityKey(x.r.quality)));
      }
      rows.sort((a, b) => b.s - a.s);
      buckets.push(rows);
    }

    const picked = [];
    if (!query && kind === "all") {
      /* 「全部」浏览时三类交替出现；药丸只在药丸分类显示 */
      const max = Math.max(0, ...buckets.map(b => b.length));
      for (let i = 0; i < max; i++) {
        for (const b of buckets) if (b[i]) picked.push(b[i]);
      }
    } else {
      for (const b of buckets) picked.push(...b);
    }
    if (query) picked.sort((a, b) => b.s - a.s);

    lastList = picked;

    let txt = `${picked.length} ${kind === "sets" ? "个套装" : "条"}`;
    if (query) txt += ` · “${query}”`;
    else if (kind === "all") txt += " · 全部类型（不含套装、药丸、房间）";
    if (activeRoom !== "all") txt += ` · ${activeRoomLabel}道具池`;
    if (activeQualities.size) txt += ` · ${qualitySummary()}`;
    $("#searchCnt").textContent = txt;
    const empty = (activeRoom !== "all" || activeQualities.size)
      ? "当前筛选条件没有匹配结果，换个房间/品质或清空搜索试试"
      : "没找到，换个俗称/拼音/长相试试";
    $("#results").innerHTML = lastList.map((x, i) => cardHTML(x.r, i, x.k)).join("") || `<div class="empty">${empty}</div>`;
  }

  /* 套装详情：效果 + 全部成员（道具/饰品可继续点开） */
  function openSetDetail(s) {
    const effect = s.effect_zh || s.effect_en || "（暂无效果描述）";
    const itemMembers = (s.item_ids || []).map(id => itemById.get(id)).filter(Boolean);
    const trinketMembers = (s.trinket_ids || []).map(id => trinketById.get(id)).filter(Boolean);
    const member = (x, kind) => {
      const name = x.name_zh || x.name || "";
      const thumb = (x.image || x.image_url)
        ? `<img src="${IMG(x)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`
        : `<span class="mph">?</span>`;
      return `<button type="button" class="msetmember" data-kind="${kind}" data-id="${x.id}" title="${esc(name)}">
        ${thumb}<span>${esc(name)}</span></button>`;
    };
    const head = (s.image || s.image_url)
      ? `<img src="${IMG(s)}" alt="" onerror="this.style.display='none'">`
      : `<div class="mph">套</div>`;
    const req = s.threshold || 3;
    const pillNames = (s.pills_zh && s.pills_zh.length) ? s.pills_zh : (s.pills || []);
    const pillNamesEn = s.pills || [];
    const pills = pillNames.length
      ? `<div class="mset-pill">药丸：${pillNames.map((p, i) => `<span class="ctag" title="${esc(pillNamesEn[i] || p)}">${esc(p)}</span>`).join("")}</div>`
      : "";
    const memberCount = itemMembers.length + trinketMembers.length;
    const reqText = memberCount
      ? (pillNames.length
        ? `收集以下 ${memberCount} 件成员，并使用「${pillNames.join(" / ")}」药丸后自动变形。`
        : `收集以下任意 ${req} 件道具或饰品后自动变形。`)
      : (pillNames.length
        ? `使用 ${req} 颗「${pillNames.join(" / ")}」药丸后自动变形。`
        : `集齐 ${req} 件成员后自动变形。`);
    const triggerLabel = (!memberCount && pillNames.length) ? `收集 ${req} 颗药丸后触发` : `集齐 ${req} 件触发`;
    $("#modal .mbody").innerHTML = `
      <div class="mhead">${head}
        <div><div class="mtitle">${esc(s.name_zh || s.name)}</div>
        <div class="msub">套装 / 变形 · ${triggerLabel}</div></div>
      </div>
      <div class="mset-desc">${esc(effect)}</div>
      <div class="mset-req">${esc(reqText)}${s.name ? `<span class="msub"> · ${esc(s.name)}</span>` : ""}</div>
      ${pills}
      ${itemMembers.length ? `<div class="mset-group-k">道具 · ${itemMembers.length}</div><div class="mset-members">${itemMembers.map(x => member(x, "items")).join("")}</div>` : ""}
      ${trinketMembers.length ? `<div class="mset-group-k">饰品 · ${trinketMembers.length}</div><div class="mset-members">${trinketMembers.map(x => member(x, "trinkets")).join("")}</div>` : ""}
      <div class="msub" style="margin-top:12px">套装 · ID ${s.id}${s.wiki_page ? ` · ${esc(s.wiki_page)}` : ""}</div>`;
    $("#modal").classList.add("on");
  }

  /* 卡片详情弹层 */
  function openDetail(r, kindKey) {
    if (kindKey === "sets") { openSetDetail(r); return; }
    const quality = r.quality != null ? `<span class="mq q${r.quality}">品质 ${r.quality}</span>` : "";
    const head = (r.image || r.image_url)
      ? `<img src="${IMG(r)}" onerror="this.style.display='none'">`
      : `<div class="mph pillph">${esc(KIND_LABEL[kindKey] || "")}</div>`;
    const tags = [...(r.nick || []), ...(r.look || [])];
    const sub = [r.name || "", TYPE_LABEL[r.type] || ""].filter(Boolean).join(" · ");
    const setList = setsFor(r);
    const setsHTML = setList.length
      ? `<div class="msets">
          <div class="msets-k">可参与套装</div>
          ${setList.map(s => `<div class="mset" data-set-id="${s.id}" role="button" tabindex="0" title="查看套装成员">
            <div class="mset-top"><b>${esc(s.name_zh || s.name)}</b><span>集齐 ${s.threshold || 3} 件 · 查看成员 ›</span></div>
            <div class="mset-effect">${esc(s.effect_zh || s.effect_en || "")}</div>
          </div>`).join("")}
        </div>`
      : "";
    const sources = r.sources || [];
    const sourcesHTML = sources.length
      ? `<div class="msources">
          <div class="msources-k">房间 / 来源</div>
          <div class="msource-list">${sources.map(x => `<span class="msource"><i style="background:${(ROOM_META[x.key] || {}).color || "#98a0b0"}"></i>${esc(x.label)}</span>`).join("")}</div>
        </div>`
      : (kindKey === "items" ? `<div class="msources none">特殊获得，没有固定的房间/道具池来源。</div>` : "");
    const charge = chargeInfo(r);
    const chargeHTML = charge
      ? `<div class="mcharge${charge.auto ? " auto" : ""}">
          <span class="mcharge-k">${esc(charge.label || "充能")}</span><b>${esc(charge.value)}</b>
          <span class="mcharge-note">${esc(charge.note)}</span>
        </div>`
      : "";
    const unlockName = r.unlocked_by_zh || r.unlocked_by || "";
    const unlockReq = r.requirements_zh || r.requirements || "";
    const unlockHTML = (unlockReq || unlockName)
      ? `<div class="munlock">
          <span class="munlock-k">解锁</span><b>${esc(unlockReq || unlockName)}</b>
          ${unlockReq && unlockName ? `<span class="munlock-note">成就「${esc(unlockName)}」</span>` : ""}
        </div>`
      : "";
    /* 跳转灰机中文 wiki：wiki_page 标记有 wiki 条目，页面名用中文名 */
    const wikiHref = (r.wiki_page && r.name_zh)
      ? "https://isaac.huijiwiki.com/wiki/" + encodeURIComponent(r.name_zh)
      : "";
    const wikiLink = wikiHref
      ? ` · <a class="mlink" href="${wikiHref}" target="_blank" rel="noopener">以撒 Wiki ↗</a>`
      : "";
    $("#modal .mbody").innerHTML = `
      <div class="mhead">${head}
        <div><div class="mtitle">${r.name_zh || r.name}</div>
        <div class="msub">${sub}</div>
        ${quality}</div>
      </div>
      ${r.quote ? `<div class="mquote">“${r.quote}”</div>` : ""}
      ${chargeHTML}
      <div class="mdesc">${(r.desc_zh || "（暂无效果描述）").replace(/</g, "&lt;")}</div>
      ${setsHTML}
      ${sourcesHTML}
      ${unlockHTML}
      ${tags.length ? `<div class="mtags">${tags.map(t => `<span class="ctag">${t}</span>`).join("")}</div>` : ""}
      <div class="msub" style="margin-top:10px">${KIND_LABEL[kindKey] || ""}${r.id != null ? " · ID " + r.id : ""}${wikiLink}</div>`;
    $("#modal").classList.add("on");
  }
  $("#results").addEventListener("click", e => {
    const c = e.target.closest(".card");
    if (!c) return;
    const item = lastList[+c.dataset.idx];
    if (item) openDetail(item.r, item.k);
  });
  $("#modal").addEventListener("click", e => {
    const member = e.target.closest(".msetmember");
    if (member) {
      const kind = member.dataset.kind;
      const rec = (kind === "trinkets" ? trinketById : itemById).get(+member.dataset.id);
      if (rec) openDetail(rec, kind);
      return;
    }
    const setRow = e.target.closest("[data-set-id]");
    if (setRow) {
      const set = setById.get(+setRow.dataset.setId);
      if (set) openSetDetail(set);
      return;
    }
    if (e.target.id === "modal" || e.target.closest(".mclose")) $("#modal").classList.remove("on");
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") $("#modal").classList.remove("on");
    const row = e.target.closest && e.target.closest("[data-set-id]");
    if (row && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      const set = setById.get(+row.dataset.setId);
      if (set) openSetDetail(set);
    }
  });

  render();

  /* ---------- 拍照识别：内置像素模板 / 可选自定义模型 ---------- */
  const recCanvas = $("#recCanvas"), ctx = recCanvas.getContext("2d");
  let img = null, sel = null, dragging = false, start = null;

  $("#drop").onclick = () => $("#file").click();
  $("#file").onchange = e => loadFile(e.target.files[0]);
  ["dragover", "drop"].forEach(ev => $("#drop").addEventListener(ev, e => {
    e.preventDefault();
    if (ev === "drop") loadFile(e.dataTransfer.files[0]);
  }));
  function loadFile(f) {
    if (!f) return;
    const fr = new FileReader();
    fr.onload = () => { const im = new Image(); im.onload = () => draw(im); im.src = fr.result; };
    fr.readAsDataURL(f);
  }
  function draw(im) {
    img = im; sel = null;
    const maxW = 640, sc = Math.min(1, maxW / im.width);
    recCanvas.width = im.width * sc; recCanvas.height = im.height * sc;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, recCanvas.width, recCanvas.height); // 白底，避免透明被当黑色
    ctx.drawImage(im, 0, 0, recCanvas.width, recCanvas.height);
    ["recBtn", "recAll", "reset"].forEach(id => $("#" + id).disabled = false);
    $("#recCnt").textContent = "已加载图片，可拖动框选道具。";
    $("#recResults").innerHTML = "";
    setQuality(null);
  }
  function pos(e) {
    const b = recCanvas.getBoundingClientRect();
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - b.left;
    const y = (e.touches ? e.touches[0].clientY : e.clientY) - b.top;
    return { x: x * recCanvas.width / b.width, y: y * recCanvas.height / b.height };
  }
  recCanvas.addEventListener("mousedown", e => { dragging = true; start = pos(e); });
  recCanvas.addEventListener("touchstart", e => { dragging = true; start = pos(e); e.preventDefault(); }, { passive: false });
  ["mousemove", "touchmove"].forEach(ev => recCanvas.addEventListener(ev, e => {
    if (!dragging) return; e.preventDefault();
    const p = pos(e);
    sel = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    redraw();
  }, { passive: false }));
  ["mouseup", "touchend"].forEach(ev => recCanvas.addEventListener(ev, () => {
    if (dragging) {
      dragging = false;
      if (sel && sel.w > 4 && sel.h > 4) queueQuality();
    }
  }));
  function redraw() {
    if (!img) return;
    ctx.drawImage(img, 0, 0, recCanvas.width, recCanvas.height);
    if (sel) { ctx.strokeStyle = "#e0a458"; ctx.lineWidth = 2; ctx.strokeRect(sel.x, sel.y, sel.w, sel.h); }
  }

  // ---- 无模型识别：24×24 彩色模板 + alpha 掩码 + 原图高分辨率裁切 + 自动前景框 + 多尺度/平移/旋转搜索 ----
  const META = window.RECOG_META || { S: 24, scale: 40 };
  let MODEL = [], modelName = "内置图标库";
  const b64ToBytes = s => {
    const bin = atob(s), a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a;
  };
  function decodeModel(list) {
    const out = [];
    for (const e of list) {
      if (!e.v || !e.m) continue;
      const vb = b64ToBytes(e.v), mb = b64ToBytes(e.m);
      const v = new Float32Array(vb.length);
      for (let i = 0; i < vb.length; i++) {
        const x = vb[i] > 127 ? vb[i] - 256 : vb[i];
        v[i] = x / META.scale;
      }
      const idx = [];
      const total = META.S * META.S;
      for (let p = 0; p < total; p++) {
        if ((mb[p >> 3] >> (7 - (p & 7))) & 1) idx.push(p * 3, p * 3 + 1, p * 3 + 2);
      }
      let sum = 0, sum2 = 0;
      for (let i = 0; i < v.length; i++) { sum += v[i]; sum2 += v[i] * v[i]; }
      out.push({ ...e, v, idx: Int32Array.from(idx), mv: sum / v.length, mvv: sum2 / v.length });
    }
    return out;
  }
  MODEL = decodeModel(R);
  const BUILTIN_MODEL_BY_KEY = new Map(MODEL.map(e => [e.kind + ":" + e.id, e]));
  const REC_BY_KEY = new Map(R.map(e => [e.kind + ":" + e.id, e]));
  const KIND_TO_GUIDE = { item: "items", trinket: "trinkets", card: "cards" };
  let lastResults = [];
  let activeEngine = "template";

  /* ---------- 场景 / 道具池先验 ----------
     宝箱房、商店、恶魔房等场景的道具池是已知的（json/item_pools.json）。
     先按场景过滤，能把 1000 个候选缩到几十到几百个；只过滤道具，
     饰品/卡牌始终保留，避免用户拍的是地上的饰品时被误删。 */
  const POOLS = window.RECOG_POOLS || {};
  const SCENE_POOLS = {
    treasure: ["Treasure Room", "Greed Treasure Room"],
    shop: ["Shop", "Greed Shop", "Baby Shop"],
    devil: ["Devil Room", "Greed Devil Room"],
    angel: ["Angel Room", "Greed Angel Room"],
    boss: ["Boss", "Greed Boss"],
    secret: ["Secret Room", "Ultra Secret Room", "Greed Secret Room"],
    library: ["Library", "Greed Library"],
    planetarium: ["Planetarium"],
    curse: ["Curse Room", "Greed Curse Room"]
  };
  const SCENE_LABELS = {
    treasure: "宝箱房", shop: "商店", devil: "恶魔房", angel: "天使房",
    boss: "Boss 房", secret: "秘密房", library: "图书馆",
    planetarium: "星球房", curse: "诅咒房"
  };

  /* 搜索页按房间道具池筛选道具。复用识别页的场景池映射，普通/贪婪模式合并。 */
  function setRoom(room) {
    activeRoom = room;
    activeRoomIds = null;
    activeRoomLabel = "";
    const sel = $("#roomFilter");
    if (sel) {
      sel.value = room;
      const opt = sel.selectedOptions && sel.selectedOptions[0];
      activeRoomLabel = opt ? opt.textContent : "";
    }
    if (room !== "all") {
      const ids = new Set();
      for (const n of (SCENE_POOLS[room] || [])) for (const id of (POOLS[n] || [])) ids.add(id);
      activeRoomIds = ids;
      if (kind !== "items") {
        kind = "items";
        $$("#kindTabs .tab").forEach(x => x.classList.toggle("on", x.dataset.kind === "items"));
      }
    }
    syncFilterRows();
    render();
  }
  const roomSel = $("#roomFilter");
  if (roomSel) {
    roomSel.onchange = () => setRoom(roomSel.value);
    syncFilterRows();
  }

  /* 搜索页按品质筛选道具，可多选；点「全部」清空。与房间道具池筛选叠加生效。 */
  const qualitySel = $("#qualityFilter");
  if (qualitySel) {
    qualitySel.addEventListener("click", e => {
      const btn = e.target.closest(".qopt");
      if (!btn) return;
      const q = btn.dataset.q;
      if (q === "all") activeQualities.clear();
      else if (activeQualities.has(q)) activeQualities.delete(q);
      else activeQualities.add(q);
      if (activeQualities.size && kind !== "items") {
        kind = "items";
        $$("#kindTabs .tab").forEach(x => x.classList.toggle("on", x.dataset.kind === "items"));
      }
      syncQualityChips();
      syncFilterRows();
      render();
    });
    syncQualityChips();
  }

  let activeScene = "auto";
  let activeSceneIds = null;
  function rebuildSceneFilter() {
    activeSceneIds = null;
    const names = SCENE_POOLS[activeScene];
    if (!names) return;
    const ids = new Set();
    for (const n of names) for (const id of (POOLS[n] || [])) ids.add(id);
    if (ids.size) activeSceneIds = ids;
  }
  function inScene(e) {
    if (!activeSceneIds || !e || e.kind !== "item") return true;
    return activeSceneIds.has(e.id);
  }
  function sceneLabel() {
    if (activeScene === "auto") return "场景不限";
    const name = SCENE_LABELS[activeScene] || activeScene;
    return activeSceneIds
      ? `${name}道具池（${activeSceneIds.size} 个道具 + 饰品/卡牌）`
      : `${name}（道具池未加载）`;
  }
  function sceneShort() {
    if (activeScene === "auto") return "";
    return (SCENE_LABELS[activeScene] || activeScene) + "池";
  }
  function sceneHintText() {
    if (activeScene === "auto") {
      return "场景不限：在全部 1000 个图标中匹配。选场景可按道具池缩小范围；饰品/卡牌始终保留。";
    }
    return `当前：${sceneLabel()}。只过滤道具；如果找的是饰品/卡牌，请选「不限」。`;
  }
  rebuildSceneFilter();

  /* 识别时不要用屏幕上缩小后的 640px 画布，而是从原图重新裁切。
     手机照片里道具可能只有几十像素，直接缩到 640 会先丢掉细节。 */
  function sourceFor(region, padFrac = 0.18) {
    const c = document.createElement("canvas");
    const cc = c.getContext("2d", { willReadFrequently: true });
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    let sx = 0, sy = 0, sw = iw, sh = ih;
    if (region) {
      const kx = iw / recCanvas.width, ky = ih / recCanvas.height;
      sx = region.x * kx; sy = region.y * ky;
      sw = region.w * kx; sh = region.h * ky;
      /* 选框稍微往外扩一点：手机上容易把图标边缘切掉，留出兜底空间。
         「贴合前景」会用 padFrac=0，避免外扩影响反推坐标。 */
      const padX = sw * padFrac, padY = sh * padFrac;
      sx = Math.max(0, sx - padX); sy = Math.max(0, sy - padY);
      sw = Math.min(iw - sx, sw + padX * 2);
      sh = Math.min(ih - sy, sh + padY * 2);
    }
    const max = region ? 1024 : 1280;
    const sc = Math.min(1, max / Math.max(sw, sh));
    c.width = Math.max(8, Math.round(sw * sc));
    c.height = Math.max(8, Math.round(sh * sc));
    cc.fillStyle = "#fff"; cc.fillRect(0, 0, c.width, c.height);
    cc.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  }

  /* ---------- 前景/背景分离 ----------
     手机截图和照片里，道具通常只占选框的一小块，周围是地板、墙、光晕或 UI。
     下面这套做法不依赖模型：先估计选框边缘的背景色，再把与背景相连的低对比像素
     泛洪掉，只留下中央的前景块；最后用前景包围盒裁切，避免背景进入模板/向量。
     对纯白底的图标（32×32 PNG）同样适用：边缘是白色，前景就是彩色像素。 */
  const FG_CACHE = new WeakMap();

  function medianOf(a) {
    if (!a.length) return 0;
    a.sort((x, y) => x - y);
    return a[a.length >> 1];
  }

  function otsuThreshold(hist, total) {
    let sum = 0;
    for (let i = 0; i < hist.length; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, bestVar = -1;
    for (let i = 0; i < hist.length; i++) {
      wB += hist[i];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += i * hist[i];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const v = wB * wF * (mB - mF) * (mB - mF);
      if (v > bestVar) { bestVar = v; best = i; }
    }
    return best;
  }

  function openMask(mask, N) {
    const e = new Uint8Array(N * N);
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      const p = y * N + x;
      if (mask[p] && mask[p - 1] && mask[p + 1] && mask[p - N] && mask[p + N] &&
          mask[p - N - 1] && mask[p - N + 1] && mask[p + N - 1] && mask[p + N + 1]) e[p] = 1;
    }
    const d = new Uint8Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = y * N + x;
      if (e[p]) { d[p] = 1; continue; }
      if (x > 0 && e[p - 1]) d[p] = 1;
      else if (x < N - 1 && e[p + 1]) d[p] = 1;
      else if (y > 0 && e[p - N]) d[p] = 1;
      else if (y < N - 1 && e[p + N]) d[p] = 1;
      else if (x > 0 && y > 0 && e[p - N - 1]) d[p] = 1;
      else if (x < N - 1 && y > 0 && e[p - N + 1]) d[p] = 1;
      else if (x > 0 && y < N - 1 && e[p + N - 1]) d[p] = 1;
      else if (x < N - 1 && y < N - 1 && e[p + N + 1]) d[p] = 1;
    }
    return d;
  }

  function dilateMask(mask, N) {
    const out = new Uint8Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = y * N + x;
      if (mask[p]) { out[p] = 1; continue; }
      if (x > 0 && mask[p - 1]) out[p] = 1;
      else if (x < N - 1 && mask[p + 1]) out[p] = 1;
      else if (y > 0 && mask[p - N]) out[p] = 1;
      else if (y < N - 1 && mask[p + N]) out[p] = 1;
      else if (x > 0 && y > 0 && mask[p - N - 1]) out[p] = 1;
      else if (x < N - 1 && y > 0 && mask[p - N + 1]) out[p] = 1;
      else if (x > 0 && y < N - 1 && mask[p + N - 1]) out[p] = 1;
      else if (x < N - 1 && y < N - 1 && mask[p + N + 1]) out[p] = 1;
    }
    return out;
  }

  function fillMaskHoles(mask, N) {
    const bg = new Uint8Array(N * N);
    const q = new Int32Array(N * N);
    let qh = 0, qt = 0;
    const push = p => { if (!mask[p] && !bg[p]) { bg[p] = 1; q[qt++] = p; } };
    for (let x = 0; x < N; x++) { push(x); push((N - 1) * N + x); }
    for (let y = 1; y < N - 1; y++) { push(y * N); push(y * N + N - 1); }
    while (qh < qt) {
      const p = q[qh++], x = p % N, y = (p / N) | 0;
      if (x > 0) push(p - 1);
      if (x < N - 1) push(p + 1);
      if (y > 0) push(p - N);
      if (y < N - 1) push(p + N);
    }
    const out = new Uint8Array(mask);
    for (let p = 0; p < N * N; p++) if (!mask[p] && !bg[p]) out[p] = 1;
    return out;
  }

  function segmentForeground(src, N = 96) {
    const c = document.createElement("canvas"); c.width = N; c.height = N;
    const cc = c.getContext("2d", { willReadFrequently: true });
    cc.fillStyle = "#fff"; cc.fillRect(0, 0, N, N);
    cc.drawImage(src, 0, 0, N, N);
    const px = cc.getImageData(0, 0, N, N).data;

    /* 选框最外圈通常是背景。取中位数和 MAD，作为背景色模型。 */
    const bw = Math.max(3, N >> 4);
    const rs = [], gs = [], bs = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (x >= bw && x < N - bw && y >= bw && y < N - bw) continue;
      const i = (y * N + x) * 4;
      rs.push(px[i]); gs.push(px[i + 1]); bs.push(px[i + 2]);
    }
    if (rs.length < 16) return null;
    const medR = medianOf(rs), medG = medianOf(gs), medB = medianOf(bs);
    const ar = rs.map(v => Math.abs(v - medR)), ag = gs.map(v => Math.abs(v - medG)), ab = bs.map(v => Math.abs(v - medB));
    const madR = medianOf(ar), madG = medianOf(ag), madB = medianOf(ab);
    const sr = Math.max(8, madR * 3), sg = Math.max(8, madG * 3), sb = Math.max(8, madB * 3);

    const score = new Float32Array(N * N);
    const hist = new Uint32Array(128);
    for (let p = 0; p < N * N; p++) {
      const i = p * 4;
      const dr = (px[i] - medR) / sr, dg = (px[i + 1] - medG) / sg, db = (px[i + 2] - medB) / sb;
      const s = Math.sqrt(dr * dr + dg * dg + db * db);
      score[p] = s;
      hist[Math.min(127, Math.round(s * 16))]++;
    }
    const thBin = otsuThreshold(hist, N * N);
    const threshold = Math.max(0.42, (thBin + 0.5) / 16);

    /* 只把“和边缘背景连通”的低对比区域当作背景。这样图标内部即使有
       和背景相近的颜色，只要被图标轮廓包住，就不会被误删。 */
    const cand = new Uint8Array(N * N);
    for (let p = 0; p < N * N; p++) cand[p] = score[p] < threshold * 1.08 ? 1 : 0;
    const bg = new Uint8Array(N * N);
    const q = new Int32Array(N * N);
    let qh = 0, qt = 0;
    const push = p => { if (cand[p] && !bg[p]) { bg[p] = 1; q[qt++] = p; } };
    for (let x = 0; x < N; x++) { push(x); push((N - 1) * N + x); }
    for (let y = 1; y < N - 1; y++) { push(y * N); push(y * N + N - 1); }
    while (qh < qt) {
      const p = q[qh++], x = p % N, y = (p / N) | 0;
      if (x > 0) push(p - 1);
      if (x < N - 1) push(p + 1);
      if (y > 0) push(p - N);
      if (y < N - 1) push(p + N);
    }
    let fg = new Uint8Array(N * N);
    let fgCount = 0;
    for (let p = 0; p < N * N; p++) if (!bg[p]) { fg[p] = 1; fgCount++; }
    const frac = fgCount / (N * N);
    if (frac < 0.006 || frac > 0.92) return null;

    fg = openMask(fg, N);
    if (!fg.some(v => v)) return null;

    /* 8 连通块：保留靠近中心的主块，以及紧挨着它的碎块（火焰、触须、光点等）。 */
    const labels = new Int32Array(N * N).fill(-1);
    const comps = [];
    for (let start = 0; start < N * N; start++) {
      if (!fg[start] || labels[start] >= 0) continue;
      const ci = comps.length;
      let head = 0, tail = 0, area = 0, sx = 0, sy = 0;
      let x0 = N, y0 = N, x1 = -1, y1 = -1, touch = 0;
      q[tail++] = start; labels[start] = ci;
      while (head < tail) {
        const p = q[head++], x = p % N, y = (p / N) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x === 0 || x === N - 1 || y === 0 || y === N - 1) touch = 1;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= N || ny < 0 || ny >= N) continue;
          const np = ny * N + nx;
          if (fg[np] && labels[np] < 0) { labels[np] = ci; q[tail++] = np; }
        }
      }
      const cx = sx / area, cy = sy / area;
      const dx = (cx - (N - 1) / 2) / (N / 2), dy = (cy - (N - 1) / 2) / (N / 2);
      const center = Math.max(0.18, 1.35 - 0.65 * Math.hypot(dx, dy));
      comps.push({ i: ci, area, x0, y0, x1, y1, cx, cy, score: area * center * (touch && area < N * N * 0.01 ? 0.5 : 1) });
    }
    if (!comps.length) return null;
    comps.sort((a, b) => b.score - a.score);
    const main = comps[0];
    if (main.area < Math.max(8, N * N * 0.0015)) return null;

    const keep = new Uint8Array(N * N);
    const take = new Uint8Array(comps.length);
    take[main.i] = 1;
    const mw = main.x1 - main.x0 + 1, mh = main.y1 - main.y0 + 1;
    const ex = Math.max(6, mw * 0.55), ey = Math.max(6, mh * 0.55);
    for (const c of comps) {
      if (c === main) continue;
      if (c.area < Math.max(4, main.area * 0.006)) continue;
      if (c.cx < main.cx - mw * 0.75 - ex || c.cx > main.cx + mw * 0.75 + ex) continue;
      if (c.cy < main.cy - mh * 0.75 - ey || c.cy > main.cy + mh * 0.75 + ey) continue;
      if (c.x1 < main.x0 - ex || c.x0 > main.x1 + ex) continue;
      if (c.y1 < main.y0 - ey || c.y0 > main.y1 + ey) continue;
      take[c.i] = 1;
    }
    for (let p = 0; p < N * N; p++) if (labels[p] >= 0 && take[labels[p]]) keep[p] = 1;
    const filled = fillMaskHoles(keep, N);
    const mask = dilateMask(filled, N);

    let x0 = N, y0 = N, x1 = -1, y1 = -1, count = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      if (!mask[y * N + x]) continue;
      count++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (count < 12) return null;
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w < 4 || h < 4 || w * h > N * N * 0.94) return null;
    const pad = Math.max(1, Math.round(Math.min(w, h) * 0.04));
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
    x1 = Math.min(N - 1, x1 + pad); y1 = Math.min(N - 1, y1 + pad);

    const maskCanvas = document.createElement("canvas");
    maskCanvas.width = N; maskCanvas.height = N;
    const mctx = maskCanvas.getContext("2d", { willReadFrequently: true });
    const mi = mctx.createImageData(N, N);
    for (let p = 0; p < N * N; p++) {
      if (!mask[p]) continue;
      const i = p * 4;
      mi.data[i] = 255; mi.data[i + 1] = 255; mi.data[i + 2] = 255; mi.data[i + 3] = 255;
    }
    mctx.putImageData(mi, 0, 0);

    return {
      N, mask, maskCanvas,
      bbox: {
        x: x0 / N * src.width, y: y0 / N * src.height,
        w: (x1 - x0 + 1) / N * src.width,
        h: (y1 - y0 + 1) / N * src.height
      }
    };
  }

  function foregroundFor(src) {
    if (FG_CACHE.has(src)) return FG_CACHE.get(src);
    const fg = segmentForeground(src);
    FG_CACHE.set(src, fg);
    return fg;
  }

  /* 旧版纯启发式前景框，只在分离失败时兜底。 */
  function autoBoxHeuristic(src) {
    const N = 80;
    const c = document.createElement("canvas"); c.width = N; c.height = N;
    const cc = c.getContext("2d", { willReadFrequently: true });
    cc.fillStyle = "#fff"; cc.fillRect(0, 0, N, N);
    cc.drawImage(src, 0, 0, src.width, src.height, 0, 0, N, N);
    const d = cc.getImageData(0, 0, N, N).data;
    const rs = [], gs = [], bs = [], gray = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      gray[y * N + x] = (d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114) / 255;
      if (x < 6 || x >= N - 6 || y < 6 || y >= N - 6) {
        rs.push(d[i]); gs.push(d[i + 1]); bs.push(d[i + 2]);
      }
    }
    const med = a => { a.sort((u, v) => u - v); return a[a.length >> 1]; };
    const br = med(rs) / 255, bg = med(gs) / 255, bb = med(bs) / 255;
    const scores = new Float32Array(N * N);
    for (let y = 4; y < N - 4; y++) for (let x = 4; x < N - 4; x++) {
      const p = y * N + x, i = p * 4;
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      const cd = Math.hypot(r - br, g - bg, b - bb);
      const gx = (gray[p + 1] - gray[p - 1]) * .5;
      const gy = (gray[p + N] - gray[p - N]) * .5;
      const gm = Math.hypot(gx, gy);
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const sat = (mx - mn) / (mx + 1e-6);
      const dx = (x - (N - 1) / 2) / (N / 2), dy = (y - (N - 1) / 2) / (N / 2);
      const center = Math.max(0, Math.min(1, 1.25 - 0.55 * Math.hypot(dx, dy)));
      scores[p] = (cd + gm * 0.9 + sat * 0.25 + (r + g + b) / 3 * 0.08) * center;
    }
    const sorted = Array.from(scores).sort((a, b) => a - b);
    /* 取高响应点；太低会把阴影/地面算进去，太高中小物体只剩一块高光 */
    const th = sorted[Math.floor(N * N * 0.85)];
    let x0 = N, y0 = N, x1 = 0, y1 = 0, count = 0;
    for (let y = 4; y < N - 4; y++) for (let x = 4; x < N - 4; x++) {
      if (scores[y * N + x] > th) {
        count++; if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (count < 20) return null;
    /* 百分位框通常会略小于物体，向外扩 7% */
    let bx = x0 / N * src.width, by = y0 / N * src.height;
    let bw = (x1 - x0 + 1) / N * src.width, bh = (y1 - y0 + 1) / N * src.height;
    const padX = bw * 0.07, padY = bh * 0.07;
    bx -= padX; by -= padY; bw += padX * 2; bh += padY * 2;
    bx = Math.max(0, bx); by = Math.max(0, by);
    bw = Math.min(src.width - bx, bw); bh = Math.min(src.height - by, bh);
    if (bw < 12 || bh < 12) return null;
    if (bw * bh > src.width * src.height * 0.92) return null;
    return { x: bx, y: by, w: bw, h: bh };
  }

  function autoBox(src) {
    const fg = foregroundFor(src);
    return fg ? fg.bbox : autoBoxHeuristic(src);
  }

  /* ---------- 拍摄质量门禁 ----------
     手机拍屏最常见的失败不是“模型不认识”，而是道具太小、画面太糊、反光过曝。
     先量一下，再决定要不要硬猜；严重不达标时直接提示重拍，避免给出误导性的 Top8。 */
  let qualityTimer = 0;
  function setQuality(q) {
    const el = $("#recQuality");
    if (!el) return;
    if (!q) {
      el.style.display = "none";
      el.textContent = "";
      el.className = "hint";
      return;
    }
    el.style.display = "";
    if (q.issues.length) {
      el.className = "hint " + (q.severe ? "q-bad" : "q-warn");
      el.textContent = (q.severe ? "⛔ " : "⚠️ ") + q.issues.join("；");
    } else {
      el.className = "hint q-ok";
      el.textContent = `✓ 图片质量可用：道具约 ${Math.round(q.itemPx)}px，清晰度${q.sharpLabel}`;
    }
  }

  function assessQuality(region) {
    if (!img) return null;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const kx = iw / recCanvas.width, ky = ih / recCanvas.height;
    const baseW = (region ? region.w : recCanvas.width) * kx;
    const baseH = (region ? region.h : recCanvas.height) * ky;
    const src = sourceFor(region);
    const fg = foregroundFor(src);

    let bx = 0, by = 0, bw = src.width, bh = src.height;
    if (fg && fg.bbox && fg.bbox.w > 8 && fg.bbox.h > 8) {
      bx = Math.max(0, fg.bbox.x); by = Math.max(0, fg.bbox.y);
      bw = Math.min(src.width - bx, fg.bbox.w);
      bh = Math.min(src.height - by, fg.bbox.h);
    } else {
      /* 没找到前景：取中间 70%，避免把整张房间背景算进清晰度 */
      bw = src.width * 0.7; bh = src.height * 0.7;
      bx = (src.width - bw) / 2; by = (src.height - bh) / 2;
    }

    const c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(src, bx, by, bw, bh, 0, 0, 128, 128);
    const d = g.getImageData(0, 0, 128, 128).data;
    const gray = new Float32Array(128 * 128);
    let white = 0;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      gray[p] = (r * 0.299 + gg * 0.587 + b * 0.114) / 255;
      if (r > 245 && gg > 245 && b > 245) white++;
    }
    let lapSum = 0, lapSum2 = 0, lapN = 0;
    for (let y = 1; y < 127; y++) for (let x = 1; x < 127; x++) {
      const p = y * 128 + x;
      const lap = 4 * gray[p] - gray[p - 1] - gray[p + 1] - gray[p - 128] - gray[p + 128];
      lapSum += lap; lapSum2 += lap * lap; lapN++;
    }
    const lapMean = lapSum / lapN;
    const lapVar = Math.max(0, lapSum2 / lapN - lapMean * lapMean);
    const whiteFrac = white / (128 * 128);

    /* 用前景框估计道具在“原图”里的像素尺寸；sourceFor 对选区会外扩 18%，
       这里粗略乘回 1.36，避免把尺寸估得太小。 */
    const fracW = fg && fg.bbox ? fg.bbox.w / src.width : 1;
    const fracH = fg && fg.bbox ? fg.bbox.h / src.height : 1;
    const pad = region ? 1.36 : 1;
    const refined = Math.min(baseW * fracW, baseH * fracH) * pad;
    const itemPx = Math.min(Math.min(baseW, baseH), refined || Infinity);

    const issues = [];
    let severe = false;
    if (region && itemPx < 24) {
      issues.push(`道具偏小（约 ${Math.round(itemPx)}px），建议靠近/放大后重拍`);
      if (itemPx < 12) severe = true;
    }
    if (region && fg && fg.bbox) {
      const b = fg.bbox;
      const touches = b.x <= 1 || b.y <= 1 || b.x + b.w >= src.width - 1 || b.y + b.h >= src.height - 1;
      /* 前景几乎铺满整个外扩选区时，多半是背景分割失败，不是用户切到了道具；
         只在“前景贴边且面积不大”时提示，减少松框/复杂背景下的误报。 */
      const areaFrac = (b.w * b.h) / Math.max(1, src.width * src.height);
      if (touches && areaFrac < 0.78) {
        issues.push("选区贴边，建议确认框住了完整道具");
      }
    }
    if (!region && fg && fg.bbox) {
      const areaFrac = (fg.bbox.w * fg.bbox.h) / (src.width * src.height);
      if (areaFrac < 0.10) issues.push("整图模式只适合图标占满画面，请改用框选");
      if (areaFrac < 0.02) severe = true;
    }
    if (lapVar < 0.00003) {
      /* 框得特别小时，放大到 128×128 会天然变糊；这种情况优先提示“框大一点”，
         不要误报成照片糊，也不要直接拦掉。 */
      if (itemPx >= 96) {
        issues.push("画面非常糊，建议拿稳、重新对焦");
        severe = true;
      } else {
        issues.push("画面偏糊/选区较小，建议框住整个道具");
      }
    } else if (lapVar < 0.00008) {
      issues.push("画面偏糊，建议拿稳/重新对焦");
    } else if (lapVar < 0.00018) {
      issues.push("画面略糊，结果可能不准");
    }
    if (iw >= 1000 && whiteFrac > 0.30) {
      issues.push("反光/过曝较多，建议换角度避开");
    }

    return {
      itemPx, lapVar, whiteFrac, issues, severe,
      sharpLabel: lapVar >= 0.00018 ? "良好" : lapVar >= 0.00008 ? "一般" : "偏低"
    };
  }

  function queueQuality() {
    clearTimeout(qualityTimer);
    qualityTimer = setTimeout(() => {
      setQuality(assessQuality(sel && sel.w > 4 ? sel : null));
    }, 150);
  }

  /* 手机照片常见偏色/白平衡漂移：额外生成一份按通道标准化的副本，
     与原图候选一起匹配，避免整张图偏黄/偏蓝时模板直接失效。 */
  function normalizedSource(src) {
    const c = document.createElement("canvas");
    c.width = src.width; c.height = src.height;
    const cc = c.getContext("2d", { willReadFrequently: true });
    cc.drawImage(src, 0, 0);
    const im = cc.getImageData(0, 0, c.width, c.height);
    const d = im.data, n = c.width * c.height;
    let sr = 0, sg = 0, sb = 0, qr = 0, qg = 0, qb = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      sr += r; sg += g; sb += b; qr += r * r; qg += g * g; qb += b * b;
    }
    const mr = sr / n, mg = sg / n, mb = sb / n;
    const dr = Math.sqrt(Math.max(qr / n - mr * mr, 1e-6)) || 1;
    const dg = Math.sqrt(Math.max(qg / n - mg * mg, 1e-6)) || 1;
    const db = Math.sqrt(Math.max(qb / n - mb * mb, 1e-6)) || 1;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.max(0, Math.min(255, (d[i] - mr) / dr * 48 + 128));
      d[i + 1] = Math.max(0, Math.min(255, (d[i + 1] - mg) / dg * 48 + 128));
      d[i + 2] = Math.max(0, Math.min(255, (d[i + 2] - mb) / db * 48 + 128));
    }
    cc.putImageData(im, 0, 0);
    return c;
  }

  function candidates(src) {
    const S = META.S, out = [];
    const ANGLES = [-14, -7, 0, 7, 14];
    const SHIFTS = [-0.18, 0, 0.18];
    const bases = [];
    /* 用户原选框：适合框得比较准的情况 */
    for (const margin of [0, 0.08, 0.18, 0.30, 0.42]) {
      bases.push({
        x: src.width * margin / 2, y: src.height * margin / 2,
        w: src.width * (1 - margin), h: src.height * (1 - margin)
      });
    }
    /* 自动前景框：框大了、道具只占一小块时用 */
    const auto = autoBox(src);
    if (auto) {
      /* 前景框通常只包住本体，向外再放一点，给深色描边、火焰/触须留位置 */
      for (const grow of [0.10, 0.24, 0.42]) {
        const gx = auto.w * grow / 2, gy = auto.h * grow / 2;
        const x0 = Math.max(0, auto.x - gx), y0 = Math.max(0, auto.y - gy);
        const x1 = Math.min(src.width, auto.x + auto.w + gx);
        const y1 = Math.min(src.height, auto.y + auto.h + gy);
        bases.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      }
      for (const margin of [0, 0.12, 0.25, 0.40, 0.52]) {
        bases.push({
          x: auto.x + auto.w * margin / 2, y: auto.y + auto.h * margin / 2,
          w: auto.w * (1 - margin), h: auto.h * (1 - margin)
        });
      }
    }
    /* 旧版启发式框仍然有价值：当图标几乎占满画面、边缘背景很窄时，
       泛洪分割可能把一圈边框算进来，而旧框反而更贴合。两套框都作为候选，
       模板距离会自己选更合适的那个，不需要二选一。 */
    const oldAuto = autoBoxHeuristic(src);
    if (oldAuto && (!auto || Math.abs(oldAuto.x - auto.x) > 1 || Math.abs(oldAuto.y - auto.y) > 1 ||
        Math.abs(oldAuto.w - auto.w) > 1 || Math.abs(oldAuto.h - auto.h) > 1)) {
      for (const margin of [0, 0.12, 0.25, 0.40, 0.52]) {
        bases.push({
          x: oldAuto.x + oldAuto.w * margin / 2, y: oldAuto.y + oldAuto.h * margin / 2,
          w: oldAuto.w * (1 - margin), h: oldAuto.h * (1 - margin)
        });
      }
    }
    /* 中心裁切：图标通常位于选框中央；背景纹理/网格会让 autoBox 偏掉时兜底 */
    const side = Math.min(src.width, src.height);
    for (const frac of [0.34, 0.46, 0.60, 0.76]) {
      const s = side * frac;
      bases.push({
        x: (src.width - s) / 2, y: (src.height - s) / 2, w: s, h: s
      });
    }
    const c = document.createElement("canvas"); c.width = S; c.height = S;
    const cc = c.getContext("2d", { willReadFrequently: true });
    const seen = new Set();
    const sources = [src, normalizedSource(src)];
    for (let si = 0; si < sources.length; si++) {
      const source = sources[si];
      for (const b of bases) {
        const bw = Math.max(8, b.w), bh = Math.max(8, b.h);
        for (const fx of SHIFTS) for (const fy of SHIFTS) {
          const cw = Math.min(source.width, Math.max(8, Math.round(bw)));
          const ch = Math.min(source.height, Math.max(8, Math.round(bh)));
          let x0 = Math.round(b.x + bw * fx);
          let y0 = Math.round(b.y + bh * fy);
          x0 = Math.max(0, Math.min(x0, source.width - cw));
          y0 = Math.max(0, Math.min(y0, source.height - ch));
          const key = si + ":" + x0 + "," + y0 + "," + cw + "," + ch;
          if (seen.has(key)) continue;
          seen.add(key);
          for (const ang of ANGLES) {
            cc.clearRect(0, 0, S, S);
            cc.save();
            cc.translate(S / 2, S / 2);
            cc.rotate(ang * Math.PI / 180);
            cc.drawImage(source, x0, y0, cw, ch, -S / 2, -S / 2, S, S);
            cc.restore();
            const d = cc.getImageData(0, 0, S, S).data;
            const f = new Float32Array(S * S * 3);
            for (let i = 0, j = 0; i < S * S; i++) {
              f[j++] = d[i * 4] / 255; f[j++] = d[i * 4 + 1] / 255; f[j++] = d[i * 4 + 2] / 255;
            }
            /* 只保留极轻的大裁切偏好：中心裁切/小图标候选不应因为面积小而吃亏 */
            const prior = 0.012 * (1 - Math.min(1, (cw * ch) / (src.width * src.height)));
            out.push({ f, prior });
          }
        }
      }
    }
    return out;
  }

  function renderRecResults(items, title) {
    lastResults = items;
    $("#recCnt").textContent = title;
    $("#recResults").innerHTML = items.map((e, i) => `
      <div class="result" data-i="${i}">
        <img src="${e.image ? "../../" + e.image : (e.image_url || "")}" onerror="this.src='${e.image_url || ""}'">
        <div>
          <div class="cname"><span class="czh">${e.name_zh || e.name}</span><span class="badge">${KIND_LABEL[e.kind + "s"] || e.kind}</span>${e._badge || ""}</div>
          <div style="color:#8b93a3;font-size:11.5px">${e.name || ""}</div>
          <div class="score">${e._scoreText || ""}</div>
        </div>
      </div>`).join("");
    if (window.matchMedia("(max-width:640px)").matches) {
      requestAnimationFrame(() => $("#recCnt").scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }

  function templateDistance(m, C) {
    const idx = m.idx, n = idx.length;
    let bd = Infinity;
    for (let ci = 0; ci < C.length; ci++) {
      const cand = C[ci], q = cand.f;
      let sq = 0, sq2 = 0, dot = 0;
      for (let i = 0; i < n; i++) {
        const x = q[idx[i]];
        sq += x; sq2 += x * x; dot += m.v[i] * x;
      }
      const mean = sq / n;
      const sd = Math.sqrt(Math.max(sq2 / n - mean * mean, 1e-9));
      const d = m.mvv + 1 - 2 * (dot / n - m.mv * mean) / sd + cand.prior;
      if (d < bd) bd = d;
    }
    return bd;
  }

  function templateResults(region, limit = 8, srcOverride = null) {
    if (!MODEL.length) return null;
    const src = srcOverride || sourceFor(region);
    const C = candidates(src), t0 = performance.now();
    /* 场景过滤：只跳过不在当前道具池里的“道具”，饰品/卡牌始终参与。 */
    const allIdx = [];
    for (let k = 0; k < MODEL.length; k++) if (inScene(MODEL[k])) allIdx.push(k);
    let idxs = allIdx;
    let poolNote = activeSceneIds ? ` · ${sceneShort()}` : "";
    if (!idxs.length) {
      idxs = Array.from(MODEL.keys());
      poolNote = " · 场景池无匹配，已回退全库";
    }
    const best = new Float32Array(idxs.length);
    for (let i = 0; i < idxs.length; i++) best[i] = templateDistance(MODEL[idxs[i]], C);
    const order = idxs.map((k, i) => ({ k, d: best[i] })).sort((a, b) => a.d - b.d).slice(0, limit);
    const ms = Math.round(performance.now() - t0);
    const gap = order.length > 1 ? order[1].d - order[0].d : 1;
    const near = gap < 0.025;
    const low = order[0].d > 0.72;
    const note = near ? " · 候选很接近，请点开确认" : (low ? " · 匹配度偏低，请确认" : "");
    const items = order.map(({ k, d }, rank) => {
      const e = MODEL[k];
      const tpl = Math.max(0, Math.min(1, 1 - d / 1.5));
      const conf = Math.round(tpl * 100);
      return { ...e, _tpl: tpl, _badge: rank === 0 ? `<span class="badge" style="background:${near ? "#8a5a24" : "#2e6b46"}">${near ? "最接近" : "最佳"}</span>` : "", _scoreText: `匹配度 ${conf}%` };
    });
    return {
      items, ms, near, low,
      modelCount: idxs.length,
      cropCount: C.length,
      title: `识别结果（像素模板${poolNote} · ${idxs.length} 个模板 · ${ms}ms）${note} · 点击查看详情`
    };
  }

  function recognizeTemplate(region) {
    const r = templateResults(region, 8);
    if (!r) { $("#recCnt").textContent = "模型未加载。"; return; }
    renderRecResults(r.items, r.title);
  }

  async function recognize(region) {
    if (!img) { $("#recCnt").textContent = "请先上传/拍照。"; return; }
    const q = assessQuality(region);
    setQuality(q);
    if (q && q.severe) {
      $("#recCnt").textContent = `⛔ ${q.issues.join("；")}。请调整后重试。`;
      lastResults = [];
      $("#recResults").innerHTML = "";
      return;
    }
    if (activeEngine === "template" || activeEngine === "custom") {
      recognizeTemplate(region);
      return;
    }
    try {
      await prepareEngine(activeEngine);
    } catch (e) {
      if (activeEngine === "phone") {
        setEngineStatus(`拍屏模型加载失败：${e && e.message ? e.message : e}；已回退像素模板。`);
        recognizeTemplate(region);
        return;
      }
      $("#recCnt").textContent = `引擎加载失败：${e && e.message ? e.message : e}`;
      $("#engineStatus").style.display = "";
      $("#engineStatus").textContent = "可以切回「像素模板」立即识别；拍屏模型 / ORB / 端侧向量首次需要联网加载一次资源。";
      return;
    }
    try {
      if (activeEngine === "orb") recognizeOrb(region);
      else if (activeEngine === "embed") await recognizeEmbed(region);
      else if (activeEngine === "phone") await recognizePhone(region);
    } catch (e) {
      if (activeEngine === "phone") {
        setEngineStatus(`拍屏模型加载失败：${e && e.message ? e.message : e}；已回退像素模板。`);
        recognizeTemplate(region);
        return;
      }
      $("#recCnt").textContent = `识别失败：${e && e.message ? e.message : e}`;
    }
  }
  $("#recBtn").onclick = () => recognize(sel && sel.w > 4 ? sel : null);
  $("#recAll").onclick = () => recognize(null);
  $("#recResults").addEventListener("click", e => {
    const el = e.target.closest(".result");
    if (!el) return;
    const rec = lastResults[+el.dataset.i];
    if (!rec) return;
    const kindKey = KIND_TO_GUIDE[rec.kind] || "items";
    const arr = G[kindKey] || [];
    const full = arr.find(x => x.id === rec.id) || arr.find(x => x.name === rec.name) || rec;
    openDetail(full, kindKey);
  });

  /* ---------- 两个新识别引擎：OpenCV.js ORB / Transformers.js DINOv2 ---------- */
  const engineStatus = $("#engineStatus");
  function setEngineStatus(text) {
    if (!engineStatus) return;
    engineStatus.style.display = text ? "" : "none";
    engineStatus.textContent = text || "";
  }
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error("加载失败：" + src));
      document.head.appendChild(s);
    });
  }

  /* 把选框/自动前景框标准化成正方形白底图。模板库和查询图使用同一套裁切规则。 */
  function canonicalCanvas(src, size = 256, margin = 0.06) {
    const c = document.createElement("canvas");
    c.width = size; c.height = size;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; g.fillRect(0, 0, size, size);
    let sx = 0, sy = 0, sw = src.width, sh = src.height;
    const ab = autoBox(src);
    if (ab && ab.w > 8 && ab.h > 8 && ab.w * ab.h < src.width * src.height * 0.92) {
      const pad = Math.max(2, Math.min(ab.w, ab.h) * margin);
      sx = Math.max(0, ab.x - pad); sy = Math.max(0, ab.y - pad);
      sw = Math.min(src.width - sx, ab.w + pad * 2);
      sh = Math.min(src.height - sy, ab.h + pad * 2);
    } else {
      /* 没找到前景：取中心正方形，避免把整张游戏截图的背景全带进来 */
      const side = Math.min(src.width, src.height) * 0.92;
      sx = (src.width - side) / 2; sy = (src.height - side) / 2; sw = side; sh = side;
    }
    const inner = size * (1 - margin * 2);
    const sc = Math.min(inner / sw, inner / sh);
    const dw = Math.max(1, sw * sc), dh = Math.max(1, sh * sc);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(src, sx, sy, sw, sh, (size - dw) / 2, (size - dh) / 2, dw, dh);
    return c;
  }

  /* 在 canonicalCanvas 的基础上，把前景以外的背景刷成白色，并返回对齐的
     前景 mask。DINOv2 / ORB 的模板是在白底图标上生成的；查询图也去掉背景后，
     颜色、边缘和特征点才不会把地板、墙壁、UI 算进去。 */
  function canonicalClean(src, size = 256, margin = 0.06) {
    const c = document.createElement("canvas");
    c.width = size; c.height = size;
    const g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; g.fillRect(0, 0, size, size);

    const fg = foregroundFor(src);
    let box = fg ? fg.bbox : null;
    let useMask = !!box;
    if (!box || box.w * box.h > src.width * src.height * 0.92) {
      useMask = false;
      const ab = autoBoxHeuristic(src);
      if (ab && ab.w > 8 && ab.h > 8 && ab.w * ab.h < src.width * src.height * 0.92) {
        box = ab;
      } else {
        const side = Math.min(src.width, src.height) * 0.92;
        box = { x: (src.width - side) / 2, y: (src.height - side) / 2, w: side, h: side };
      }
    }

    const inner = size * (1 - margin * 2);
    const sc = Math.min(inner / box.w, inner / box.h);
    const dw = Math.max(1, box.w * sc), dh = Math.max(1, box.h * sc);
    const dx = (size - dw) / 2, dy = (size - dh) / 2;

    let maskOut = null;
    if (useMask && fg) {
      const tmp = document.createElement("canvas");
      tmp.width = size; tmp.height = size;
      const tg = tmp.getContext("2d", { willReadFrequently: true });
      tg.imageSmoothingEnabled = true; tg.imageSmoothingQuality = "high";
      tg.drawImage(src, box.x, box.y, box.w, box.h, dx, dy, dw, dh);

      const mc = document.createElement("canvas");
      mc.width = size; mc.height = size;
      const mg = mc.getContext("2d", { willReadFrequently: true });
      mg.imageSmoothingEnabled = true; mg.imageSmoothingQuality = "high";
      const mx = Math.max(0, box.x / src.width * fg.N);
      const my = Math.max(0, box.y / src.height * fg.N);
      const mw = Math.min(fg.N - mx, box.w / src.width * fg.N);
      const mh = Math.min(fg.N - my, box.h / src.height * fg.N);
      mg.drawImage(fg.maskCanvas, mx, my, mw, mh, dx, dy, dw, dh);

      tg.globalCompositeOperation = "destination-in";
      tg.drawImage(mc, 0, 0);
      tg.globalCompositeOperation = "source-over";
      g.drawImage(tmp, 0, 0);
      maskOut = mc;
    } else {
      g.drawImage(src, box.x, box.y, box.w, box.h, dx, dy, dw, dh);
    }
    return { canvas: c, mask: maskOut };
  }

  function recFor(kind, id) {
    return REC_BY_KEY.get(kind + ":" + id) || null;
  }

  /* ---------- ② OpenCV.js ORB：预计算描述子 + BFMatcher 投票 ---------- */
  const orbState = { ready: false, promise: null, cv: null, entries: null, counts: null, train: null, ids: null, bf: null };

  async function ensureOpenCV() {
    if (window.cv && window.cv.Mat && window.cv.ORB) return true;
    if (!window.__ocvLoadPromise) {
      window.__ocvLoadPromise = loadScript("vendor/opencv.js").catch(e => {
        window.__ocvLoadPromise = null;
        throw e;
      });
    }
    await window.__ocvLoadPromise;
    const t0 = Date.now();
    while (Date.now() - t0 < 120000) {
      const c = window.cv;
      if (c && c.Mat && c.ORB && c.BFMatcher && c.KeyPointVector) return true;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error("OpenCV.js 初始化超时");
  }

  async function ensureOrb() {
    if (orbState.ready) return orbState;
    if (orbState.promise) return orbState.promise;
    orbState.promise = (async () => {
      setEngineStatus("正在加载 OpenCV.js（约 11MB，首次较慢）…");
      /* 注意：cv 对象自带 then()，不能从 async 函数直接 return cv，否则会被当成 Promise 递归等待。 */
      await ensureOpenCV();
      const cv = window.cv;
      if (!window.ORB_DB) {
        setEngineStatus("正在加载 ORB 特征库（约 4MB）…");
        await loadScript("recog/orb_db.js");
      }
      const db = window.ORB_DB;
      const entries = db.entries || [];
      const counts = new Array(entries.length);
      const raw = new Array(entries.length);
      let total = 0;
      for (let i = 0; i < entries.length; i++) {
        const b = b64ToBytes(entries[i].d);
        raw[i] = b; counts[i] = b.length / 32; total += counts[i];
      }
      const train = new cv.Mat(total, 32, cv.CV_8U);
      const ids = new Int32Array(total);
      let row = 0;
      for (let i = 0; i < entries.length; i++) {
        train.data.set(raw[i], row * 32);
        for (let j = 0; j < counts[i]; j++) ids[row + j] = i;
        row += counts[i];
      }
      orbState.cv = cv; orbState.entries = entries; orbState.counts = counts;
      orbState.train = train; orbState.ids = ids;
      orbState.bf = new cv.BFMatcher(cv.NORM_HAMMING, false);
      orbState.ready = true;
      setEngineStatus(`ORB 已就绪：${entries.length} 个模板 / ${total} 个特征点。`);
      return orbState;
    })();
    try { return await orbState.promise; }
    catch (e) { orbState.promise = null; throw e; }
  }

  function orbQuery(cv, canvas, maskCanvas) {
    const rgba = cv.imread(canvas);
    const gray = new cv.Mat();
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
    const orb = new cv.ORB(150, 1.2, 8, 16, 0, 2, cv.ORB_HARRIS_SCORE, 31, 10);
    const kp = new cv.KeyPointVector();
    const desc = new cv.Mat();
    let mask = new cv.Mat();
    let maskRgba = null;
    try {
      if (maskCanvas) {
        maskRgba = cv.imread(maskCanvas);
        mask = new cv.Mat();
        cv.cvtColor(maskRgba, mask, cv.COLOR_RGBA2GRAY);
      }
      orb.detectAndCompute(gray, mask, kp, desc);
      const out = desc.rows ? desc.clone() : null;
      return { desc: out, kps: kp.size() };
    } finally {
      if (maskRgba) maskRgba.delete();
      kp.delete(); desc.delete(); mask.delete(); orb.delete(); gray.delete(); rgba.delete();
    }
  }

  function orbVotes(state, desc) {
    const cv = state.cv;
    const votes = new Map();
    const ratio = Number(state.entries && window.ORB_DB.meta.ratio) || 0.78;
    const maxDist = Number(window.ORB_DB.meta.dist) || 64;
    let matches = null;
    try {
      matches = new cv.DMatchVectorVector();
      state.bf.knnMatch(desc, state.train, matches, 2);
      for (let i = 0; i < matches.size(); i++) {
        const rowm = matches.get(i);
        if (rowm.size() >= 2) {
          const a = rowm.get(0), b = rowm.get(1);
          if (a.distance < ratio * b.distance && a.distance < maxDist) {
            const ti = state.ids[a.trainIdx];
            votes.set(ti, (votes.get(ti) || 0) + 1);
          }
        }
        rowm.delete();
      }
    } catch (e) {
      /* 某些精简版 OpenCV.js 没有 DMatchVectorVector，退回最近邻计数 */
      if (matches) { try { matches.delete(); } catch (_) {} }
      matches = new cv.DMatchVector();
      state.bf.match(desc, state.train, matches);
      for (let i = 0; i < matches.size(); i++) {
        const a = matches.get(i);
        if (a.distance < maxDist) {
          const ti = state.ids[a.trainIdx];
          votes.set(ti, (votes.get(ti) || 0) + 1);
        }
      }
    } finally {
      if (matches) { try { matches.delete(); } catch (_) {} }
    }
    return votes;
  }

  function recognizeOrb(region) {
    const state = orbState;
    if (!state.ready) { $("#recCnt").textContent = "ORB 尚未就绪。"; return; }
    const src = sourceFor(region);
    const clean = canonicalClean(src, 192, 0.06);
    const canvas = clean.canvas;
    const t0 = performance.now();
    let q;
    try { q = orbQuery(state.cv, canvas, clean.mask); }
    catch (e) { $("#recCnt").textContent = "ORB 特征提取失败：" + e.message; return; }
    if (!q || !q.desc || q.desc.rows < 6) {
      if (q && q.desc) q.desc.delete();
      setEngineStatus("ORB 没提取到足够特征点，已回退像素模板。");
      recognizeTemplate(region);
      return;
    }
    const votes = orbVotes(state, q.desc);
    const qn = q.desc.rows;
    q.desc.delete();
    const ms = Math.round(performance.now() - t0);
    /* 先按场景过滤，再排序；否则不在当前道具池里的模板会占掉前 8 名。 */
    const ranked = [...votes.entries()]
      .map(([ti, count]) => ({ ti, count, rec: recFor(state.entries[ti].k, state.entries[ti].id) }))
      .filter(x => x.rec && inScene(x.rec))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
    /* 照片模糊、图标很小的时候 ORB 可能只命中 1–2 个点，这时排序基本是噪声；
       直接回退到像素模板，避免把错误候选强行标成“最佳”。 */
    if (!ranked.length || ranked[0].count < 3) {
      setEngineStatus(`ORB 匹配点太少（最高 ${ranked.length ? ranked[0].count : 0} 个），已回退像素模板。`);
      recognizeTemplate(region);
      return;
    }
    const items = ranked.map((x, rank) => ({
      ...x.rec,
      _badge: rank === 0 ? '<span class="badge" style="background:#2e6b46">最佳</span>' : "",
      _scoreText: `匹配点 ${x.count}`
    }));
    const gap = ranked.length > 1 ? ranked[0].count - ranked[1].count : 999;
    const note = gap <= 1 ? " · 候选很接近，请点开确认" : "";
    const poolNote = activeSceneIds ? ` · ${sceneShort()}` : "";
    renderRecResults(items, `识别结果（OpenCV ORB${poolNote} · 查询 ${qn} 个特征点 · ${ms}ms）${note} · 点击查看详情`);
  }

  /* ---------- ③ Transformers.js + DINOv2：CLS 向量 + 颜色/边缘/灰度特征 ---------- */
  const embedState = { ready: false, promise: null, pipe: null, rawImage: null, entries: null, meta: null };

  /* ---------- ④ 拍屏 CNN：手机照片专用小模型 ----------
     训练数据是“拍屏幕”合成图（透视、摩尔纹、反光、模糊、JPEG、杂乱背景），
     输入 96×96，输出 1000 类。清晰截图仍建议用像素模板。 */
  const phoneState = { ready: false, promise: null, model: null, processor: null, rawImage: null, labels: null, recs: null };

  async function ensureEmbed() {
    if (embedState.ready) return embedState;
    if (embedState.promise) return embedState.promise;
    embedState.promise = (async () => {
      setEngineStatus("正在加载端侧向量模型 DINOv2（约 24MB，首次需下载并缓存）…");
      const mod = await import(new URL("vendor/transformers/transformers.min.js", location.href).href);
      const env = mod.env;
      env.allowRemoteModels = false;
      env.localModelPath = new URL("vendor/models/", location.href).href;
      env.backends.onnx.wasm.wasmPaths = new URL("vendor/transformers/", location.href).href;
      env.backends.onnx.wasm.numThreads = 1;
      env.backends.onnx.wasm.simd = true;
      const pipe = await mod.pipeline("image-feature-extraction", "dinov2-small", { quantized: true });
      if (!window.EMBED_DB) {
        setEngineStatus("正在加载向量库（约 2MB）…");
        await loadScript("recog/embed_db.js");
      }
      const db = window.EMBED_DB;
      const entries = (db.entries || []).map(e => {
        const u = b64ToBytes(e.v);
        return { ...e, q: new Int8Array(u.buffer), s: e.s, n: e.n };
      });
      embedState.pipe = pipe; embedState.rawImage = mod.RawImage;
      embedState.entries = entries; embedState.meta = db.meta; embedState.ready = true;
      setEngineStatus(`端侧向量已就绪：DINOv2-small / ${entries.length} 个模板 / 1408 维混合向量。`);
      return embedState;
    })();
    try { return await embedState.promise; }
    catch (e) { embedState.promise = null; throw e; }
  }

  async function ensurePhone() {
    if (phoneState.ready) return phoneState;
    if (phoneState.promise) return phoneState.promise;
    phoneState.promise = (async () => {
      setEngineStatus("正在加载拍屏小模型（约 4MB，首次需下载并缓存）…");
      const mod = await import(new URL("vendor/transformers/transformers.min.js", location.href).href);
      const env = mod.env;
      env.allowRemoteModels = false;
      env.localModelPath = new URL("vendor/models/", location.href).href;
      env.backends.onnx.wasm.wasmPaths = new URL("vendor/transformers/", location.href).href;
      env.backends.onnx.wasm.numThreads = 1;
      env.backends.onnx.wasm.simd = true;
      const model = await mod.AutoModelForImageClassification.from_pretrained("phone-cnn", {
        local_files_only: true,
        quantized: false
      });
      const processor = await mod.AutoProcessor.from_pretrained("phone-cnn", { local_files_only: true });
      const labels = await (await fetch(
        new URL("vendor/models/phone-cnn/labels.json", location.href).href,
        { cache: "no-cache" }
      )).json();
      const recs = (labels.classes || []).map(c => recFor(c.kind, c.id));
      phoneState.model = model;
      phoneState.processor = processor;
      phoneState.rawImage = mod.RawImage;
      phoneState.labels = labels;
      phoneState.recs = recs;
      phoneState.ready = true;
      setEngineStatus(`拍屏小模型已就绪：96×96 / ${recs.filter(Boolean).length} 类 / 本地推理。`);
      return phoneState;
    })();
    try { return await phoneState.promise; }
    catch (e) { phoneState.promise = null; throw e; }
  }

  function normalizeFloat(a) {
    let n = 0;
    for (let i = 0; i < a.length; i++) n += a[i] * a[i];
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < a.length; i++) a[i] /= n;
    return a;
  }

  function embedQueryFeatures(canvas, dino, maskCanvas) {
    const g = canvas.getContext("2d", { willReadFrequently: true });
    const d = g.getImageData(0, 0, 256, 256).data;
    let fgMask = null;
    if (maskCanvas) {
      const md = maskCanvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, 256, 256).data;
      fgMask = new Uint8Array(256 * 256);
      for (let p = 0; p < fgMask.length; p++) fgMask[p] = md[p * 4 + 3] > 96 ? 1 : 0;
    }
    const hist = new Float32Array(512);
    const gray = new Float32Array(256 * 256);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      gray[p] = (r * .299 + gg * .587 + b * .114) / 255;
      if ((!fgMask || fgMask[p]) && Math.min(r, gg, b) < 245) hist[(r >> 5) * 64 + (gg >> 5) * 8 + (b >> 5)]++;
    }
    for (let i = 0; i < 512; i++) hist[i] = Math.sqrt(hist[i]);
    normalizeFloat(hist);
    const edge = new Float32Array(256 * 256);
    for (let y = 1; y < 255; y++) for (let x = 1; x < 255; x++) {
      const p = y * 256 + x;
      const gx = -gray[p - 257] + gray[p - 255] - 2 * gray[p - 1] + 2 * gray[p + 1] - gray[p + 255] + gray[p + 257];
      const gy = -gray[p - 257] - 2 * gray[p - 256] - gray[p - 255] + gray[p + 255] + 2 * gray[p + 256] + gray[p + 257];
      edge[p] = Math.hypot(gx, gy) > 0.28 ? 1 : 0;
    }
    const e16 = new Float32Array(256), g16 = new Float32Array(256);
    for (let by = 0; by < 16; by++) for (let bx = 0; bx < 16; bx++) {
      let se = 0, sg = 0;
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const p = (by * 16 + y) * 256 + bx * 16 + x;
        se += edge[p]; sg += gray[p];
      }
      e16[by * 16 + bx] = se / 256; g16[by * 16 + bx] = sg / 256;
    }
    let me = 0, mg = 0;
    for (let i = 0; i < 256; i++) { me += e16[i]; mg += g16[i]; }
    me /= 256; mg /= 256;
    for (let i = 0; i < 256; i++) { e16[i] -= me; g16[i] -= mg; }
    normalizeFloat(e16); normalizeFloat(g16);
    const dinoN = normalizeFloat(Float32Array.from(dino));
    return [dinoN, hist, e16, g16];
  }

  async function recognizeEmbed(region) {
    const state = embedState;
    if (!state.ready) { $("#recCnt").textContent = "端侧向量模型尚未就绪。"; return; }
    const t0 = performance.now();
    const src = sourceFor(region);
    const clean = canonicalClean(src, 256, 0.06);
    const canvas = clean.canvas;
    let out;
    try {
      /* Transformers.js v2.17 的 RawImage 没有 fromCanvas，直接用 ImageData 构造。 */
      const g = canvas.getContext("2d", { willReadFrequently: true });
      const id = g.getImageData(0, 0, 256, 256);
      const raw = new state.rawImage(id.data, 256, 256, 4);
      out = await state.pipe(raw);
    } catch (e) {
      $("#recCnt").textContent = "端侧模型推理失败：" + (e.message || e);
      return;
    }
    const dims = out.dims || [];
    const dino = dims.length === 3 ? out.data.slice(0, dims[2]) : out.data.slice(0, 384);
    if (out && typeof out.dispose === "function") out.dispose();
    const feats = embedQueryFeatures(canvas, dino, clean.mask);
    const qn = feats.map(a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s) || 1; });
    const blocks = state.meta.blocks, weights = state.meta.weights;
    const scores = [];
    for (let ei = 0; ei < state.entries.length; ei++) {
      const e = state.entries[ei];
      const rec = recFor(e.k, e.id);
      if (!rec || !inScene(rec)) continue;
      let off = 0, score = 0;
      for (let b = 0; b < blocks.length; b++) {
        const dim = blocks[b];
        let dot = 0;
        for (let i = 0; i < dim; i++) dot += e.q[off + i] * feats[b][i];
        /* DB 是 int8 分块量化，先乘回每块 scale 再算余弦 */
        score += weights[b] * (dot * (e.s[b] || 1)) / ((e.n[b] || 1) * qn[b]);
        off += dim;
      }
      scores.push([ei, score]);
    }
    if (!scores.length) {
      setEngineStatus("当前场景池没有向量候选，已回退像素模板。");
      recognizeTemplate(region);
      return;
    }
    scores.sort((a, b) => b[1] - a[1]);
    const maxScore = weights.reduce((a, b) => a + b, 0) || 1;

    /* DINOv2 负责整体语义，像素模板负责局部颜色/轮廓复核。
       向量模型对“粉色肉块”这类形状容易混淆，只靠 CLS 会输给形似的错误图标；
       对前 24 个候选补算一次模板距离，通常几十毫秒，能把明显的错误压下去。 */
    const C = candidates(src);
    const ranked = [];
    for (const [ei, score] of scores.slice(0, 24)) {
      const e = state.entries[ei];
      const rec = recFor(e.k, e.id);
      if (!rec) continue;
      const m = BUILTIN_MODEL_BY_KEY.get(e.k + ":" + e.id);
      const td = m ? templateDistance(m, C) : 1.5;
      const tpl = Math.max(0, Math.min(1, 1 - td / 1.5));
      const emb = score / maxScore;
      ranked.push({ rec, score, tpl, combined: emb * 0.70 + tpl * 0.30 });
    }
    ranked.sort((a, b) => b.combined - a.combined);
    const ms = Math.round(performance.now() - t0);
    const items = ranked.slice(0, 8).map((x, rank) => ({
      ...x.rec,
      _badge: rank === 0 ? '<span class="badge" style="background:#2e6b46">最佳</span>' : "",
      _scoreText: `综合 ${Math.round(x.combined * 100)}% · DINOv2 ${x.score.toFixed(2)} · 模板 ${Math.round(x.tpl * 100)}%`
    }));
    const gap = ranked.length > 1 ? ranked[0].combined - ranked[1].combined : 1;
    const note = gap < 0.025 ? " · 候选很接近，请点开确认" : "";
    const poolNote = activeSceneIds ? ` · ${sceneShort()}` : "";
    renderRecResults(items, `识别结果（DINOv2 + 像素模板复核${poolNote} · ${ms}ms）${note} · 点击查看详情`);
  }

  async function recognizePhone(region, candidateN = 64) {
    const state = phoneState;
    if (!state.ready) { $("#recCnt").textContent = "拍屏小模型尚未就绪。"; return; }
    const t0 = performance.now();
    const src = sourceFor(region);

    const canvas = document.createElement("canvas");
    canvas.width = 96; canvas.height = 96;
    const g = canvas.getContext("2d", { willReadFrequently: true });
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(src, 0, 0, src.width, src.height, 0, 0, 96, 96);

    let out;
    try {
      const id = g.getImageData(0, 0, 96, 96);
      const raw = new state.rawImage(id.data, 96, 96, 4);
      const inputs = await state.processor(raw);
      out = await state.model(inputs);
    } catch (e) {
      const tr = templateResults(region, 8, src);
      if (tr && tr.items.length) {
        renderRecResults(tr.items, `${tr.title} · 拍屏模型失败，已回退像素模板`);
        return tr.items;
      }
      $("#recCnt").textContent = "拍屏模型推理失败：" + (e.message || e);
      return;
    }
    const logits = out && out.logits && out.logits.data;
    if (!logits) {
      const tr = templateResults(region, 8, src);
      if (tr && tr.items.length) {
        renderRecResults(tr.items, `${tr.title} · 拍屏模型无输出，已回退像素模板`);
        return tr.items;
      }
      $("#recCnt").textContent = "拍屏模型没有返回 logits。";
      return;
    }

    /* 场景过滤只作用于道具；饰品/卡牌始终保留。 */
    const allowed = [];
    for (let i = 0; i < state.recs.length; i++) {
      const rec = state.recs[i];
      if (rec && inScene(rec)) allowed.push(i);
    }
    if (!allowed.length) {
      setEngineStatus("当前场景池没有可用候选，已回退像素模板。");
      recognizeTemplate(region);
      return;
    }

    let max = -Infinity;
    for (const i of allowed) if (logits[i] > max) max = logits[i];
    let sum = 0;
    for (const i of allowed) sum += Math.exp(logits[i] - max);
    const prob = i => Math.exp(logits[i] - max) / (sum || 1);

    /* 反向混合：CNN 先提出候选（取前 64，召回足够高），像素模板只对这
       64 个候选算距离。这样既保留模板对局部颜色/轮廓的精度，又只做几十
       次模板距离，而不是对 1000 类全扫一遍。 */
    allowed.sort((a, b) => logits[b] - logits[a]);
    const C = candidates(src);
    const W_MODEL = 0.35;
    const ranked = allowed.slice(0, candidateN).map(i => {
      const rec = state.recs[i];
      const m = BUILTIN_MODEL_BY_KEY.get(rec.kind + ":" + rec.id);
      const d = m ? templateDistance(m, C) : 1.5;
      const tpl = Math.max(0, Math.min(1, 1 - d / 1.5));
      const p = prob(i);
      return { rec, tpl, p, combined: tpl * (1 - W_MODEL) + p * W_MODEL };
    }).sort((a, b) => b.combined - a.combined);
    const gap = ranked.length > 1 ? ranked[0].combined - ranked[1].combined : 1;
    const items = ranked.slice(0, 8).map((x, rank) => ({
      ...x.rec,
      _badge: rank === 0 ? `<span class="badge" style="background:${gap < 0.04 ? "#8a5a24" : "#2e6b46"}">${gap < 0.04 ? "最接近" : "最佳"}</span>` : "",
      _scoreText: `综合 ${Math.round(x.combined * 100)}% · 模板 ${Math.round(x.tpl * 100)}% · 拍屏 ${Math.round(x.p * 100)}%`
    }));
    const note = gap < 0.04 ? " · 候选很接近，请点开确认" : "";
    const poolNote = activeSceneIds ? ` · ${sceneShort()}` : "";
    const ms = Math.round(performance.now() - t0);
    renderRecResults(items, `识别结果（拍屏 CNN + 像素模板复核${poolNote} · ${ms}ms）${note} · 点击查看详情`);
    if (out.logits && typeof out.logits.dispose === "function") out.logits.dispose();
    return items;
  }

  async function prepareEngine(name) {
    if (name === "orb") return ensureOrb();
    if (name === "embed") return ensureEmbed();
    if (name === "phone") return ensurePhone();
    return null;
  }

  /* ---------- 识别后端切换 ---------- */
  $("#backend").onchange = () => {
    const v = $("#backend").value;
    activeEngine = v;
    lastResults = [];
    $("#recResults").innerHTML = "";
    $("#recCnt").textContent = "";
    if (v === "template") {
      MODEL = decodeModel(R); modelName = "内置图标库";
      $("#backendHint").textContent = `当前：内置 ${MODEL.length} 个图标模板（像素模板）。`;
      setEngineStatus("");
    } else if (v === "custom") {
      $("#backendHint").textContent = "当前：自定义模板。请选择与 recognition.js 同格式的 JSON。";
      $("#modelFile").click();
    } else if (v === "phone") {
      $("#backendHint").textContent = "当前：拍屏 CNN 小模型（手机照片专用，道具/饰品/卡牌，约 4MB）。首次使用会加载并缓存，之后离线可用；清晰截图仍建议像素模板。";
      prepareEngine("phone").catch(e => setEngineStatus("拍屏模型加载失败：" + e.message + "。可切回像素模板。"));
    } else if (v === "orb") {
      $("#backendHint").textContent = "当前：OpenCV.js ORB 特征点匹配（道具/饰品/卡牌，不含药丸）。首次使用会加载约 11MB 引擎和 4MB 特征库。";
      prepareEngine("orb").catch(e => setEngineStatus("ORB 加载失败：" + e.message + "。可切回像素模板。"));
    } else if (v === "embed") {
      $("#backendHint").textContent = "当前：端侧 DINOv2 向量匹配（道具/饰品/卡牌，不含药丸）。首次使用会加载约 24MB 模型 + 运行库，之后离线可用。";
      prepareEngine("embed").catch(e => setEngineStatus("端侧模型加载失败：" + e.message + "。可切回像素模板。"));
    }
  };
  /* ---------- 场景 / 道具池切换 ---------- */
  $("#sceneHint").textContent = sceneHintText();
  $("#scene").onchange = () => {
    activeScene = $("#scene").value;
    rebuildSceneFilter();
    lastResults = [];
    $("#recResults").innerHTML = "";
    $("#recCnt").textContent = "";
    $("#sceneHint").textContent = sceneHintText();
    setQuality(sel && sel.w > 4 ? assessQuality(sel) : null);
  };

  $("#modelFile").onchange = ev => {
    const f = ev.target.files[0]; if (!f) return;
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const data = JSON.parse(fr.result);
        const list = Array.isArray(data) ? data : (data.recog || data.icons || []);
        const m = decodeModel(list);
        if (!m.length) throw new Error("没有可用条目（需要 v / m 字段）");
        MODEL = m; modelName = f.name; activeEngine = "custom";
        $("#backendHint").textContent = `当前：${f.name}，共 ${m.length} 条。`;
        $("#recCnt").textContent = `已加载模型：${m.length} 条`;
      } catch (err) {
        $("#recCnt").textContent = "模型加载失败：" + err.message;
        $("#backend").value = "template";
        activeEngine = "template";
        MODEL = decodeModel(R);
      }
    };
    fr.readAsText(f);
  };
  $("#reset").onclick = () => { if (img) draw(img); lastResults = []; $("#recResults").innerHTML = ""; $("#recCnt").textContent = ""; };

  /* ---------- 评测钩子（仅 ?bench=1 时暴露，正常用户不可见） ---------- */
  if (new URLSearchParams(location.search).has("bench")) {
    window.__RECOG_TEST = {
      draw: (im) => draw(im),
      size: () => ({
        w: recCanvas.width, h: recCanvas.height,
        iw: img ? (img.naturalWidth || img.width) : 0,
        ih: img ? (img.naturalHeight || img.height) : 0
      }),
      sel: (s) => { sel = s; redraw(); },
      getSel: () => sel ? { ...sel } : null,
      rank: (region, limit = 8) => templateResults(region, limit),
      phone: async (region, n = 64) => { await ensurePhone(); return recognizePhone(region, n); },
      quality: (region) => assessQuality(region),
      scene: (v) => { activeScene = v; rebuildSceneFilter(); return activeSceneIds ? activeSceneIds.size : null; },
      sceneIds: () => activeSceneIds ? [...activeSceneIds] : null
    };
  }

  /* ---------- PWA：Service Worker + 一键离线缓存 ---------- */
  const httpMode = location.protocol.startsWith("http");
  if ("serviceWorker" in navigator && httpMode) {
    navigator.serviceWorker.register("../../sw.js", { scope: "../../" }).catch(() => {});
  }
  const cacheBtn = $("#cacheBtn");
  if (cacheBtn) {
    if (!httpMode) {
      cacheBtn.disabled = true;
      $("#cacheInfo").textContent = "本地文件模式不支持离线缓存；部署到网页后即可一键缓存。";
    } else cacheBtn.onclick = async () => {
      const el = $("#cacheInfo");
      let done = 0, total = 0;
      try {
        /* 等 Service Worker 就绪并接管本页，确保图标写进 Cache Storage */
        if ("serviceWorker" in navigator) {
          await navigator.serviceWorker.ready;
          if (!navigator.serviceWorker.controller) {
            await new Promise(r => {
              const t = setTimeout(r, 3000);
              navigator.serviceWorker.addEventListener("controllerchange", () => { clearTimeout(t); r(); }, { once: true });
            });
          }
        }
        const list = await (await fetch("images.json")).json();
        total = list.length;
        el.textContent = `缓存中… 0 / ${total}`;
        for (let i = 0; i < list.length; i += 8) {
          await Promise.all(list.slice(i, i + 8).map(p => fetch("../../" + p).catch(() => {})));
          done = Math.min(i + 8, total);
          el.textContent = `缓存中… ${done} / ${total}`;
        }
        el.textContent = `✅ 已缓存 ${done} 张图标，断网也能用。`;
      } catch (e) {
        el.textContent = "缓存失败：" + e.message;
      }
    };
  }
})();
