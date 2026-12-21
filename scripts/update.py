#!/usr/bin/env python3
"""每周三生成周六/周日的遛娃推荐。

数据源：
- Open-Meteo：上水径本周末天气预报（免费、无需 Key）
- data/places.json：人工校核的候选地点库（车程均在 60 分钟内）
- data/visited.json：已经去过的地方，生成时会降权
- data/xhs_posts.json：小红书公开帖子检索结果（可选，失败时降级）

输出：data/recommendations.json，静态页面直接读取。
"""

import datetime
import hashlib
import json
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLACES_PATH = ROOT / "data" / "places.json"
VISITED_PATH = ROOT / "data" / "visited.json"
XHS_PATH = ROOT / "data" / "xhs_posts.json"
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


def score_place(place: dict, weather: dict | None, date_key: str,
                posts: list[dict], visited_names: set[str]) -> tuple[int, list[str]]:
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
              exclude_ids: set[str] | None = None) -> dict:
    scored = []
    for place in places:
        score, notes = score_place(place, weather, date.isoformat(), posts, visited_names)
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

    saturday_day = build_day(
        saturday, weather_by_date.get(saturday.isoformat()), places, posts,
        link_map, visited_names,
    )
    saturday_top = {p["id"] for p in saturday_day["recommendations"][:3]}
    sunday_day = build_day(
        sunday, weather_by_date.get(sunday.isoformat()), places, posts,
        link_map, visited_names, exclude_ids=saturday_top,
    )
    days = [saturday_day, sunday_day]

    payload = {
        "generated_at": now.isoformat(timespec="seconds"),
        "week_label": f"{saturday.month}月{saturday.day}日 - {sunday.month}月{sunday.day}日",
        "home": home["name"],
        "weather_source": "Open-Meteo（周三预报，出发前请复核实时天气）",
        "trip_note": "单程车程均为预估，周末可能更久；下雨天已优先推荐室内场所。",
        "days": days,
        "xhs_posts": posts[:6],
    }
    OUTPUT_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"[update] 已生成 {OUTPUT_PATH}，周末：{payload['week_label']}")
    for day in days:
        print(f"  {day['weekday']} {day['label']}：{day['weather_summary']}")
        print("    " + "、".join(
            p["name"] + ("(去过)" if p.get("visited_before") else "")
            for p in day["recommendations"]
        ))


if __name__ == "__main__":
    main()
