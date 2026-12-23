#!/usr/bin/env python3
"""每周三生成周六/周日的遛娃推荐。

数据源：
- Open-Meteo：上水径本周末天气预报（免费、无需 Key）
- data/places.json：人工校核的候选地点库（车程均在 60 分钟内）
- data/visited.json：已经去过的地方，生成时会降权
- data/xhs_posts.json：小红书公开帖子检索结果（可选，失败时降级）
- 云端 kidguide_requests：家人在网页留言窗口提的新需求（可选，失败时降级）

输出：data/recommendations.json，静态页面直接读取。
"""

import datetime
import hashlib
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLACES_PATH = ROOT / "data" / "places.json"
VISITED_PATH = ROOT / "data" / "visited.json"
XHS_PATH = ROOT / "data" / "xhs_posts.json"
CLOUD_CONFIG_PATH = ROOT / "assets" / "cloud-config.js"
OUTPUT_PATH = ROOT / "data" / "recommendations.json"

TZ = datetime.timezone(datetime.timedelta(hours=8))
WEEKDAY_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

# WMO weather code -> (中文描述, 是否适合户外)
WEATHER_CODES = {
    0: ("晴", True), 1: ("晴间多云", True), 2: ("多云", True), 3: ("阴", True),
    45: ("雾", False), 48: ("雾凇", False),
    51: ("小毛毛雨", False), 53: ("毛毛雨", False), 55: ("较大毛毛雨", False),
    56: ("冻毛毛雨", False), 57: ("强冻毛毛雨", False),
    61: ("小雨", False), 63: ("中雨", False), 65: ("大雨", False),
    66: ("冻雨", False), 67: ("强冻雨", False),
    71: ("小雪", False), 73: ("中雪", False), 75: ("大雪", False), 77: ("雪粒", False),
    80: ("阵雨", False), 81: ("较强阵雨", False), 82: ("强阵雨", False),
    85: ("阵雪", False), 86: ("强阵雪", False),
    95: ("雷阵雨", False), 96: ("雷阵雨伴冰雹", False), 99: ("强雷阵雨伴冰雹", False),
}


def upcoming_weekend(now: datetime.datetime) -> tuple[datetime.date, datetime.date]:
    """返回本周（或下周）即将到来的周六、周日。"""
    today = now.date()
    days_to_sat = (5 - today.weekday()) % 7
    saturday = today + datetime.timedelta(days=days_to_sat)
    return saturday, saturday + datetime.timedelta(days=1)


def fetch_weather(lat: float, lon: float) -> dict[str, dict]:
    params = {
        "latitude": lat, "longitude": lon,
        "daily": ",".join([
            "weather_code", "temperature_2m_max", "temperature_2m_min",
            "precipitation_probability_max", "wind_speed_10m_max",
        ]),
        "timezone": "Asia/Shanghai", "forecast_days": 7,
    }
    url = "https://api.open-meteo.com/v1/forecast?" + urllib.parse.urlencode(params)
    try:
        with urllib.request.urlopen(url, timeout=20) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        daily = payload["daily"]
        result = {}
        for i, day in enumerate(daily["time"]):
            code = daily["weather_code"][i]
            desc, outdoor_ok = WEATHER_CODES.get(code, ("未知", True))
            result[day] = {
                "code": code, "desc": desc, "outdoor_ok": outdoor_ok,
                "temp_max": daily["temperature_2m_max"][i],
                "temp_min": daily["temperature_2m_min"][i],
                "rain_prob": daily["precipitation_probability_max"][i] or 0,
                "wind_max": daily["wind_speed_10m_max"][i] or 0,
            }
        return result
    except Exception as exc:
        print(f"[update] 天气获取失败，使用中性天气: {exc}")
        return {}


def is_rainy(weather: dict | None) -> bool:
    """大概率下雨：降水概率 >= 60，或明显降雨天气且概率 >= 40。"""
    if not weather:
        return False
    if weather["rain_prob"] >= 60:
        return True
    heavy_rain_codes = (63, 65, 66, 67, 81, 82, 95, 96, 99)
    return weather["code"] in heavy_rain_codes and weather["rain_prob"] >= 40


def weather_summary(w: dict | None) -> str:
    if not w:
        return "暂未获取到天气预报，出发前请自行查看实时天气。"
    desc, rain, high = w["desc"], w["rain_prob"], w["temp_max"]
    if is_rainy(w):
        return f"{desc}，降水概率约 {rain}%，大概率下雨，已优先为你推荐室内场所。"
    if high is not None and high >= 32:
        return f"{desc}，最高 {high:.0f}℃，天气炎热，户外请注意防晒补水。"
    if high is not None and high <= 10:
        return f"{desc}，最高 {high:.0f}℃，偏冷，注意保暖。"
    return f"{desc}，最高 {high:.0f}℃，降水概率约 {rain}%，适合带娃出门。"


def load_visited_names() -> set[str]:
    """读取已去过地点名称（含 places.json 里的 visited 标记）。"""
    names: set[str] = set()
    if VISITED_PATH.exists():
        payload = json.loads(VISITED_PATH.read_text(encoding="utf-8"))
        for item in payload.get("places", []):
            name = item.get("name", "").strip()
            if name:
                names.add(name)
    return names


def load_xhs_context() -> tuple[list[dict], dict[str, str]]:
    if not XHS_PATH.exists():
        return [], {}
    payload = json.loads(XHS_PATH.read_text(encoding="utf-8"))
    link_map = {item["place_id"]: item["url"] for item in payload.get("search_links", [])}
    return payload.get("posts", []), link_map


def was_visited(place: dict, visited_names: set[str]) -> bool:
    """判断候选地点是否去过：优先看 visited 标记，再做名称包含匹配。"""
    if place.get("visited"):
        return True
    name = place["name"]
    for visited in visited_names:
        if visited and (visited in name or name in visited):
            return True
    return False


def load_cloud_config() -> dict[str, str]:
    """从前端公开配置读取 endpoint 与 publishableKey（均为公开值，不含密钥）。"""
    text = CLOUD_CONFIG_PATH.read_text(encoding="utf-8")
    endpoint = re.search(r'endpoint:\s*"([^"]+)"', text)
    key = re.search(r'publishableKey:\s*"([^"]+)"', text)
    if not endpoint or not key:
        raise ValueError("cloud-config.js 缺少 endpoint 或 publishableKey")
    return {"endpoint": endpoint.group(1).rstrip("/"), "key": key.group(1)}


def fetch_family_requests() -> list[dict]:
    """读取云端「待参考」的家人留言；失败时降级为空列表，不影响每周更新。"""
    try:
        cfg = load_cloud_config()
        query = urllib.parse.urlencode({
            "status": "eq.open",
            "select": "id,content,author,created_at",
            "order": "created_at.desc",
        })
        url = f"{cfg['endpoint']}/.cloud/database/rest/kidguide_requests?{query}"
        req = urllib.request.Request(url, headers={
            "x-wb-webapp-access-key": cfg["key"],
            "Accept": "application/json",
        })
        with urllib.request.urlopen(req, timeout=20) as resp:
            rows = json.loads(resp.read().decode("utf-8"))
        print(f"[update] 读取到 {len(rows)} 条家人留言")
        return rows
    except Exception as exc:
        print(f"[update] 家人留言读取失败，本次忽略: {exc}")
        return []


# 留言关键词 -> 地点匹配规则。
# ("text", 目标词)：地点文本包含任一词；("indoor",)：室内/室内外结合；
# ("near",)：车程 <= 20 分钟；("free",)：免费。
REQUEST_RULES: list[tuple[tuple[str, ...], tuple]] = [
    (("玩水", "戏水", "游泳", "溯溪", "浅水"), ("text", ("戏水", "玩水", "浅水", "水库", "湖", "溪"))),
    (("草坪", "草地", "奔跑", "放电", "野餐", "帐篷", "露营"), ("text", ("草坪", "草地", "野餐", "帐篷", "露营"))),
    (("玩沙", "沙池", "沙子"), ("text", ("沙",))),
    (("动物", "农场", "萌宠", "喂"), ("text", ("动物", "农场", "萌宠", "喂"))),
    (("室内", "下雨", "雨天", "太热", "高温", "空调", "商场"), ("indoor",)),
    (("免费", "便宜", "省钱", "不花钱"), ("free",)),
    (("近一点", "近一些", "近点", "不想开太久", "车程短", "别太远"), ("near",)),
    (("推车", "婴儿车"), ("text", ("推车友好",))),
    (("滑梯", "游乐", "乐园"), ("text", ("滑梯", "游乐", "乐园", "儿童"))),
    (("海边", "沙滩", "看海"), ("text", ("海", "沙滩"))),
    (("爬山", "徒步", "郊野"), ("text", ("山", "徒步", "郊野"))),
    (("人少", "安静", "不挤", "清静"), ("text", ("人少", "安静", "清静"))),
    (("树荫", "遮阳", "不晒"), ("text", ("树荫", "遮阳"))),
]


def place_text(place: dict) -> str:
    return " ".join([
        place.get("name", ""),
        place.get("area", ""),
        place.get("category", ""),
        " ".join(place.get("tags", [])),
        place.get("why", ""),
        place.get("cost", ""),
        place.get("parking", ""),
    ])


def request_matches(place: dict, content: str) -> bool:
    """判断地点是否回应某条留言：点名地点/区域，或关键词规则命中。"""
    content = str(content or "")
    if not content.strip():
        return False
    if place.get("name") and place["name"] in content:
        return True
    area = place.get("area", "")
    for token in re.split(r"[·\s/]+", area):
        if len(token) >= 2 and token in content:
            return True
    text = place_text(place)
    for triggers, rule in REQUEST_RULES:
        if not any(t in content for t in triggers):
            continue
        if rule[0] == "text":
            if any(target in text for target in rule[1]):
                return True
        elif rule[0] == "indoor":
            if place.get("category") in ("室内", "室内外结合"):
                return True
        elif rule[0] == "near":
            if place.get("drive_min", 99) <= 20:
                return True
        elif rule[0] == "free":
            if str(place.get("cost", "")).startswith("免费"):
                return True
    return False


# 排除类留言：识别「不要 / 别 / 不想…」等否定诉求，把命中的地点从候选中剔除。
NEGATIVE_WORDS = (
    "不要", "别推", "别去", "别安排", "不想", "不推荐", "不想要",
    "排除", "避开", "去掉", "不再", "不喜欢", "不想去", "别推荐",
)


def is_negative_request(content: str) -> bool:
    content = str(content or "")
    return any(w in content for w in NEGATIVE_WORDS)


def request_excludes(place: dict, content: str) -> bool:
    """判断某条「排除类」留言是否应剔除该地点。"""
    content = str(content or "")
    if not content.strip() or not is_negative_request(content):
        return False
    # 点名地点：留言里直接出现地点名
    if place.get("name") and place["name"] in content:
        return True
    # 小型社区 / 口袋公园
    if any(t in content for t in ("社区", "太小", "小公园", "口袋公园", "太小了")):
        if place.get("scale") == "community_small":
            return True
    # 商场 / 室内
    if "商场" in content and "商场" in " ".join(place.get("tags", [])):
        return True
    if "室内" in content and place.get("category") == "室内":
        return True
    # 太远 / 车程久
    if any(t in content for t in ("太远", "远一点", "别太远", "开太久", "路程远")):
        if place.get("drive_min", 0) > 30:
            return True
    # 收费 / 贵
    if any(t in content for t in ("收费", "太贵", "要门票", "花钱")):
        if not str(place.get("cost", "")).startswith("免费"):
            return True
    return False


def score_place(place: dict, weather: dict | None, date_key: str,
                posts: list[dict], visited_names: set[str],
                requests: list[dict] | None = None) -> tuple[int, list[str]]:
    score = 0
    notes: list[str] = []
    is_indoor = place["category"] == "室内"

    if is_rainy(weather):
        if is_indoor:
            score += 60
            notes.append("雨天室内首选")
        elif place["category"] == "室内外结合":
            score += 10
        else:
            score -= 50
    elif weather and weather["temp_max"] is not None and weather["temp_max"] >= 33:
        if is_indoor:
            score += 35
        else:
            score -= 25
    elif weather and weather["outdoor_ok"] and weather["rain_prob"] < 30:
        if not is_indoor:
            score += 30
            notes.append("天气晴好，户外正合适")
        elif place["category"] == "室内外结合":
            score += 12

    # 去过的地点大幅降权，优先推荐没去过的
    if was_visited(place, visited_names):
        score -= 80
        notes.append("去过，优先让位")

    # 家人留言：正向需求命中加分（最多按 2 条计）；排除类留言不在此加分，
    # 而是在 build_day 里直接把命中地点剔除。
    matched_requests = [
        r for r in (requests or [])
        if not is_negative_request(r.get("content", ""))
        and request_matches(place, r.get("content", ""))
    ]
    if matched_requests:
        score += min(len(matched_requests), 2) * 30
        if any(place.get("name") and place["name"] in r.get("content", "")
               for r in matched_requests):
            notes.append("家人留言点名想去")
        else:
            notes.append("回应家人留言，优先安排")

    score += max(0, (40 - place["drive_min"])) // 2
    score += place.get("age_fit", 3) * 4

    keywords = [place["name"], place.get("area", "").split("·")[-1]]
    hit = any(
        any(k and k in (p.get("title", "") + p.get("snippet", "")) for k in keywords)
        for p in posts
    )
    if hit:
        score += 10
        notes.append("近期小红书有分享")

    seed = hashlib.md5(f"{place['id']}-{date_key}".encode()).hexdigest()
    score += int(seed[:2], 16) % 5

    return score, notes


def build_day(date: datetime.date, weather: dict | None, places: list[dict],
              posts: list[dict], link_map: dict[str, str], visited_names: set[str],
              exclude_ids: set[str] | None = None,
              requests: list[dict] | None = None) -> dict:
    # 排除类留言：把「不要推荐…」命中的地点直接从候选中剔除
    negative_requests = [
        r for r in (requests or []) if is_negative_request(r.get("content", ""))
    ]
    if negative_requests:
        places = [
            p for p in places
            if not any(request_excludes(p, r.get("content", "")) for r in negative_requests)
        ]

    scored = []
    for place in places:
        score, notes = score_place(place, weather, date.isoformat(), posts,
                                   visited_names, requests)
        item = dict(place)
        item["score"] = score
        item["weather_note"] = "；".join(notes)
        item["visited_before"] = was_visited(place, visited_names)
        scored.append(item)

    scored.sort(key=lambda x: x["score"], reverse=True)

    # 让周日尽量避开周六的热门前几名
    excluded = exclude_ids or set()
    if excluded:
        scored = [p for p in scored if p["id"] not in excluded] + [
            p for p in scored if p["id"] in excluded
        ]

    rainy = is_rainy(weather)
    if rainy:
        # 大概率下雨：室内优先，室内不足 6 个再用室内外结合补足
        indoor = [p for p in scored if p["category"] == "室内"]
        mixed = [p for p in scored if p["category"] == "室内外结合"]
        pool = indoor + mixed + [p for p in scored if p not in indoor and p not in mixed]
        chosen = pool[:6]
    else:
        outdoor = [p for p in scored if p["category"] in ("户外", "室内外结合")]
        chosen = (outdoor + [p for p in scored if p not in outdoor])[:6]
    chosen.sort(key=lambda x: x["score"], reverse=True)

    for idx, item in enumerate(chosen, 1):
        item["rank"] = idx
        item["xhs_link"] = link_map.get(item["id"])
        if not item["xhs_link"]:
            keyword = item.get("xhs_query") or f"{item['name']} 遛娃"
            item["xhs_link"] = (
                "https://www.xiaohongshu.com/search_result?keyword="
                + urllib.parse.quote(keyword)
            )
        item.pop("score", None)

    return {
        "date": date.isoformat(),
        "weekday": WEEKDAY_CN[date.weekday()],
        "label": f"{date.month}月{date.day}日",
        "weather": weather,
        "weather_summary": weather_summary(weather),
        "recommendations": chosen,
    }


def main() -> None:
    now = datetime.datetime.now(TZ)
    saturday, sunday = upcoming_weekend(now)
    data = json.loads(PLACES_PATH.read_text(encoding="utf-8"))
    places, home = data["places"], data["home"]

    weather_by_date = fetch_weather(home["lat"], home["lon"])
    posts, link_map = load_xhs_context()
    visited_names = load_visited_names()
    requests = fetch_family_requests()

    saturday_day = build_day(
        saturday, weather_by_date.get(saturday.isoformat()), places, posts,
        link_map, visited_names, requests=requests,
    )
    saturday_top = {p["id"] for p in saturday_day["recommendations"][:3]}
    sunday_day = build_day(
        sunday, weather_by_date.get(sunday.isoformat()), places, posts,
        link_map, visited_names, exclude_ids=saturday_top, requests=requests,
    )
    days = [saturday_day, sunday_day]

    # 汇总每条留言在本周推荐中的落点，供首页展示「本周已参考」
    chosen_places: list[dict] = []
    seen_ids: set[str] = set()
    for day in days:
        for p in day["recommendations"]:
            if p["id"] not in seen_ids:
                seen_ids.add(p["id"])
                chosen_places.append(p)
    family_requests = []
    for r in requests:
        content = r.get("content", "")
        entry = {"content": content, "author": r.get("author", "家人")}
        if is_negative_request(content):
            # 排除类留言：列出全库中被这条留言剔除的地点
            entry["kind"] = "exclude"
            entry["excluded_places"] = [
                p["name"] for p in places if request_excludes(p, content)
            ]
        else:
            entry["kind"] = "include"
            entry["matched_places"] = [
                p["name"] for p in chosen_places if request_matches(p, content)
            ]
        family_requests.append(entry)

    trip_note = "单程车程均为预估，周末可能更久；下雨天已优先推荐室内场所。"
    if family_requests:
        trip_note += f" 已参考 {len(family_requests)} 条家人留言。"

    payload = {
        "generated_at": now.isoformat(timespec="seconds"),
        "week_label": f"{saturday.month}月{saturday.day}日 - {sunday.month}月{sunday.day}日",
        "home": home["name"],
        "weather_source": "Open-Meteo（周三预报，出发前请复核实时天气）",
        "trip_note": trip_note,
        "family_requests": family_requests,
        "days": days,
        "xhs_posts": posts[:6],
    }
    OUTPUT_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"[update] 已生成 {OUTPUT_PATH}，周末：{payload['week_label']}")
    for r in family_requests:
        if r.get("kind") == "exclude":
            print(f"  留言「{r['content']}」-> 已避开 {'、'.join(r['excluded_places']) or '无'}")
        else:
            print(f"  留言「{r['content']}」-> {'、'.join(r['matched_places']) or '本周未匹配'}")
    for day in days:
        print(f"  {day['weekday']} {day['label']}：{day['weather_summary']}")
        print("    " + "、".join(
            p["name"] + ("(去过)" if p.get("visited_before") else "")
            for p in day["recommendations"]
        ))


if __name__ == "__main__":
    main()
