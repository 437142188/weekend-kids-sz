#!/usr/bin/env python3
"""通过公开搜索引擎检索小红书公开帖子，作为遛娃地点的灵感参考。

不绕过登录、不抓取需要鉴权的内容。若搜索引擎不可用或没有检索到帖子，
仍然生成小红书站内搜索链接，供页面访客自行查看最新内容。
"""

import datetime
import html
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLACES_PATH = ROOT / "data" / "places.json"
OUTPUT_PATH = ROOT / "data" / "xhs_posts.json"

UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"
)

BASE_QUERIES = [
    "小红书 深圳 龙岗 遛娃 周末 3岁",
    "小红书 深圳 布吉 坂田 遛娃 亲子 公园",
    "小红书 深圳 儿童公园 遛娃 3岁 免费",
]


def http_get(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        charset = resp.headers.get_content_charset() or "utf-8"
        return resp.read().decode(charset, errors="replace")


def strip_tags(text: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", text)).strip()


def parse_bing_results(page: str) -> list[dict]:
    results = []
    for match in re.finditer(r'<li class="b_algo".*?</li>', page, re.S):
        block = match.group(0)
        anchor = re.search(
            r'<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>', block, re.S
        )
        if not anchor:
            continue
        url = html.unescape(anchor.group(1))
        title = strip_tags(anchor.group(2))
        parsed = urllib.parse.urlparse(url)
        host = (parsed.hostname or "").lower()
        if "xiaohongshu.com" not in host:
            continue
        if not title or title in ("小红书", "小红书 - 你的生活兴趣社区"):
            continue
        caption = re.search(r'<p[^>]*>(.*?)</p>', block, re.S)
        snippet = strip_tags(caption.group(1))[:200] if caption else ""
        results.append({"title": title, "url": url, "snippet": snippet})
    return results


def search_posts(query: str) -> list[dict]:
    url = "https://cn.bing.com/search?q=" + urllib.parse.quote(query)
    try:
        return parse_bing_results(http_get(url))
    except Exception as exc:  # 网络或解析失败时不影响主流程
        print(f"[search_xhs] 检索失败 ({query}): {exc}")
        return []


def build_search_links(places: list[dict]) -> list[dict]:
    links = []
    for place in places:
        keyword = place.get("xhs_query") or f"{place['name']} 遛娃"
        links.append(
            {
                "place_id": place["id"],
                "place_name": place["name"],
                "keyword": keyword,
                "url": "https://www.xiaohongshu.com/search_result?keyword="
                + urllib.parse.quote(keyword),
            }
        )
    return links


def main() -> None:
    places = json.loads(PLACES_PATH.read_text(encoding="utf-8"))["places"]
    posts: list[dict] = []
    seen: set[str] = set()

    for query in BASE_QUERIES:
        for item in search_posts(query):
            key = item["url"]
            if key not in seen:
                seen.add(key)
                posts.append(item)

    payload = {
        "queried_at": datetime.datetime.now(
            datetime.timezone(datetime.timedelta(hours=8))
        ).isoformat(timespec="seconds"),
        "source": "公开搜索引擎检索小红书公开帖子（不绕过登录）",
        "note": "帖子仅为近期灵感参考，请以原帖内容为准；如未检索到帖子，可使用站内搜索链接查看最新内容。",
        "posts": posts[:20],
        "search_links": build_search_links(places),
    }
    OUTPUT_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"[search_xhs] 写入 {OUTPUT_PATH}，检索到 {len(posts)} 条帖子，"
          f"{len(payload['search_links'])} 个搜索链接")


if __name__ == "__main__":
    main()
