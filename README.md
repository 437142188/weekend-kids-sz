# 周末遛娃指南（深圳龙岗上水径）

**线上分享链接（云端共享版）**：https://weekend-kids-sz.app.workbuddy.host/?sharecode=3VOCPS7NKH

一个公开可访问的静态网页：每周三自动更新本周六、周日的遛娃推荐。从深圳龙岗上水径出发，单程车程不超过 1 小时，考虑天气和 3 岁孩子的节奏，每天给出 6 个备选。下雨天优先推荐室内场所，优先推荐没去过的地方，并显示自驾停车建议。

## 它是怎么工作的

- `data/places.json`：人工校核的候选地点库，包含车程、室内/户外、适合年龄、费用、停车建议、是否去过等。
- `data/visited.json`：来自《温馨小家遛娃攻略》的已去过地点清单，生成推荐时这些地点会降权，优先推荐没去过的地方。
- `data/xhs_posts.json`：通过公开搜索引擎检索到的小红书公开帖子，以及各地点的小红书站内搜索入口。检索失败时自动降级，不影响主流程。
- `scripts/update.py`：调用免费的 Open-Meteo 获取上水径本周六/周日的天气，按天气匹配度、车程、3 岁适配度、是否去过、家人留言需求打分，生成 `data/recommendations.json`。大概率下雨时全部推荐室内场所。家人留言从云端表 `kidguide_requests` 读取（公开 REST 接口），读取失败时自动降级，不影响每周更新。
- `.github/workflows/weekly.yml`：每周三北京时间 9:00 自动运行上面两个脚本并提交数据，更新 GitHub Pages 旧版。
- WorkBuddy 定时任务「遛娃指南每周三更新新链接」：每周三北京时间 9:00 运行同样的脚本，并重新发布到同一个应用 ID，更新家人使用的云端共享版；分享链接不变。
- `index.html` + `assets/`：静态页面，读取 `data/recommendations.json` 渲染；勾选与去过记录通过 WorkBuddy 云服务保存到云端，家人之间共享。
- `assets/cloud-config.js`：由云服务 `publicConfig` 生成的公开配置，只含前端可公开的 endpoint / publishableKey，不含任何密钥。
- `guide.html` + `data/guide.json` + `assets/guide.js`：遛娃攻略入口，集中展示 103 条历史攻略（来自 PDF）和之后新增的云端攻略。

GitHub Pages 仍可直接从 `main` 分支根目录发布纯静态版；若要使用**云端共享记录**，需通过 WorkBuddy 发布应用（复用同一个应用 ID，保持云端 Origin 一致）。

## 每周自动更新新链接

家人使用的云端共享版优先读取 GitHub Pages 的公开推荐数据：`https://437142188.github.io/weekend-kids-sz/data/recommendations.json`，本地 `data/recommendations.json` 只作为网络失败时的兜底。这样 GitHub Actions 每周三在云端生成新数据后，新链接打开即可看到最新推荐，**不需要本地电脑开机，也不需要重新发布**。页面每 10 分钟检查一次数据版本，长时间开着也会自动刷新。

前端会用本地 `data/places.json` 补齐 GitHub 旧版脚本缺失的停车、去过标记，并做雨天室内优先、去过地点后排的二次排序。原 WorkBuddy 定时任务已暂停，仅在需要强制重新发布时手动启用。

## 个性化功能（云端共享）

页面顶部有三个按钮：

- **记录去过的地方**：添加玩过的地点（名称/日期/备注），也可在卡片上点「记录去过」快速记录。记录写入云端表 `kidguide_visits`，家人打开同一个链接都能看到，当天玩回来记一笔即可。
- **不再推荐清单**：在卡片上勾选「不再推荐」，该地点会变灰并标记，不会再作为推荐候选；在清单面板里可以恢复。记录写入云端表 `kidguide_hidden`，所有人共享。
- **留言提需求**：把想去的地方、想玩的类型或任何要求写进留言窗口（如「想找个能玩沙的」「这周想近一点」），保存到云端表 `kidguide_requests`，家人共享。每周三 `scripts/update.py` 生成推荐时会读取「待参考」留言，按关键词匹配候选地点并加分，`recommendations.json` 输出 `family_requests` 记录每条留言匹配到的地点；首页推荐区上方会显示「本周推荐已参考 N 条家人留言」，留言面板里对应条目显示「本周已参考」。也可以手动标记已参考或删除留言。
  - **排除类留言**：也支持「不要 / 别 / 不想…」这类否定诉求（如「太小的社区类公园不要推荐」）。脚本识别否定词后，把命中的地点直接从候选中剔除，`family_requests` 里以 `kind: "exclude"` + `excluded_places` 记录，首页提示条显示「已避开：…」。地点库 `places.json` 用 `scale` 字段标注规模（`community_small` 小型社区公园 / `medium` / `large`），供「社区 / 太小」等排除规则精确匹配；另支持排除商场、室内、太远（车程 >30 分钟）、收费地点。

页面每 15 秒自动同步一次，切换回页面时也会刷新，因此别人勾选后你不用手动刷新也能看到。两个面板仍支持**导出 JSON** 备份；如需把新去过地点整合进生成脚本的 `data/visited.json`，把导出的 JSON 交给助手即可。清理浏览器数据不会丢失云端记录。

## 遛娃攻略入口

首页工具栏的「遛娃攻略」打开 `guide.html`，一页看全：

- **历史攻略**：从《温馨小家遛娃攻略.pdf》整理出的 103 条记录，按公园/场馆、商场、周边路线分组，每个地点可展开看停车、耗时和体验原文，支持关键词搜索。星级用星星图标显示，点每条右侧的「编辑」可修改内容和星级，修改保存在云端表 `kidguide_history_edits`，家人共享。
- **新增攻略**：点「写一篇新攻略」填写标题、日期、地点和正文，保存到云端表 `kidguide_guides`，家人共享，之后打开还在。这样"之前和之后"的攻略都在同一个入口。
- **首页偏好分析**：首页在推荐卡片下方新增「我们的遛娃偏好」，用三栏展示偏好画像、主要关注点和体验提升建议，内容来自历史攻略与云端记录，支持收起/展开。体验提升建议列全 7 项并带「已应用 / 待确认」状态标签，底部计数自动统计；静态资源引用带版本号（`?v=`）避免家人浏览器缓存旧脚本。
- **体验建议已落地**：推荐卡带偏好匹配标签（亲水/草坪奔跑/推车友好/免费低费/室内兜底/车程甜区）、半日强度标识、停车三级（易停/需预约/紧张）与出发提醒（防虫/防晒/玩水服/预约/早到）；首页支持车程筛选（全部/≤15/16–25/26–35 分钟，选择会本机记忆）；攻略页支持评分/类型/车程筛选，车程从攻略原文自动解析并标注。数据层 `places.json` 增加 `parking_level` 与 `intensity` 字段。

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

- 想增加/删除地点：编辑 `data/places.json`，保持字段结构一致即可（含 `parking`、`visited` 字段）。
- 想更新去过清单：编辑 `data/visited.json`，或把页面导出的记录 JSON 交给助手整合。
- 想调整推荐数量：修改 `scripts/update.py` 中 `chosen = ...[:6]` 的数字。
- 想换更新时间：WorkBuddy 定时任务和 `.github/workflows/weekly.yml` 都要改（主触发为北京时间周三 09:00，另加 10:30 兜底触发，防止 GitHub 定时延迟/丢弃）。
- 想改下雨判定：修改 `scripts/update.py` 里的 `is_rainy()`（当前为降水概率 ≥60%，或明显降雨天气且概率 ≥40%）。

## 数据说明与限制

- 天气是周三抓取的预报，周末天气可能变化，页面已提示出发前复核实时天气。
- 小红书没有开放 API，网页内容需要登录且反爬。本项目只通过公开搜索引擎检索公开帖子，不绕过登录、不抓取需鉴权内容；如果检索不到，页面提供小红书站内搜索入口，由访客自行查看最新分享。
- 车程是人工校核的预估区间，周末拥堵时可能更久。
- 地点 suitability 针对 3 岁儿童，优先推车友好、有洗手间、能就近吃饭的场所。
