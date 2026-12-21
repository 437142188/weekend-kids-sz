(function () {
  "use strict";

  const GUIDE_URL = "data/guide.json";
  const HISTORY_EDITS_TABLE = "kidguide_history_edits";
  const STAR_PATH =
    "M12 2.3l2.95 5.98 6.6.96-4.78 4.66 1.13 6.57L12 17.42l-5.9 3.05 1.13-6.57-4.78-4.66 6.6-.96z";

  let guideData = null;
  let cloud = null;
  let cloudReady = false;
  let historyEdits = new Map();
  let historyEntryMap = new Map();
  let activeEditKey = null;
  let activeEditRating = 0;

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const RATING_MAP = {
    "五星": 5,
    "四星": 4,
    "三星": 3,
    "两星": 2,
    "二星": 2,
    "一星": 1,
  };

  function ratingScore(value) {
    const text = String(value || "").replace(/^[，,、:：\s]+/, "");
    for (const [label, score] of Object.entries(RATING_MAP)) {
      if (text.includes(label)) return score;
    }
    const match = text.match(/([1-5])\s*星/);
    return match ? Number(match[1]) : 0;
  }

  function makeGuideKey(sectionTitle, entryName) {
    const text = `${sectionTitle}||${entryName}`;
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return "h" + (hash >>> 0).toString(36);
  }

  /* ---------------- 历史攻略筛选：评分 / 类型 / 车程 ---------------- */

  const historyFilters = { rating: "all", type: "all", drive: "all" };

  function sectionType(title) {
    if (/商场/.test(title)) return "mall";
    if (/周边/.test(title)) return "trip";
    return "park";
  }

  function entryDriveMinutes(entry) {
    const text = String(entry.content || "");
    const patterns = [
      /(?:不堵车|车程|开车|自驾|导航|路上)[：:，,\s]*约?\s*(\d+(?:\.\d+)?)\s*(分钟|小时)/,
      /(\d+(?:\.\d+)?)\s*(分钟|小时)\s*(?:车程|开车|自驾)/,
    ];
    for (const re of patterns) {
      const match = text.match(re);
      if (match) {
        const n = Number(match[1]);
        return match[2] === "小时" ? Math.round(n * 60) : Math.round(n);
      }
    }
    return null;
  }

  function matchFilters(section, entry) {
    const rating = effectiveRating(section, entry);
    const rf = historyFilters.rating;
    if (rf === "0" && rating !== 0) return false;
    if (rf === "low" && !(rating >= 1 && rating <= 2)) return false;
    if ((rf === "5" || rf === "4" || rf === "3") && rating !== Number(rf)) {
      return false;
    }
    if (historyFilters.type !== "all" && sectionType(section.title) !== historyFilters.type) {
      return false;
    }
    if (historyFilters.drive !== "all") {
      const minutes = entryDriveMinutes(entry);
      if (historyFilters.drive === "unknown") return minutes == null;
      if (minutes == null) return false;
      if (historyFilters.drive === "short" && minutes > 30) return false;
      if (historyFilters.drive === "mid" && (minutes <= 30 || minutes > 60)) return false;
      if (historyFilters.drive === "long" && minutes <= 60) return false;
    }
    return true;
  }

  function starIcon(filled) {
    const cls = filled ? "star-icon is-filled" : "star-icon is-empty";
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR_PATH}"></path></svg>`;
  }

  function starsHtml(rating) {
    const value = Math.max(0, Math.min(5, Number(rating) || 0));
    const icons = Array.from({ length: 5 }, (_, i) => starIcon(i < value)).join("");
    return `<span class="star-icons" aria-label="${value ? value + "星" : "暂未评分"}">${icons}</span>`;
  }

  function effectiveRating(section, entry) {
    const key = makeGuideKey(section.title, entry.name);
    const override = historyEdits.get(key);
    if (override && Object.prototype.hasOwnProperty.call(override, "rating")) {
      return Math.max(0, Math.min(5, Number(override.rating) || 0));
    }
    return ratingScore(entry.rating_text);
  }

  function effectiveContent(section, entry) {
    const key = makeGuideKey(section.title, entry.name);
    const override = historyEdits.get(key);
    if (override && Object.prototype.hasOwnProperty.call(override, "content")) {
      return override.content || "（原文暂无详细记录）";
    }
    return entry.content || "（原文暂无详细记录）";
  }

  function setStatus(text, isError) {
    const el = document.getElementById("sync-status");
    if (!el) return;
    el.textContent = text;
    el.classList.toggle("error", Boolean(isError));
  }

  function initCloud() {
    const cfg = window.WORKBUDDY_CLOUD_CONFIG;
    if (!cfg || !window.WorkBuddyCloud) throw new Error("云端组件未加载");
    cloud = window.WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: cfg.endpoint,
      oauthRelayBaseUrl: cfg.oauthRelayBaseUrl,
      publishableKey: cfg.publishableKey,
    });
    cloudReady = true;
  }

  function renderHistory(keyword) {
    if (!guideData) return;
    const q = String(keyword || "").trim().toLowerCase();

    historyEntryMap = new Map();
    (guideData.sections || []).forEach((section) => {
      (section.entries || []).forEach((entry) => {
        const key = makeGuideKey(section.title, entry.name);
        historyEntryMap.set(key, { section: section, entry: entry });
      });
    });

    let total = 0;
    const html = (guideData.sections || [])
      .map((section) => {
        const entries = (section.entries || [])
          .filter((entry) => {
            if (!matchFilters(section, entry)) return false;
            if (!q) return true;
            return (
              entry.name.toLowerCase().includes(q) ||
              effectiveContent(section, entry).toLowerCase().includes(q)
            );
          })
          .slice()
          .sort((a, b) => effectiveRating(section, b) - effectiveRating(section, a));
        if (!entries.length) return "";
        total += entries.length;

        const items = entries
          .map((entry) => {
            const key = makeGuideKey(section.title, entry.name);
            const rating = effectiveRating(section, entry);
            const content = effectiveContent(section, entry);
            const edited = historyEdits.has(key)
              ? '<span class="entry-cat">已编辑</span>'
              : "";
            const drive = entryDriveMinutes(entry);
            const driveChip =
              drive != null
                ? `<span class="entry-cat">车程约${drive}分钟</span>`
                : "";
            return (
              '<details class="guide-entry">' +
              "<summary>" +
              `<strong>${escapeHtml(entry.name)}</strong>` +
              starsHtml(rating) +
              `<span class="entry-cat">${escapeHtml(entry.category || "")}</span>` +
              driveChip +
              edited +
              `<button type="button" class="mini-btn edit-guide-btn" data-edit-guide="${key}">编辑</button>` +
              "</summary>" +
              `<div class="guide-content">${escapeHtml(content)}</div>` +
              "</details>"
            );
          })
          .join("");

        return (
          '<div class="guide-block">' +
          `<h3>${escapeHtml(section.title)} <span class="count-pill">${entries.length}</span></h3>` +
          `<div class="guide-entries">${items}</div>` +
          "</div>"
        );
      })
      .join("");

    document.getElementById("history-sections").innerHTML =
      html || '<p class="section-note">没有找到匹配的攻略。</p>';
    document.getElementById("history-count").textContent = String(total);
  }

  function renderNewGuides(rows) {
    const list = document.getElementById("new-guides");
    document.getElementById("new-count").textContent = String(rows.length);
    if (!rows.length) {
      list.innerHTML = '<p class="section-note">还没有新增攻略。玩回来后点「写一篇新攻略」记一笔吧。</p>';
      return;
    }
    list.innerHTML = rows
      .map((row) =>
        '<article class="new-guide-card">' +
        '<div class="new-guide-head">' +
        `<h3>${escapeHtml(row.title)}</h3>` +
        `<span class="new-guide-date">${escapeHtml(row.visit_date || "")}</span>` +
        "</div>" +
        (row.place_name
          ? `<p class="new-guide-place">地点：${escapeHtml(row.place_name)}</p>`
          : "") +
        `<div class="new-guide-content">${escapeHtml(row.content || "")}</div>` +
        '<div class="new-guide-foot">' +
        `<span class="new-guide-by">${escapeHtml(row.created_by || "家人")}</span>` +
        `<button type="button" class="mini-btn" data-del-guide="${row.id}">删除</button>` +
        "</div>" +
        "</article>"
      )
      .join("");
  }

  function renderStarPicker(rating) {
    const picker = document.getElementById("edit-star-picker");
    if (!picker) return;
    const value = Math.max(0, Math.min(5, Number(rating) || 0));
    picker.innerHTML = Array.from({ length: 5 }, (_, i) => {
      const star = i + 1;
      const active = i < value;
      return (
        `<button type="button" class="star-choice" data-star="${star}" aria-label="${star}星" aria-pressed="${active}">` +
        starIcon(active) +
        "</button>"
      );
    }).join("");
  }

  function openEditModal(key) {
    if (!cloudReady) {
      alert("云端还没连接好，暂时不能保存修改。请稍后刷新页面重试。");
      return;
    }
    const item = historyEntryMap.get(key);
    if (!item) return;

    activeEditKey = key;
    const override = historyEdits.get(key);
    const content = override && Object.prototype.hasOwnProperty.call(override, "content")
      ? override.content
      : item.entry.content || "";
    activeEditRating = override && Object.prototype.hasOwnProperty.call(override, "rating")
      ? Math.max(0, Math.min(5, Number(override.rating) || 0))
      : ratingScore(item.entry.rating_text);

    document.getElementById("edit-guide-name").textContent =
      `${item.section.title} · ${item.entry.name}`;
    document.getElementById("edit-guide-content").value = content;
    renderStarPicker(activeEditRating);
    document.getElementById("edit-guide-modal").hidden = false;
  }

  async function refreshCloud() {
    if (!cloudReady) return;
    try {
      const { data, error } = await cloud.database
        .from("kidguide_guides")
        .select("id, title, place_id, place_name, visit_date, content, created_by, created_at")
        .order("visit_date", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      renderNewGuides(data || []);
      setStatus("云端已连接 · 实时共享", false);
    } catch (e) {
      setStatus("云端同步失败，稍后刷新重试", true);
    }
  }

  async function refreshHistoryEdits() {
    if (!cloudReady) return;
    try {
      const { data, error } = await cloud.database
        .from(HISTORY_EDITS_TABLE)
        .select("guide_key, section_title, entry_name, content, rating, updated_by, updated_at");
      if (error) throw error;
      historyEdits = new Map((data || []).map((row) => [row.guide_key, row]));
      renderHistory(document.getElementById("guide-search").value);
    } catch (e) {
      setStatus("历史攻略修改同步失败，稍后刷新重试", true);
    }
  }

  async function refreshCloudData() {
    await Promise.allSettled([refreshCloud(), refreshHistoryEdits()]);
  }

  function bindEvents() {
    document.getElementById("guide-search").addEventListener("input", (e) => {
      renderHistory(e.target.value);
    });

    [
      ["filter-rating", "rating"],
      ["filter-type", "type"],
      ["filter-drive", "drive"],
    ].forEach(([id, key]) => {
      document.getElementById(id).addEventListener("change", (e) => {
        historyFilters[key] = e.target.value;
        renderHistory(document.getElementById("guide-search").value);
      });
    });

    document.getElementById("open-guide-form").addEventListener("click", () => {
      document.getElementById("guide-modal").hidden = false;
    });

    document.querySelectorAll("[data-close]").forEach((el) => {
      el.addEventListener("click", () => {
        const modalId = el.getAttribute("data-close") === "edit-guide"
          ? "edit-guide-modal"
          : "guide-modal";
        document.getElementById(modalId).hidden = true;
      });
    });

    document.getElementById("guide-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = document.getElementById("guide-title").value.trim();
      if (!title) return;
      const date = document.getElementById("guide-date").value;
      const place = document.getElementById("guide-place").value.trim();
      const content = document.getElementById("guide-content").value.trim();
      if (!cloudReady) {
        alert("云端未连接，暂时无法保存。");
        return;
      }
      const payload = {
        title: title,
        content: content,
        created_by: "家人",
      };
      if (date) payload.visit_date = date;
      if (place) payload.place_name = place;
      try {
        const { error } = await cloud.database.from("kidguide_guides").insert(payload);
        if (error) throw error;
        e.target.reset();
        document.getElementById("guide-modal").hidden = true;
        setStatus("攻略已保存到云端", false);
        await refreshCloud();
      } catch (err) {
        setStatus("保存失败，稍后重试", true);
      }
    });

    document.getElementById("new-guides").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-del-guide]");
      if (!btn) return;
      if (!confirm("确定删除这篇攻略吗？")) return;
      try {
        const { error } = await cloud.database
          .from("kidguide_guides")
          .delete()
          .eq("id", Number(btn.getAttribute("data-del-guide")));
        if (error) throw error;
        await refreshCloud();
      } catch (err) {
        setStatus("删除失败，稍后重试", true);
      }
    });

    document.getElementById("history-sections").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-edit-guide]");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      openEditModal(btn.getAttribute("data-edit-guide"));
    });

    document.getElementById("edit-star-picker").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-star]");
      if (!btn) return;
      const star = Number(btn.getAttribute("data-star"));
      activeEditRating = activeEditRating === star ? 0 : star;
      renderStarPicker(activeEditRating);
    });

    document.getElementById("clear-edit-rating").addEventListener("click", () => {
      activeEditRating = 0;
      renderStarPicker(0);
    });

    document.getElementById("edit-guide-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!cloudReady || !activeEditKey) return;
      const item = historyEntryMap.get(activeEditKey);
      if (!item) return;

      const payload = {
        guide_key: activeEditKey,
        section_title: item.section.title,
        entry_name: item.entry.name,
        content: document.getElementById("edit-guide-content").value.trim(),
        rating: activeEditRating,
        updated_by: "家人",
        updated_at: new Date().toISOString(),
      };

      setStatus("正在保存修改…", false);
      try {
        const { data: existing, error: selectError } = await cloud.database
          .from(HISTORY_EDITS_TABLE)
          .select("id")
          .eq("guide_key", activeEditKey)
          .maybeSingle();
        if (selectError) throw selectError;

        const query = existing
          ? cloud.database.from(HISTORY_EDITS_TABLE).update(payload).eq("id", existing.id)
          : cloud.database.from(HISTORY_EDITS_TABLE).insert(payload);
        const { data, error } = await query.select();
        if (error) throw error;
        if (!Array.isArray(data) || !data.length) throw new Error("保存结果为空");

        historyEdits.set(activeEditKey, data[0]);
        document.getElementById("edit-guide-modal").hidden = true;
        setStatus("历史攻略修改已保存", false);
        renderHistory(document.getElementById("guide-search").value);
      } catch (err) {
        setStatus("修改保存失败，稍后重试", true);
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshCloudData();
    });
  }

  async function init() {
    bindEvents();
    renderStarPicker(0);

    try {
      initCloud();
    } catch (e) {
      setStatus("云端组件未加载，新增与编辑攻略暂不可用", true);
    }

    await Promise.allSettled([refreshCloud(), refreshHistoryEdits()]);

    try {
      const response = await fetch(GUIDE_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!response.ok) throw new Error("攻略数据读取失败");
      guideData = await response.json();
      document.getElementById("guide-intro").textContent =
        `${guideData.title} · ${guideData.source}`;
      document.getElementById("footer-meta").textContent = guideData.note || "";
      renderHistory("");
    } catch (e) {
      document.getElementById("history-sections").innerHTML =
        '<div class="error">历史攻略加载失败，请稍后刷新页面重试。</div>';
    }

    setInterval(refreshCloudData, 15000);
  }

  init();
})();
