(function () {
  "use strict";

  const DATA_URL = "data/recommendations.json";
  const GITHUB_DATA_URL =
    "https://437142188.github.io/weekend-kids-sz/data/recommendations.json";
  const PLACES_URL = "data/places.json";
  const GUIDE_URL = "data/guide.json";
  const KEY_HIDDEN = "kidguide_hidden_v1";
  const KEY_VISITED = "kidguide_visited_v1";
  const KEY_MIGRATED = "kidguide_cloud_migrated_v1";

  let rawData = null;
  let hidden = loadSet(KEY_HIDDEN);
  let visited = loadVisited();
  let requests = [];
  let cloud = null;
  let cloudReady = false;
  let placesById = new Map();
  let dataSource = "本地数据";

  const PREFERENCE_DATA = {
    summary: "自然亲水 + 草坪奔跑 + 20–35 分钟车程 + 好停车 + 半日低强度",
    groups: [
      {
        title: "偏好画像",
        rows: [
          { lead: "20–35 分钟", text: "车程甜区" },
          { lead: "草坪 / 亲水", text: "五星高频" },
          { lead: "半日低强度", text: "最舒服" },
          { lead: "免费 / 低费", text: "更愿意复刷" },
        ],
      },
      {
        title: "主要关注点",
        rows: [
          { text: "停车：少预约、费用清楚、有备用点" },
          { text: "孩子：推车友好、能跑能玩水、有洗手间" },
          { text: "节奏：9 点出发，午饭后或 14 点前到家" },
          { text: "天气：晴户外，雨 / 高温转室内" },
        ],
      },
      {
        title: "体验提升建议",
        rows: [
          { text: "雨天 / 高温自动优先室内场景", status: "已应用" },
          { text: "推荐卡附停车导航与备用停车场", status: "已应用" },
          { text: "给推荐卡加偏好标签，一眼看懂适不适合", status: "已应用" },
          { text: "车程筛选 + 半日 / 强度标识，减少翻卡片", status: "已应用" },
          { text: "停车分「易停 / 需预约 / 紧张」三级", status: "已应用" },
          { text: "攻略页按评分 / 类型 / 车程筛选", status: "已应用" },
          { text: "出发前提醒：防虫、防晒、玩水服、预约", status: "已应用" },
        ],
      },
    ],
  };

  /* ---------------- 本地缓存（仅作离线兜底） ---------------- */

  function loadSet(key) {
    try {
      return new Set(JSON.parse(localStorage.getItem(key) || "[]"));
    } catch (e) {
      return new Set();
    }
  }

  function loadVisited() {
    try {
      const value = JSON.parse(localStorage.getItem(KEY_VISITED) || "[]");
      return Array.isArray(value) ? value : [];
    } catch (e) {
      return [];
    }
  }

  function saveLocalCache() {
    localStorage.setItem(KEY_HIDDEN, JSON.stringify(Array.from(hidden)));
    localStorage.setItem(
      KEY_VISITED,
      JSON.stringify(
        visited.map((v) => ({
          name: v.name,
          date: v.date,
          note: v.note,
        }))
      )
    );
  }

  /* ---------------- 云端同步 ---------------- */

  function setStatus(text, isError) {
    const el = document.getElementById("sync-status");
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("error", Boolean(isError));
  }

  function initCloud() {
    const cfg = window.WORKBUDDY_CLOUD_CONFIG;
    if (!cfg || !window.WorkBuddyCloud) {
      throw new Error("云端组件未加载");
    }
    cloud = window.WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: cfg.endpoint,
      oauthRelayBaseUrl: cfg.oauthRelayBaseUrl,
      publishableKey: cfg.publishableKey,
    });
    cloudReady = true;
  }

  async function fetchCloudRows() {
    const [hiddenRes, visitsRes, requestsRes] = await Promise.all([
      cloud.database
        .from("kidguide_hidden")
        .select("place_id, place_name, created_at")
        .order("created_at", { ascending: false }),
      cloud.database
        .from("kidguide_visits")
        .select("id, place_id, place_name, visit_date, note, created_by, created_at")
        .order("created_at", { ascending: false }),
      cloud.database
        .from("kidguide_requests")
        .select("id, content, author, status, created_at")
        .order("created_at", { ascending: false }),
    ]);
    if (hiddenRes.error) throw hiddenRes.error;
    if (visitsRes.error) throw visitsRes.error;
    if (requestsRes.error) throw requestsRes.error;
    return {
      hiddenRows: hiddenRes.data || [],
      visitRows: visitsRes.data || [],
      requestRows: requestsRes.data || [],
    };
  }

  async function migrateLocal(rows) {
    const localHidden = loadSet(KEY_HIDDEN);
    const localVisited = loadVisited();
    const cloudHidden = new Set(rows.hiddenRows.map((r) => r.place_id));
    const cloudVisitKeys = new Set(
      rows.visitRows.map(
        (r) => `${r.place_name}|${r.visit_date || ""}|${r.note || ""}`
      )
    );

    for (const id of localHidden) {
      if (cloudHidden.has(id)) continue;
      const { error } = await cloud.database
        .from("kidguide_hidden")
        .upsert({ place_id: id, place_name: placeName(id) }, { ignoreDuplicates: true });
      if (error) throw error;
    }

    for (const item of localVisited) {
      const key = `${item.name}|${item.date || ""}|${item.note || ""}`;
      if (cloudVisitKeys.has(key)) continue;
      const payload = {
        place_name: item.name,
        note: item.note || "",
        created_by: "本机迁移",
      };
      if (item.date) payload.visit_date = item.date;
      const { error } = await cloud.database.from("kidguide_visits").insert(payload);
      if (error) throw error;
    }
  }

  async function refreshCloud() {
    if (!cloudReady) return;
    try {
      let rows = await fetchCloudRows();
      if (!localStorage.getItem(KEY_MIGRATED)) {
        await migrateLocal(rows);
        localStorage.setItem(KEY_MIGRATED, "1");
        rows = await fetchCloudRows();
      }
      hidden = new Set(rows.hiddenRows.map((r) => r.place_id));
      visited = rows.visitRows.map((r) => ({
        id: r.id,
        name: r.place_name,
        date: r.visit_date,
        note: r.note,
        created_by: r.created_by,
      }));
      requests = rows.requestRows;
      saveLocalCache();
      setStatus("云端已连接 · 实时共享", false);
      updateAll();
    } catch (e) {
      setStatus("云端同步失败，稍后刷新重试", true);
    }
  }

  async function setHidden(id, checked) {
    if (checked) hidden.add(id);
    else hidden.delete(id);
    saveLocalCache();
    renderHiddenList();
    if (!cloudReady) return;
    try {
      if (checked) {
        const { error } = await cloud.database
          .from("kidguide_hidden")
          .upsert({ place_id: id, place_name: placeName(id) }, { ignoreDuplicates: true });
        if (error) throw error;
      } else {
        const { error } = await cloud.database
          .from("kidguide_hidden")
          .delete()
          .eq("place_id", id);
        if (error) throw error;
      }
      setStatus("已同步到云端", false);
    } catch (e) {
      setStatus("同步失败，稍后刷新重试", true);
    }
  }

  async function addVisited(name, date, note, placeId) {
    const clean = String(name || "").trim();
    if (!clean) return;
    visited.unshift({ name: clean, date: date || "", note: note || "", pending: true });
    saveLocalCache();
    renderVisitedList();
    if (!cloudReady) return;

    const payload = {
      place_name: clean,
      note: note || "",
      created_by: "家人",
    };
    if (date) payload.visit_date = date;
    if (placeId) payload.place_id = placeId;

    try {
      const { error } = await cloud.database.from("kidguide_visits").insert(payload);
      if (error) throw error;
      setStatus("去过记录已存盘", false);
      await refreshCloud();
    } catch (e) {
      setStatus("记录同步失败，稍后刷新重试", true);
    }
  }

  async function deleteVisited(key) {
    if (String(key).startsWith("local-")) {
      visited.splice(Number(String(key).slice(6)), 1);
      saveLocalCache();
      renderVisitedList();
      return;
    }
    if (!cloudReady) return;
    try {
      const { error } = await cloud.database
        .from("kidguide_visits")
        .delete()
        .eq("id", Number(key));
      if (error) throw error;
      await refreshCloud();
    } catch (e) {
      setStatus("删除失败，稍后刷新重试", true);
    }
  }

  async function clearHiddenCloud() {
    hidden.clear();
    saveLocalCache();
    renderHiddenList();
    if (!cloudReady) return;
    try {
      const { error } = await cloud.database
        .from("kidguide_hidden")
        .delete()
        .gt("id", 0);
      if (error) throw error;
      setStatus("清单已清空并同步", false);
      await refreshCloud();
    } catch (e) {
      setStatus("清空失败，稍后刷新重试", true);
    }
  }

  /* ---------------- 家人留言 / 新需求 ---------------- */

  async function addRequest(content, author) {
    const clean = String(content || "").trim();
    if (!clean) return;
    const who = String(author || "").trim() || "家人";
    requests.unshift({
      id: null,
      content: clean,
      author: who,
      status: "open",
      created_at: new Date().toISOString(),
      pending: true,
    });
    renderRequestsList();
    if (!cloudReady) {
      setStatus("云端未连接，留言稍后重试", true);
      return;
    }
    try {
      const { error } = await cloud.database
        .from("kidguide_requests")
        .insert({ content: clean, author: who });
      if (error) throw error;
      setStatus("留言已存盘，下周三推荐会参考", false);
      await refreshCloud();
    } catch (e) {
      setStatus("留言同步失败，稍后刷新重试", true);
    }
  }

  async function deleteRequest(id) {
    if (id == null) return;
    if (!cloudReady) return;
    try {
      const { error } = await cloud.database
        .from("kidguide_requests")
        .delete()
        .eq("id", Number(id));
      if (error) throw error;
      await refreshCloud();
    } catch (e) {
      setStatus("删除失败，稍后刷新重试", true);
    }
  }

  async function markRequestConsidered(id) {
    if (id == null || !cloudReady) return;
    try {
      const { error } = await cloud.database
        .from("kidguide_requests")
        .update({ status: "considered" })
        .eq("id", Number(id));
      if (error) throw error;
      await refreshCloud();
    } catch (e) {
      setStatus("标记失败，稍后刷新重试", true);
    }
  }

  function consideredContents() {
    const list = (rawData && rawData.family_requests) || [];
    return new Set(list.map((r) => String(r.content || "").trim()));
  }

  function renderRequestsList() {
    const list = document.getElementById("requests-list");
    const countEl = document.getElementById("requests-count");
    const openCount = requests.filter((r) => r.status === "open").length;
    if (countEl) countEl.textContent = String(openCount);
    if (!list) return;
    if (!requests.length) {
      list.innerHTML =
        '<p class="section-note">还没有留言。想到什么需求就写一条吧。</p>';
      return;
    }
    const considered = consideredContents();
    list.innerHTML = requests
      .map((r, i) => {
        const key = r.id != null ? String(r.id) : `local-${i}`;
        const inWeek = considered.has(String(r.content || "").trim());
        const statusChip = inWeek
          ? '<span class="request-status is-week">本周已参考</span>'
          : r.status === "considered"
            ? '<span class="request-status is-done">已参考</span>'
            : '<span class="request-status is-open">待参考</span>';
        const date = String(r.created_at || "").slice(0, 10);
        const doneBtn =
          r.id != null && r.status === "open" && !inWeek
            ? `<button type="button" class="mini-btn" data-done-req="${escapeHtml(key)}">标记已参考</button>`
            : "";
        return (
          '<div class="record-item request-item">' +
          '<div class="record-main">' +
          `<strong>${escapeHtml(r.content)}</strong>` +
          `<span class="record-meta">${escapeHtml(r.author || "家人")} · ${escapeHtml(date)}${r.pending ? " · 同步中" : ""}</span>` +
          "</div>" +
          '<div class="request-side">' +
          statusChip +
          doneBtn +
          `<button type="button" class="icon-btn" data-del-req="${escapeHtml(key)}" aria-label="删除">×</button>` +
          "</div>" +
          "</div>"
        );
      })
      .join("");
  }

  function renderRequestsNote(data) {
    const el = document.getElementById("requests-note");
    if (!el) return;
    const list = data.family_requests || [];
    if (!list.length) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }
    const rows = list
      .map((r) => {
        let detail;
        if (r.kind === "exclude" || (r.excluded_places && r.excluded_places.length)) {
          const excluded = (r.excluded_places || []).join("、");
          detail = excluded
            ? `<span class="requests-note-match is-exclude">已避开：${escapeHtml(excluded)}</span>`
            : '<span class="requests-note-match">本周推荐里没有这类地点</span>';
        } else {
          const matched = (r.matched_places || []).join("、");
          detail = matched
            ? `<span class="requests-note-match">已安排：${escapeHtml(matched)}</span>`
            : '<span class="requests-note-match">暂未匹配到合适地点，会继续留意</span>';
        }
        return (
          '<div class="requests-note-row">' +
          `<span class="requests-note-content">「${escapeHtml(r.content)}」</span>` +
          detail +
          "</div>"
        );
      })
      .join("");
    el.innerHTML =
      `<strong>本周推荐已参考 ${list.length} 条家人留言</strong>` + rows;
    el.hidden = false;
  }

  /* ---------------- 页面渲染 ---------------- */

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function categoryClass(category) {
    if (category === "室内") return "indoor";
    if (category === "户外") return "outdoor";
    return "mixed";
  }

  /* ---------------- 偏好标签 / 停车分级 / 强度 / 出发提醒 ---------------- */

  const PARKING_LEVELS = {
    easy: { label: "易停", cls: "park-easy" },
    reserve: { label: "需预约", cls: "park-reserve" },
    tight: { label: "紧张", cls: "park-tight" },
  };

  function parkingLevel(item) {
    if (item.parking_level && PARKING_LEVELS[item.parking_level]) {
      return item.parking_level;
    }
    const text = String(item.parking || "");
    if (/预约/.test(text)) return "reserve";
    if (/较难|紧张|早到/.test(text)) return "tight";
    return "easy";
  }

  function preferenceTags(item) {
    const text = `${(item.tags || []).join(" ")} ${item.why || ""}`;
    const tags = [];
    if (/戏水|玩水|浅水|湖|水库/.test(text)) tags.push("亲水");
    if (/草坪|草地/.test(text)) tags.push("草坪奔跑");
    if ((item.tags || []).includes("推车友好")) tags.push("推车友好");
    if (/^免费/.test(String(item.cost || ""))) tags.push("免费低费");
    if (item.category !== "户外" || /雨天/.test(text)) tags.push("室内兜底");
    const min = Number(item.drive_min);
    if (min >= 20 && min <= 35) tags.push("车程甜区");
    return tags;
  }

  function departureReminders(item, day) {
    const text = `${(item.tags || []).join(" ")} ${item.why || ""}`;
    const outdoor = item.category !== "室内";
    const rainy = isRainyWeather(day && day.weather);
    const level = parkingLevel(item);
    const list = [];
    if (outdoor && /草坪|草地|沙|农场|郊野|树荫/.test(text)) list.push("防虫喷雾");
    if (outdoor && !rainy) list.push("防晒帽+防晒");
    if (/戏水|玩水|浅水/.test(text)) list.push("玩水服+换洗衣物");
    if (level === "reserve") list.push("提前预约停车");
    if (level === "tight") list.push("早到占车位");
    return list;
  }

  const DRIVE_FILTERS = {
    all: () => true,
    short: (m) => m <= 15,
    mid: (m) => m > 15 && m <= 25,
    long: (m) => m > 25,
  };
  const KEY_DRIVE_FILTER = "kidguide_drive_filter_v1";
  let driveFilter = "all";

  function driveMinutesOf(item) {
    const n = Number(item.drive_min);
    if (Number.isFinite(n) && n > 0) return n;
    const match = String(item.drive_range || "").match(/(\d+)/);
    return match ? Number(match[1]) : null;
  }

  function syncFilterButtons() {
    document.querySelectorAll("#drive-filter .filter-btn").forEach((btn) => {
      btn.classList.toggle(
        "is-active",
        btn.getAttribute("data-drive") === driveFilter
      );
    });
  }

  function weatherPill(day) {
    const w = day.weather;
    const desc = w ? escapeHtml(w.desc) : "天气待定";
    const temp = w && w.temp_max != null
      ? `${Math.round(w.temp_min)}~${Math.round(w.temp_max)}℃`
      : "出发前请查看";
    return (
      '<div class="weather-pill">' +
      `<span class="day">${escapeHtml(day.weekday)} ${escapeHtml(day.label)}</span>` +
      `<span class="desc">${desc}</span>` +
      `<span class="temp">${temp}</span>` +
      "</div>"
    );
  }

  function isCloudVisited(item) {
    return visited.some(
      (v) => v.name === item.name || (item.id && v.place_id === item.id)
    );
  }

  function cardHtml(item, day) {
    const tags = (item.tags || [])
      .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
      .join("");
    const note = item.weather_note
      ? `<p class="weather-note">${escapeHtml(item.weather_note)}</p>`
      : "";
    const parkInfo = PARKING_LEVELS[parkingLevel(item)];
    const prefTags = preferenceTags(item);
    const prefHtml = prefTags.length
      ? '<div class="pref-match"><span class="pref-match-key">偏好匹配</span>' +
        prefTags
          .map((tag) => `<span class="pref-tag">${escapeHtml(tag)}</span>`)
          .join("") +
        "</div>"
      : "";
    const reminders = departureReminders(item, day);
    const remindHtml = reminders.length
      ? '<div class="remind-row"><span class="remind-key">出发提醒</span>' +
        reminders
          .map((tip) => `<span class="remind-chip">${escapeHtml(tip)}</span>`)
          .join("") +
        "</div>"
      : "";
    const navUrl =
      "https://uri.amap.com/search?keyword=" +
      encodeURIComponent(item.nav_query || item.name) +
      "&city=440300";
    const parkUrl =
      "https://uri.amap.com/search?keyword=" +
      encodeURIComponent((item.name || "") + " 停车场") +
      "&city=440300";
    const xhsUrl = item.xhs_link || "#";
    const isHidden = hidden.has(item.id);
    const went = item.visited_before || isCloudVisited(item);

    return (
      `<article class="card${isHidden ? " card-hidden" : ""}" data-id="${escapeHtml(item.id)}">` +
      '<div class="card-head">' +
      `<div class="rank">${escapeHtml(item.rank)}</div>` +
      "<div>" +
      `<h3 class="card-name">${escapeHtml(item.name)}</h3>` +
      `<div class="card-area">${escapeHtml(item.area)}</div>` +
      "</div>" +
      "</div>" +
      '<div class="badges">' +
      `<span class="badge cat-${categoryClass(item.category)}">${escapeHtml(item.category)}</span>` +
      `<span class="badge drive">单程 ${escapeHtml(item.drive_range)}</span>` +
      `<span class="badge half">半日·${escapeHtml(item.intensity || "轻松")}</span>` +
      `<span class="badge ${parkInfo.cls}">停车·${parkInfo.label}</span>` +
      (went ? '<span class="badge visited">去过</span>' : "") +
      "</div>" +
      prefHtml +
      note +
      `<p class="why">${escapeHtml(item.why)}</p>` +
      '<div class="meta">' +
      '<div class="meta-row"><span class="meta-key">停车</span>' +
      `<span class="meta-value">${escapeHtml(item.parking || "周边停车场，周末建议早到")}</span></div>` +
      '<div class="meta-row"><span class="meta-key">花费</span>' +
      `<span class="meta-value">${escapeHtml(item.cost)}</span></div>` +
      "</div>" +
      remindHtml +
      `<div class="tags">${tags}</div>` +
      '<div class="links">' +
      `<a class="link" href="${escapeHtml(xhsUrl)}" target="_blank" rel="noopener noreferrer">小红书看看</a>` +
      `<a class="link secondary" href="${escapeHtml(navUrl)}" target="_blank" rel="noopener noreferrer">导航</a>` +
      `<a class="link secondary" href="${escapeHtml(parkUrl)}" target="_blank" rel="noopener noreferrer">导航停车场</a>` +
      "</div>" +
      '<div class="card-actions">' +
      `<label class="mini-check"><input type="checkbox" class="hide-toggle" data-id="${escapeHtml(item.id)}"${isHidden ? " checked" : ""} /> 不再推荐</label>` +
      `<button type="button" class="mini-btn" data-visited="${escapeHtml(item.id)}">记录去过</button>` +
      "</div>" +
      "</article>"
    );
  }

  function dayHtml(day) {
    const recs = (day.recommendations || []).filter((item) => {
      if (driveFilter === "all") return true;
      const minutes = driveMinutesOf(item);
      return minutes != null && DRIVE_FILTERS[driveFilter](minutes);
    });
    const cards = recs.map((item) => cardHtml(item, day)).join("");
    const empty = recs.length
      ? ""
      : '<p class="section-note filter-empty">当前车程筛选下没有推荐，试试切换筛选。</p>';
    return (
      '<section class="day-block">' +
      '<div class="day-header">' +
      `<span class="day-badge">${escapeHtml(day.weekday)}</span>` +
      `<h2 class="day-title">${escapeHtml(day.label)}</h2>` +
      `<p class="day-summary">${escapeHtml(day.weather_summary)}</p>` +
      "</div>" +
      `<div class="cards">${cards}</div>` +
      empty +
      "</section>"
    );
  }

  function inspirationHtml(data) {
    const posts = data.xhs_posts || [];
    const links = posts.length
      ? posts.map((post) => ({ title: post.title, url: post.url }))
      : (data.days[0].recommendations || [])
          .slice(0, 4)
          .map((item) => ({ title: item.name, url: item.xhs_link }));
    if (!links.length) return;
    document.getElementById("inspiration").hidden = false;
    document.getElementById("inspiration-note").textContent = posts.length
      ? "以下为公开搜索到的近期分享，点击可查看原帖。"
      : "小红书帖子需登录查看，这里提供各地点的最新内容搜索入口。";
    document.getElementById("inspiration-links").innerHTML = links
      .map((link) =>
        `<a class="link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.title)}</a>`
      )
      .join("");
  }

  function placeName(id) {
    if (!rawData) return id;
    for (const day of rawData.days || []) {
      for (const item of day.recommendations || []) {
        if (item.id === id) return item.name;
      }
    }
    return id;
  }

  function renderVisitedList() {
    const list = document.getElementById("visited-list");
    if (!list) return;
    if (!visited.length) {
      list.innerHTML = '<p class="section-note">还没有记录。玩回来后记一笔吧。</p>';
      return;
    }
    list.innerHTML = visited
      .map((v, i) => {
        const key = v.id != null ? String(v.id) : `local-${i}`;
        return (
          '<div class="record-item">' +
          '<div class="record-main">' +
          `<strong>${escapeHtml(v.name)}</strong>` +
          `<span class="record-meta">${escapeHtml(v.date || "")} ${escapeHtml(v.note || "")}${v.pending ? " · 同步中" : ""}</span>` +
          "</div>" +
          `<button type="button" class="icon-btn" data-del-visited="${escapeHtml(key)}" aria-label="删除">×</button>` +
          "</div>"
        );
      })
      .join("");
  }

  function renderHiddenList() {
    const list = document.getElementById("hidden-list");
    if (!list) return;
    document.getElementById("hidden-count").textContent = String(hidden.size);
    if (!hidden.size) {
      list.innerHTML = '<p class="section-note">清单是空的。</p>';
      return;
    }
    list.innerHTML = Array.from(hidden)
      .map((id) =>
        '<div class="record-item">' +
        `<div class="record-main"><strong>${escapeHtml(placeName(id))}</strong></div>` +
        `<button type="button" class="icon-btn" data-del-hidden="${escapeHtml(id)}" aria-label="恢复">×</button>` +
        "</div>"
      )
      .join("");
  }

  function updateAll() {
    if (rawData) render(rawData);
    renderVisitedList();
    renderHiddenList();
    renderRequestsList();
  }

  function openModal(id) {
    const modal = document.getElementById(id);
    modal.hidden = false;
    if (id === "visited-modal") renderVisitedList();
    if (id === "hidden-modal") renderHiddenList();
    if (id === "requests-modal") renderRequestsList();
  }

  function closeModal(id) {
    document.getElementById(id).hidden = true;
  }

  function bindEvents() {
    document.getElementById("drive-filter").addEventListener("click", (e) => {
      const btn = e.target.closest(".filter-btn");
      if (!btn) return;
      driveFilter = btn.getAttribute("data-drive") || "all";
      try {
        localStorage.setItem(KEY_DRIVE_FILTER, driveFilter);
      } catch (err) {
        // 隐私模式下忽略持久化失败。
      }
      syncFilterButtons();
      if (rawData) render(rawData);
    });

    document.getElementById("days").addEventListener("change", (e) => {
      if (!e.target.classList.contains("hide-toggle")) return;
      const id = e.target.getAttribute("data-id");
      const card = e.target.closest(".card");
      if (card) card.classList.toggle("card-hidden", e.target.checked);
      setHidden(id, e.target.checked);
    });

    document.getElementById("days").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-visited]");
      if (!btn) return;
      const id = btn.getAttribute("data-visited");
      const name = placeName(id);
      addVisited(name, "", "从推荐卡片标记", id);
      btn.textContent = "已记录";
      btn.disabled = true;
    });

    document.getElementById("open-visited").addEventListener("click", () => openModal("visited-modal"));
    document.getElementById("manage-hidden").addEventListener("click", () => openModal("hidden-modal"));
    document.getElementById("open-requests").addEventListener("click", () => openModal("requests-modal"));

    document.querySelectorAll("[data-close]").forEach((el) => {
      el.addEventListener("click", () =>
        closeModal(el.getAttribute("data-close") + "-modal")
      );
    });

    document.getElementById("requests-form").addEventListener("submit", (e) => {
      e.preventDefault();
      addRequest(
        document.getElementById("request-content").value,
        document.getElementById("request-author").value
      );
      e.target.reset();
    });

    document.getElementById("requests-list").addEventListener("click", (e) => {
      const del = e.target.closest("[data-del-req]");
      if (del) {
        const key = del.getAttribute("data-del-req");
        if (key.startsWith("local-")) {
          requests.splice(Number(key.slice(6)), 1);
          renderRequestsList();
        } else {
          deleteRequest(key);
        }
        return;
      }
      const done = e.target.closest("[data-done-req]");
      if (done) markRequestConsidered(done.getAttribute("data-done-req"));
    });

    document.getElementById("visited-form").addEventListener("submit", (e) => {
      e.preventDefault();
      addVisited(
        document.getElementById("visited-name").value,
        document.getElementById("visited-date").value,
        document.getElementById("visited-note").value
      );
      e.target.reset();
    });

    document.getElementById("visited-list").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-del-visited]");
      if (btn) deleteVisited(btn.getAttribute("data-del-visited"));
    });

    document.getElementById("hidden-list").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-del-hidden]");
      if (!btn) return;
      setHidden(btn.getAttribute("data-del-hidden"), false);
      if (rawData) render(rawData);
    });

    document.getElementById("clear-hidden").addEventListener("click", clearHiddenCloud);

    document.getElementById("export-records").addEventListener("click", () => {
      const payload = {
        exported_at: new Date().toISOString(),
        visited: visited.map((v) => ({ name: v.name, date: v.date, note: v.note })),
        hidden: Array.from(hidden),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "遛娃记录.json";
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById("import-records").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const data = JSON.parse(reader.result);
          if (Array.isArray(data.hidden)) {
            for (const id of data.hidden) await setHidden(id, true);
          }
          if (Array.isArray(data.visited)) {
            for (const v of data.visited) {
              await addVisited(v.name, v.date, v.note);
            }
          }
          alert("导入完成，已同步到云端。");
          await refreshCloud();
        } catch (err) {
          alert("导入失败：文件格式不正确");
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshCloud();
    });
  }

  function preferenceRowHtml(row) {
    const lead = row.lead ? `<strong>${escapeHtml(row.lead)}</strong> · ` : "";
    const chip = row.status
      ? `<span class="preference-status ${
          row.status === "已应用" ? "is-done" : "is-todo"
        }">${escapeHtml(row.status)}</span>`
      : "";
    return (
      '<div class="preference-row">' +
      '<span class="preference-dot"></span>' +
      `<span>${lead}${escapeHtml(row.text)}${chip}</span>` +
      "</div>"
    );
  }

  function renderPreferences() {
    const wrap = document.getElementById("preference-content");
    if (!wrap) return;
    const statusRows = PREFERENCE_DATA.groups
      .reduce((all, group) => all.concat(group.rows), [])
      .filter((row) => row.status);
    const doneCount = statusRows.filter((r) => r.status === "已应用").length;
    const todoCount = statusRows.filter((r) => r.status === "待确认").length;
    wrap.innerHTML =
      '<div class="preference-head">' +
      "<h2>我们的遛娃偏好</h2>" +
      '<span class="preference-meta">基于 <span id="preference-count">103</span> 条历史攻略 · 云端记录</span>' +
      "</div>" +
      `<p class="preference-summary">${escapeHtml(PREFERENCE_DATA.summary)}</p>` +
      '<div class="preference-grid">' +
      PREFERENCE_DATA.groups
        .map(
          (group) =>
            '<div class="preference-card">' +
            `<h3>${escapeHtml(group.title)}</h3>` +
            group.rows.map(preferenceRowHtml).join("") +
            "</div>"
        )
        .join("") +
      "</div>" +
      '<div class="preference-foot">' +
      `<span class="preference-pill">${
        todoCount
          ? `已应用 ${doneCount} 项 · 待确认 ${todoCount} 项`
          : `已应用 ${doneCount} 项 · 建议全部落地`
      }</span>` +
      '<button type="button" class="preference-toggle" id="preference-toggle">收起</button>' +
      "</div>";

    document.getElementById("preference-toggle").addEventListener("click", () => {
      const section = document.getElementById("preference-section");
      const collapsed = section.classList.toggle("is-collapsed");
      document.getElementById("preference-toggle").textContent = collapsed
        ? "展开"
        : "收起";
    });
  }

  async function updatePreferenceCount() {
    const el = document.getElementById("preference-count");
    if (!el) return;
    try {
      const data = await fetchJson(GUIDE_URL);
      const count = (data.sections || []).reduce(
        (sum, section) => sum + (section.entries || []).length,
        0
      );
      if (count) el.textContent = String(count);
    } catch (e) {
      // 保留默认数量，不影响主页使用。
    }
  }

  function render(data) {
    rawData = data;
    document.getElementById("week-label").textContent =
      `${data.week_label} · ${data.home}出发 · 每周三更新`;
    document.getElementById("trip-note").textContent = data.trip_note || "";
    document.getElementById("weather-row").innerHTML = (data.days || [])
      .map(weatherPill)
      .join("");
    document.getElementById("days").innerHTML = (data.days || [])
      .map(dayHtml)
      .join("");
    const generated = (data.generated_at || "").replace("T", " ").slice(0, 16);
    document.getElementById("footer-meta").textContent =
      `本周推荐生成于 ${generated}，数据来源：${dataSource}。地点库覆盖上水径 60 分钟车程内。`;
    document.getElementById("hidden-count").textContent = String(hidden.size);
    inspirationHtml(data);
    renderRequestsNote(data);
    renderVisitedList();
    renderHiddenList();
    renderRequestsList();
  }

  async function fetchJson(url) {
    const sep = url.includes("?") ? "&" : "?";
    const response = await fetch(url + sep + "t=" + Date.now(), {
      cache: "no-store",
    });
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
  }

  async function loadPlaces() {
    try {
      const data = await fetchJson(PLACES_URL);
      const map = new Map();
      for (const place of data.places || []) {
        map.set(place.id, place);
        map.set(place.name, place);
      }
      placesById = map;
    } catch (e) {
      placesById = new Map();
    }
  }

  function isRainyWeather(weather) {
    if (!weather) return false;
    const desc = String(weather.desc || "");
    return (
      Number(weather.rain_prob || 0) >= 60 ||
      (/雨/.test(desc) && Number(weather.rain_prob || 0) >= 40) ||
      [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(
        Number(weather.code)
      )
    );
  }

  function categoryWeight(item) {
    return item.category === "室内" ? 0 : 1;
  }

  function enrichData(data) {
    const rainyDays = new Set(
      (data.days || [])
        .filter((day) => isRainyWeather(day.weather))
        .map((day) => day.weekday)
    );

    for (const day of data.days || []) {
      let recs = (day.recommendations || []).map((item) => {
        const out = Object.assign({}, item);
        const place = placesById.get(out.id) || placesById.get(out.name);
        if (place) {
          if (!out.parking && place.parking) out.parking = place.parking;
          if (out.visited_before == null && place.visited != null) {
            out.visited_before = place.visited;
          }
          for (const key of [
            "area",
            "category",
            "drive_range",
            "drive_min",
            "parking_level",
            "intensity",
            "tags",
            "why",
            "cost",
            "nav_query",
            "xhs_link",
          ]) {
            if (out[key] == null && place[key] != null) out[key] = place[key];
          }
        }
        if (out.drive_range == null && out.drive_min != null) {
          out.drive_range = `${out.drive_min}分钟`;
        }
        return out;
      });

      const rainy = rainyDays.has(day.weekday) || isRainyWeather(day.weather);
      recs.sort((a, b) => {
        if (rainy) {
          const byCategory = categoryWeight(a) - categoryWeight(b);
          if (byCategory) return byCategory;
        }
        return Number(Boolean(a.visited_before)) - Number(Boolean(b.visited_before));
      });
      recs.forEach((item, index) => {
        item.rank = index + 1;
      });
      day.recommendations = recs;
    }
    return data;
  }

  async function fetchData() {
    await loadPlaces();
    try {
      const data = await fetchJson(GITHUB_DATA_URL);
      if (!data.days || !data.days.length) throw new Error("数据格式不正确");
      dataSource = "GitHub 公开数据";
      return enrichData(data);
    } catch (error) {
      const data = await fetchJson(DATA_URL);
      dataSource = "本地兜底数据";
      return enrichData(data);
    }
  }

  async function init() {
    try {
      const saved = localStorage.getItem(KEY_DRIVE_FILTER);
      if (saved && DRIVE_FILTERS[saved]) driveFilter = saved;
    } catch (e) {
      // 忽略读取失败，使用默认筛选。
    }
    syncFilterButtons();
    bindEvents();
    renderPreferences();
    updatePreferenceCount();
    try {
      initCloud();
      setStatus("云端连接中…", false);
      await refreshCloud();
    } catch (e) {
      setStatus("云端组件未加载，暂用本机记录", true);
    }
    try {
      const data = await fetchData();
      render(data);
    } catch (error) {
      document.getElementById("days").innerHTML =
        '<div class="error">推荐数据暂时加载失败，请稍后刷新页面重试。</div>';
    }
    setInterval(refreshCloud, 15000);
    setInterval(async () => {
      try {
        const data = await fetchData();
        if (!rawData || data.generated_at !== rawData.generated_at) render(data);
      } catch (error) {
        // 保留当前页面数据，等下次刷新再试。
      }
    }, 10 * 60 * 1000);
  }

  init();
})();
