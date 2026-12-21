(function () {
  "use strict";

  const DATA_URL = "data/recommendations.json";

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

  function cardHtml(item) {
    const tags = (item.tags || [])
      .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
      .join("");
    const note = item.weather_note
      ? `<p class="weather-note">${escapeHtml(item.weather_note)}</p>`
      : "";
    const navUrl =
      "https://uri.amap.com/search?keyword=" +
      encodeURIComponent(item.nav_query || item.name) +
      "&city=440300";
    const xhsUrl = item.xhs_link || "#";

    return (
      '<article class="card">' +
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
      "</div>" +
      note +
      `<p class="why">${escapeHtml(item.why)}</p>` +
      '<div class="meta">' +
      '<div class="meta-row"><span class="meta-key">建议时段</span>' +
      `<span class="meta-value">${escapeHtml(item.best_time)}，9 点出发、12:00-14:00 到家</span></div>` +
      '<div class="meta-row"><span class="meta-key">大致花费</span>' +
      `<span class="meta-value">${escapeHtml(item.cost)}</span></div>` +
      '<div class="meta-row"><span class="meta-key">雨天备选</span>' +
      `<span class="meta-value">${escapeHtml(item.rainy_alternative)}</span></div>` +
      "</div>" +
      `<div class="tags">${tags}</div>` +
      '<div class="links">' +
      `<a class="link" href="${escapeHtml(xhsUrl)}" target="_blank" rel="noopener noreferrer">小红书看看最近分享</a>` +
      `<a class="link secondary" href="${escapeHtml(navUrl)}" target="_blank" rel="noopener noreferrer">一键导航</a>` +
      "</div>" +
      "</article>"
    );
  }

  function dayHtml(day) {
    const cards = (day.recommendations || [])
      .map(cardHtml)
      .join("");
    return (
      '<section class="day-block">' +
      '<div class="day-header">' +
      `<span class="day-badge">${escapeHtml(day.weekday)}</span>` +
      `<h2 class="day-title">${escapeHtml(day.label)}</h2>` +
      `<p class="day-summary">${escapeHtml(day.weather_summary)}</p>` +
      "</div>" +
      `<div class="cards">${cards}</div>` +
      "</section>"
    );
  }

  function inspirationHtml(data) {
    const posts = data.xhs_posts || [];
    const links = posts.length
      ? posts.map((post) => ({
          title: post.title,
          url: post.url,
        }))
      : (data.days[0].recommendations || [])
          .slice(0, 4)
          .map((item) => ({ title: item.name, url: item.xhs_link }));

    if (!links.length) return "";
    document.getElementById("inspiration").hidden = false;
    document.getElementById("inspiration-note").textContent = posts.length
      ? "以下为公开搜索到的近期分享，点击可查看原帖。"
      : "小红书帖子需登录查看，这里提供各地点的最新内容搜索入口。";
    document.getElementById("inspiration-links").innerHTML = links
      .map(
        (link) =>
          `<a class="link" href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.title)}</a>`
      )
      .join("");
  }

  function render(data) {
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
      `本周推荐生成于 ${generated}，地点库覆盖上水径 60 分钟车程内。`;
    inspirationHtml(data);
  }

  fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" })
    .then((response) => {
      if (!response.ok) throw new Error("数据文件读取失败");
      return response.json();
    })
    .then(render)
    .catch((error) => {
      document.getElementById("days").innerHTML =
        '<div class="error">推荐数据暂时加载失败，请稍后刷新页面重试。</div>';
      console.error(error);
    });
})();
