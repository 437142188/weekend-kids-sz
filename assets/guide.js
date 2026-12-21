(function () {
  "use strict";

  const GUIDE_URL = "data/guide.json";
  let guideData = null;
  let cloud = null;
  let cloudReady = false;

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
    let total = 0;
    const html = (guideData.sections || [])
      .map((section) => {
        const entries = (section.entries || [])
          .filter((entry) => {
            if (!q) return true;
            return (
              entry.name.toLowerCase().includes(q) ||
              (entry.content || "").toLowerCase().includes(q)
            );
          })
          .slice()
          .sort((a, b) => ratingScore(b.rating_text) - ratingScore(a.rating_text));
        if (!entries.length) return "";
        total += entries.length;
        const items = entries
          .map((entry) => {
            const rating = String(entry.rating_text || "").replace(/^[，,、:：\s]+/, "");
            return (
              '<details class="guide-entry">' +
              "<summary>" +
              `<strong>${escapeHtml(entry.name)}</strong>` +
              (rating ? `<span class="rating">${escapeHtml(rating)}</span>` : "") +
              `<span class="entry-cat">${escapeHtml(entry.category || "")}</span>` +
              "</summary>" +
              `<div class="guide-content">${escapeHtml(entry.content || "（原文暂无详细记录）")}</div>` +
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

  function bindEvents() {
    document.getElementById("guide-search").addEventListener("input", (e) => {
      renderHistory(e.target.value);
    });

    document.getElementById("open-guide-form").addEventListener("click", () => {
      document.getElementById("guide-modal").hidden = false;
    });

    document.querySelectorAll("[data-close]").forEach((el) => {
      el.addEventListener("click", () => {
        document.getElementById("guide-modal").hidden = true;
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

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshCloud();
    });
  }

  async function init() {
    bindEvents();
    try {
      initCloud();
      await refreshCloud();
    } catch (e) {
      setStatus("云端组件未加载，新增攻略暂不可用", true);
    }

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

    setInterval(refreshCloud, 15000);
  }

  init();
})();
