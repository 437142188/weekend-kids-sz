# 周末遛娃指南（深圳龙岗上水径）

一个公开可访问的静态网页：每周三自动更新本周六、周日的遛娃推荐。从深圳龙岗上水径出发，单程车程不超过 1 小时，考虑天气、3 岁孩子的作息和半天行程（9:00 出发，12:00–14:00 到家），每天给出 6 个备选。

## 它是怎么工作的

- `data/places.json`：人工校核的候选地点库，包含车程、室内/户外、适合年龄、费用、雨天备选等。
- `data/xhs_posts.json`：通过公开搜索引擎检索到的小红书公开帖子，以及各地点的小红书站内搜索入口。检索失败时自动降级，不影响主流程。
- `scripts/update.py`：调用免费的 Open-Meteo 获取上水径本周六/周日的天气，按天气匹配度、车程、3 岁适配度打分，生成 `data/recommendations.json`。
- `.github/workflows/weekly.yml`：每周三北京时间 9:00 自动运行上面两个脚本并提交数据。
- `index.html` + `assets/`：纯静态页面，读取 `data/recommendations.json` 渲染，无需后端。

GitHub Pages 直接从 `main` 分支根目录发布，任何人都可以浏览。

## 本地运行

```bash
cd /home/snack-iot/buttersky_ws/weekend-kids-sz
python3 scripts/search_xhs.py   # 可选，检索小红书公开内容
python3 scripts/update.py       # 生成本周推荐数据
python3 -m http.server 8000
```

浏览器打开 <http://localhost:8000>。

## 推送到 GitHub 并发布

GitHub 已不支持用账号密码推送代码，需要 **Personal Access Token（PAT）**：

1. 在 GitHub → Settings → Developer settings → Personal access tokens 创建 classic token，勾选 `repo` 权限。
2. 在本地执行（把 `<TOKEN>` 换成你的 token）：

```bash
git remote add origin https://github.com/<你的用户名>/weekend-kids-sz.git
git branch -M main
git push -u origin "https://<你的用户名>:<TOKEN>@github.com/<你的用户名>/weekend-kids-sz.git"
```

> 推送完成后建议执行 `git remote set-url origin https://github.com/<你的用户名>/weekend-kids-sz.git`，避免 token 留在 remote 配置里。

3. 在仓库 Settings → Pages 中，把 Source 设为 `Deploy from a branch`，分支选 `main`，目录选 `/ (root)`，保存。
4. 访问 `https://<你的用户名>.github.io/weekend-kids-sz/`。

也可以在 Actions 页面手动点击 “Run workflow” 立即生成一次推荐。

## 自定义

- 想增加/删除地点：编辑 `data/places.json`，保持字段结构一致即可。
- 想调整推荐数量：修改 `scripts/update.py` 中 `chosen = ...[:6]` 的数字。
- 想换更新时间：修改 `.github/workflows/weekly.yml` 里的 cron（当前为 UTC 01:00，即北京时间周三 09:00）。

## 数据说明与限制

- 天气是周三抓取的预报，周末天气可能变化，页面已提示出发前复核实时天气。
- 小红书没有开放 API，网页内容需要登录且反爬。本项目只通过公开搜索引擎检索公开帖子，不绕过登录、不抓取需鉴权内容；如果检索不到，页面提供小红书站内搜索入口，由访客自行查看最新分享。
- 车程是人工校核的预估区间，周末拥堵时可能更久。
- 地点 suitability 针对 3 岁儿童，优先推车友好、有洗手间、能就近吃饭的场所。
