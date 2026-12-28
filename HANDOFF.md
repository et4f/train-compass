# 车次罗盘 · 交接说明（2026-12-19）

> 给接手的人：先看 §7「注意事项」——里面每一条都是已经踩过一次的坑。
> 面向用户的介绍在 `README.md`；这份文档只写维护方式、数据管线和**换乘算法**。

## 1. 现状一览

| 项 | 值 |
| --- | --- |
| 本地目录 | `D:\dsh\车次罗盘`。后续维护从这里开始，交付副本和旧试用目录仅供对照。 |
| 线上 | https://et4f.github.io/train-compass/ |
| 仓库 | `et4f/train-compass`：`main` 存源码，`gh-pages` 存发布产物（整树 force push） |
| 当前 main / gh-pages | 以 `git log` / `git ls-remote` 为准（2026-12-16 写文档时 gh-pages 为 `e451fc8`） |
| 数据集 | 以 `data/app.json` 的 `meta` 为准。`trainCount` 统计列车，`trainCodes.codes` 统计可查询号码。 |
| 调图弹窗 | 北京时间 2026-12-28 至 29 日，每浏览器每天一次。跳过车次深链接，30 日自动停显。 |
| 版本串 | `?v=2026122807`。页面、Worker、搜索核同步更新。 |
| 自动更新 | `.github/workflows/refresh.yml`，每天北京 06:00 / 18:00 / 23:30 增量，周一 08:17 重抓七天 |
| 维护范围 | 本项目是唯一维护目标；`et4f/night-train`（夜宿火车）已冻结，只保留静态站点与老链接，不要再往那边加功能 |

本地 `dist/` 存放现行离线版。`交付/` 内按日期保存发布副本和归档。`推广素材/` 内存放宣传视频和封面。后两者仅本地使用，不随站点发布。

## 2. 架构

```
index.html
 ├─ style.css + assets/fonts/*.woff2
 ├─ search.js     路径搜索核（纯函数 + globalThis.RS，无 DOM）
 ├─ radar.js      「看一座城」：夜宿查询、列表、地图、天气
 └─ app.js        「看两座城」：数据加载、时间窗、单次换乘枚举、渲染、URL 同步、Worker 调度
        │ fetch data/app.json.gz → DecompressionStream('gzip')
        │ 拿不到 / 魔数不对 → 退回 data/app.json
        ▼
      DATA = { meta, stations, cities, xfer, geo, trains }
        ├─ 直达 + 换 1 次：app.js 内全枚举
        └─ 换 2/3 次：worker-deep.js（importScripts('search.js')）→ RS.createRouter(DATA, ST, CIX).search(...)
```

文件职责：

| 文件 | 作用 |
| --- | --- |
| `index.html` | 两个视图的外壳、分段控件、说明、`?v=` 版本串 |
| `app.js` | 看两座城全部逻辑；`loadAppData()`、`xferOpt()`、`minGapAt()`、`search()`、`kickDeep()`、`bindXgChips()` |
| `search.js` | 多轮标签搜索核（RAPTOR 变体）、`gapFor()`、`gapFloor()` |
| `radar.js` | 看一座城（原夜宿火车）：地图、天气、夜宿列表 |
| `worker-deep.js` | 把换 2/3 次的计算放进 Web Worker，主线程不冻结 |
| `style.css` | HIG 风格设计系统、深浅两套主题、`.slack` 余量标签 |
| `data/app.json` | 前端数据（发布用 `data/app.json.gz` 由 `build-gz.mjs` 现场生成，见 §7.1） |
| `data/transfer-rules.json` | **换乘时间规则**（枢纽名单、同城手工值、同城距离模型参数） |
| `data/station-geo.json` | 站级经纬度（TrainVis 为主，缺/错坐标用 OSM 与 12306 相邻站距离补全），同城距离模型用 |
| `data/geo-audit.json` | 坐标审计结果（站对数、缺坐标/存疑站、超 500km 对、模型封顶数） |
| `scripts/geo-check.mjs` | 重算异站换乘表 `xfer.diff` + 坐标审计 |
| `scripts/test-transfers.cjs` | 换乘搜索与规则断言（改 search.js/规则后必跑） |
| `data/history/daily/*.json` | 每天抓到的开行清单，开行星期 `m` 的唯一来源 |
| `scripts/crawl/01→02→03` | 抓索引 → 抓时刻表 → 合成数据集 |
| `scripts/crawl/probe-and-refresh.sh` | 本地探活：12306 恢复后自动跑管线并推送（应急用） |
| `scripts/build-gz.mjs` | 生成 `data/app.json.gz` |
| `scripts/build-standalone.mjs` | 生成 `dist/车次罗盘.html` / `.zip` |
| `scripts/_api-push.mjs` | 走 GitHub Git Data API 推送（`git push` 不通时的备用通道） |
| `scripts/regress.mjs` | 6 组回归基线对比 / `--save` 更新 |
| `server.mjs` | 本地静态服务 |

## 3. 数据管线

### 同车多号

- `scripts/train-codes.mjs` 汇集每日索引、缓存及上次底稿。列车按 `n` 标识，主号为 `c`，其他号码存放在 `a`，从第 i 站出发的号码存放在 `bc[i]`。终点没有上车号码。
- 只有首站号时，不推断其他站的编号。`data/section-codes.json` 保存已核对的发车站号码和来源，按完整站序匹配。未知区段并列显示。查询、夜宿和换乘使用同一套号码规则。
- 已完成历史迁移。`scripts/restore-codes.mjs` 仅用于首次从未迁移的快照加本地历史索引恢复旧号码。日常更新走 01、02、03 和坐标复核，再运行车次号测试。保留 `data/app.json` 作为底稿。
- 正式数据通过 `node scripts/test-codes.mjs --audit-only` 审计，生成 gzip 后执行 `node scripts/test-codes.mjs`。复核宁波至广州南、深圳北至广州南、D941 和 D944 深链以及车次自换乘。

### 3.1 `scripts/crawl/01-fetch-index.mjs`（抓车次索引）

- 接口：`https://search.12306.cn/search/v1/train/search?keyword=<前缀>&date=<YYYYMMDD>`（CORS 开放）。
- 单个查询最多返回 200 行 → 按前缀递归拆：`prefix` 满 200 行就递归 `prefix + 0..9`（`crawl(prefix, depth)`，深度上限见脚本）。
- 前缀：默认 `['Z','N','V','Y','D','T','K','G','X','C','S']`；命令行 `node 01-fetch-index.mjs <YYYYMMDD> <PREFIX...>` 可只抓指定前缀。
- 节流：`MIN_GAP = 550ms`；`403/429` 抛 `RATE`，退避后重试；限流时整段冷却 60s、网络错冷却 180s。
- 产出：`data/index.json`（带 `trainNo/code/codes/from/to/days`）、`data/index-base.json`（`baseDate/days/complete`）、`data/history/daily/<YYYY-MM-DD>.json`（当天抓到的车次号集合，保留 90 天，随源码提交）。
- 断点续传：已抓过的日期直接跳过；只有 `complete === true` 时 `days` 才被 `03-build` 采信。

### 3.2 `scripts/crawl/02-fetch-schedules.mjs`（抓经停时刻表）

- 接口：`https://kyfw.12306.cn/otn/czxx/queryByTrainNo?...&train_no=...&from_station_telecode=...&to_station_telecode=...&depart_date=<DATE>`，先访问 `leftTicket/init` 拿 Cookie。
- `DATE` 默认今天 +3 天（`process.argv[2]` 可覆盖）；`TYPE_FILTER` 第 3 个参数可按字头过滤。
- 并发 `CONC` 默认 4；每个文件一份 `data/schedules/<trainNo>.json`（`{code, codes, trainNo, stops:[{station,arr,dep,code?}]}` 或 `{empty:true, date}`）。
- 断点续传：已有文件跳过；空表只对抓它的那天有效，隔天会重试。
- 网络失败：`RATE` 按线性退避，其余指数退避到 90s（`3000 × 2.5^i`，上限 90s）。
- 职责：`01` 只负责「有哪些车」，`02` 负责每趟车的经停。

### 3.3 `scripts/crawl/03-build.mjs`（合成 `data/app.json`）

1. 读 `data/stations.json`（站码→`{name, city}`）和 `data/cities.json`（城市经纬度）。
2. 读 `data/schedules/`（或本地调试 `data/sch/`）每趟车；站名去空格；字典里没有的站名用 `U:<站名>` 合成站码（城市取同车邻站）。
3. `absolutize()`：把 `HH:MM` 序列换算成「自始发日 00:00 起的绝对分钟」，跨零点自动 +1440，同一趟车按时间单调递增补天。
4. 开行日：
   - 日期偏移 `d`：仅当 `index-base.json` 的 `complete === true` 时使用（目前通常为 false → 不写 `d`，按每天开处理）。
   - 开行星期 `m`：取 `data/history/daily` 最近 7 天，单日清单条数 ≥ 窗口最大值的 70% 才算采全；7 个星期几都覆盖才用，否则回退 `data/week/mask.json`；整周出现的车不写 `m`（缺省=每天）。底稿里继承的 `m` 不认。
5. 先按内部编号合并同车多号，保留一张完整时刻表。对时刻及开行日均相同的新旧编号，按 `PREF` 选首选号，其余号码可查。
6. 底稿兜底：本次没抓到原始文件的车次从上一版 `app.json` 原样保留，不让它们悄悄消失。
7. 站/城字典只保留时刻表里用到的站；城市按站名长度排序（短名优先）。
8. **生成换乘表 `xfer`**（见 §4）。
9. 输出 `meta / stations / cities / xfer / geo / trains` 到 `data/app.json`。
10. `scripts/geo-check.mjs`（在 03 之后单独跑）：用 `data/station-geo.json` + `data/transfer-rules.json` 重算 `xfer.diff`，写入 `manual/flags/suspectPairs/suspectGap/modelCap`，并落盘 `data/geo-audit.json`（坐标审计）。**03 生成的旧版 `same/diff` 会被它整体覆盖**，改规则或补坐标后必须重跑 `node scripts/geo-check.mjs` 再 `build-gz`。

### 3.4 发布链路

`.github/workflows/refresh.yml`：
`01 → 02 → 03 → geo-check（换乘规则/坐标审计）→ 校验数据 → build-standalone → build-gz → 组装 .pub → force push gh-pages → 提交 main 快照（data/app.json、data/history、data/geo-audit.json、dist/车次罗盘.zip）`。

校验门（脚本内 `node -e`）：车次 < 8000 拒绝、`geo` < 200 拒绝、`m` 非法拒绝、无经停拒绝、缺车次号拒绝。

## 4. 换乘算法（重点）

### 4.1 数据模型

`data/app.json` 里的 `xfer`：

```json
{
  "baseSame": 12,
  "baseDiff": 60,
  "same": { "<站码>": 10|12|25, ... },      // 3314+ 个站，全量
  "diff": { "A|B": 分钟, "B|A": 分钟, ... } // 同城异站，约 1.42 万对双向
}
```

由 `03-build.mjs` 在每次构建时根据 `data/transfer-rules.json` 重新生成，**不要手改 `app.json` 里的 `xfer`**。

### 4.2 同站换乘：分三档（`transfer-rules.json`）

对每个出现在时刻表里的站，统计它每天的发车/停靠条数 `n`（`stopCount`）：

| 条件 | 值 | 说明 |
| --- | --- | --- |
| 站名在 `hubs` 名单里 | `hubSame = 10` 分钟 | 有站内换乘通道的大枢纽，人工整理的名单（当前 177 个：北京、北京南、北京西、上海虹桥、石家庄、郑州东…） |
| 不在名单且 `n < smallStops (30)` | `smallSame = 25` 分钟 | 一天不到 30 趟的小站（当前约 2246 个） |
| 其余 | `baseSame = 12` 分钟 | 一般站（约 901 个） |

`clamp(v) = max(5, min(180, round(v)))`。三档当前分布：10 分钟 173 站、12 分钟 901 站、25 分钟 2246 站。

### 4.3 同城异站：距离模型 + 手工覆盖

仅有**两站都在 `data/station-geo.json` 里有坐标**时才建模型对：

```
d    = haversine(站A坐标, 站B坐标)              // km，R = 6371
min  = round( 20 + 2.5 × d + (城市 ∈ 北上广深 ? 5 : 0) )
min  = clamp(min, floor=45, cap=120)
diff["A|B"] = diff["B|A"] = min
```

- 参数在 `transfer-rules.json` 的 `cityModel`：`{base:20, perKm:2.5, bigExtra:5, bigCities:["北京","上海","广州","深圳"], floor:45, cap:120}`。
- **全部 3320 个站都有坐标**（原先缺坐标 828 个、存疑 205 个，已用 OSM 与 12306 相邻站距离补全并经审计）：缺坐标或存疑的站对不再建模型对，查表落空才回退 `baseDiff = 60`。
- 模型之后再用 `pairs`（15 组手工值）覆盖，键是站名；站名对不上的静默忽略：

| 组合 | 分钟 |
| --- | --- |
| 北京朝阳↔北京西 / 丰台 / 北京 / 北京南 / 北京北 | 90 / 85 / 70 / 75 / 40 |
| 广州↔广州南 / 广州东↔广州南 | 70 / 75 |
| 广州白云↔广州 / 广州南 / 广州东 | 80 / 90 / 85 |
| 武汉↔汉口 / 武汉↔武昌 / 汉口↔武昌 | 70 / 70 / 65 |
| 西安东↔西安北 / 西安东↔西安 | 75 / 65 |

当前模型产出约 14,199 对（双向 28,398 条），min 40 / max 120。

### 4.4 缓冲档与余量

`app.js`：

```js
const XFER_BUF = { cautious: 15, normal: 0, rush: -5 };
function xferOpt() { return { ...DATA.xfer, buf: XFER_BUF[state.buf] || 0 }; }
function minGapAt(arrCode, depCode) { return RS.gapFor(xferOpt(), arrCode, depCode, 12, 60); }
```

- UI `#xgChips`：保守 +15 / 标准 0 / 赶时间 −5，`state.buf` 默认 `normal`。
- 实际接续要求 = 表值 + 缓冲（`Math.max(0, v + buf)`）。
- 每条换乘显示「等 X 分 · 余 Y 分」：`slack = wait − need`；`slack === 0` 显示「刚好」，`slack <= 5` 标红 `.tight`。
- 值来自 `app.js` 卡片渲染中 `hops.push({ …, wait, need, slack })`（约 855 行）。

### 4.5 搜索核 `search.js`（RAPTOR 变体）

参数：`MAX_ROUNDS = 4`（最多 4 趟车 = 换 3 次）、`LABELS_PER_STOP = 8`、`MAX_WAIT = 360` 分钟（单次候车超过 18h 不算接续）、`HORIZON = 3×1440` 分钟。

- 轮次定义：第 0 轮 = 在起点；第 1 轮 = 已坐 1 趟（直达）；第 k 轮 = 已坐 k 趟（换 k−1 次）。同一趟车中途继续坐不增加轮次。
- 索引用「当天时刻 `t = lm(dep)`」排序的 `byStation`（站→发车事件）和 `cityDep`（城市→所有站的发车事件）。`eachDeparture` / `eachCityDeparture` 从 `minAbs` 起环形扫一遍（二分找起点，最多 1440 分钟）。
- 第 1 轮：从 `fromCodes` 每个站的所有发车事件出发，向后展开到该车所有后续站，`push()` 到 `perRound[1]`。
- 第 r 轮（r=2..4）：对上一轮每个站的每个标签 `L`：
  - `minAbs = L.arr + floorGap`（`gapFloor` = `xfer` 表里最小表值 + 缓冲，保证不漏掉 10 分钟那种接续）；
  - 在**同城所有站**的出发事件里找车（`eachCityDeparture(city, …)`）；
  - 逐个判 `needGap = gapFor(xfer, L所在站码, 上车站码, minSame, minDiff)`，要求 `absDep − L.arr ≥ needGap`；
  - `absDep − L.arr > MAX_WAIT` 则停止；
  - 排除同一趟车（`L.prev.trip === e.ti`）；
  - 展开到后续站，`push()` 到 `perRound[r]`。
- `gapFor` 逻辑（**同城异站换乘不额外扩散，直接在 cityDep 里用 `gapFor` 扣时间**）：
  ```js
  same 站: v = xfer.same[code] || xfer.baseSame (12)   → max(0, v + buf)
  异站:    v = xfer.diff["A|B"] ?? xfer.diff["B|A"] ?? xfer.baseDiff (60) → max(0, v + buf)
  ```
  没有 `xfer` 时退回旧的 `minSame / minDiff`。
- 标签支配：到达更早、乘车次数更少、且（`arr − start`）不更长的旧标签支配新标签。每站每轮保留混合标签：最早到达的 4 个 + `start` 最大的（总时长最短的）3 个，去重 ≤ `LABELS_PER_STOP = 8`。
- 开行日按**上车日**判：`boardingDay(minAbs) = ((day − 1 − floor(minAbs/1440)) % 7 + 7) % 7 + 1`；`okTrip` 检查 `types` 与 `t.m`。
- 回溯：`rebuild(L, destCode)` 沿 `prev` 链还原每段的 `trip / boardCode / alightCode / depAbs / arrAbs`。
- 输出：`ladder`（每轮最快到达）、`journeys`（去重后的所有可还原行程）、`perRound`。
- 单次换乘不走 `search.js`：`app.js` 里全枚举（直达不到就枚举 A 城出发的每一段 → 中转城 → 能到 B 城的第二程），按 `(t1.c, t2.c)` 去重取最快；按中转城市先取 10 个、再补 4 个，共展示最多 14 条，`total = best.size` 是全部组合数。

### 4.6 算例

| 场景 | 结果 |
| --- | --- |
| 北京西 → 鹤壁东，换 1 次，标准档 | 石家庄换乘 16 分钟：`need = 10`（枢纽）→ 余 6 分，通过 |
| 同上，保守档（+15） | `need = 25`，16 分钟不满足 → 被挡掉；26 分钟接续显示「余 1 分」标红 |
| 同上，赶时间档（−5） | 10 分钟接续显示「余 5 分」通过 |
| 北京朝阳 → 北京西 | 90 分钟（手工覆盖），60 分钟接续会被拒 |
| 北京朝阳 ↔ 北京丰台 / 北京 / 北京南 / 北京北 | 85 / 70 / 75 / 40 |
| 上海虹桥 → 上海 | 60 分钟（模型算出来约 60） |
| 郑州 → 郑州东 | 51 分钟（模型） |
| 天津 → 天津西；北京南 → 北京 | 45 分钟（下限） |
| 广州白云 → 广州南 | 90 分钟（手工覆盖，不依赖距离模型） |
| 小站（<30 趟/天）同站换乘 | 25 分钟 |

### 4.7 改换乘参数的流程

1. 改 `data/transfer-rules.json`（`hubs` 名单、`pairs` 手工值、`cityModel` 参数）或 `data/station-geo.json`（补坐标）。
2. `node scripts/crawl/03-build.mjs`（看日志里的「换乘表：按枢纽 N 站、按小站 N 站、同城距离 N 对、手工加码 N 对」）。
3. 先运行 `node scripts/geo-check.mjs` 复核站对，再运行 `node scripts/build-gz.mjs` 和 `node scripts/test-codes.mjs`。
4. 本地验证（`node server.mjs 8813` + `PORT=8813 node scripts/regress.mjs`）；**改了阈值/模型就要 `PORT=8813 node scripts/regress.mjs --save` 重存基线**。
5. 发布：`node scripts/build-standalone.mjs` → 更新 `?v=` → 组装 `.pub` → `node scripts/_api-push.mjs main ...` + `pages ...`。

回归基线见 `data/regress-baseline.json`，运行 `node scripts/regress.mjs --worker --smoke` 比对六组路线和交互。

## 5. 前端要点

- **数据加载**：`loadAppData()` 先 `fetch('data/app.json.gz')`，检查 `1f 8b` 魔数后 `DecompressionStream('gzip')`；失败/拿不到退回 `data/app.json`。`data/app.json.gz` 由 `build-gz.mjs` 产出：`.gitignore` 里挡着它，**工作流每次发布现场生成并放进 `.pub`/`gh-pages`**，`main` 的快照提交也不含它（该文件历史上曾被误跟踪，2026-12-16 已 `git rm --cached` 取消跟踪；记住 `.gitignore` 拦不住已跟踪文件）。
- **离线单文件**：`build-standalone.mjs` 把 CSS/JS/数据内联进 `dist/车次罗盘.html`，数据挂在 `window.__NIGHT_DATA__`；`radar.js` 用 `document.body.classList.contains('offline')` 跳过天气请求（不是死代码）。离线版不更新。
- **Worker**：`DEEP_WORKER_ENABLED = true`（`app.js:928`），`kickDeep()` 把 2/3 次换乘发到 `worker-deep.js`（`init` → `ready`，`search` → `result`），12 秒超时兜底走主线程。Worker 在 `file://` 下可用性差，离线版退回内联。
- **日期条**：`#dayChips` 可多选；`state.days` 是相对基准日的偏移集合（`?day=` 单个或逗号列表）；没写 `d` 的车当作每天都开；每天开但 `m` 受限的车按 `m` 过滤。日期选项从「今天」起 7 天（`dayInfo` 用真实当天算星期，不用数据基准日）。`数据里 baseDate 与真实当天不一定一致`，日期条只影响 `d` 与星期过滤，不影响时刻表本身。
- **地图**：`radar.js` 用自然资源部标准地图（GS(2016)1614），兰伯特等角圆锥投影参数写死在前端。
- **URL 参数**：`from` `to` `d0` `d1` `a0` `a1` `day` `tr` `sort` `hub` `tab` `rcity` `theme` `buf`（`cautious|normal|rush`）。

## 6. 本地跑 / 验证 / 发布

```bash
# 本地打开
node server.mjs 8812            # http://127.0.0.1:8812/

# 只重建数据（不重新抓取，用 data/schedules/ 下已有文件）
node scripts/crawl/03-build.mjs
node scripts/build-gz.mjs
node scripts/build-standalone.mjs

# 回归（需先起本地服务）
node server.mjs 8813 &
PORT=8813 node scripts/regress.mjs          # 对比基线
PORT=8813 node scripts/regress.mjs --save   # 确认变化是有意的，重存基线
# 也可以直接测线上：BASE_URL=https://et4f.github.io/train-compass node scripts/regress.mjs

# 发布（正常网络）
git add ... && git commit -m "..."
git push origin main
# 或走 API 备用通道（github.com:443 不通时）
node scripts/_api-push.mjs main "提交说明" app.js index.html data/app.json ...
node scripts/_api-push.mjs pages "提交说明" .pub

# 用 GitHub Actions 手动触发一次日常增量更新
gh workflow run refresh.yml -R et4f/train-compass
# 从北京时间今天起重抓连续七天（逐日采集，整批校验后发布）
gh workflow run refresh.yml -R et4f/train-compass -f weekly=true
```

`.pub` 目录的完整清单（缺 `worker-deep.js` 线上会退回主线程）：`index.html style.css app.js search.js radar.js worker-deep.js README.md LICENSE screenshot.png data/app.json data/app.json.gz dist/*.zip assets/china-standard-map.png assets/fonts/*.woff2 .nojekyll`。

## 7. 注意事项（务必读）

1. **改完 `app.json` 必须 `node scripts/build-gz.mjs`**。前端优先读 `data/app.json.gz`；只改 `app.json` 不重新压 gz，页面还是旧数据（现象：规则里写了 10 分钟，页面仍按 12 分钟算）。`.gitignore` 里虽写了它，但文件曾被跟踪留在 `main` 里（2026-12-16 才 `git rm --cached`）；`git reset --hard` 后本地旧 gz 仍在，必须重跑。
2. **`?v=` 一定要更新**（`index.html` 四处：style.css、search.js、radar.js、app.js）。不改用户会拿到缓存里的旧 JS。
3. **文件是 CRLF**。用 Python 改文件要 `open(..., newline='')` 读再以 `newline='\r\n'` 写，否则整文件 diff 或旧的 `old` 字符串匹配不上。
4. **改了换乘阈值/模型必须重存回归基线**（`PORT=8813 node scripts/regress.mjs --save`），否则下次回归一定报不一致。存之前先确认变化的 6 组是预期的。
5. 每次开发先确认工作区状态，执行 `git fetch origin`，在无分叉时使用 `git merge --ff-only origin/main`。不得用历史快照覆盖更新的每日数据，推送前再核对远端。
6. **本机 git 的坑**：
   - schannel 可能报 `SEC_E_NO_CREDENTIALS` → 加 `-c http.sslBackend=openssl`（有时 warning 忽略后也能用）。
   - 凭据助手会覆盖 Authorization 头 → 用 `-c credential.helper= -c http.extraHeader="Authorization: Basic <b64>"` 这种一次性方式，或直接用 `scripts/_api-push.mjs`。
   - 提交和发布使用当前仓库授权。不要输出凭据、写在远程地址中或加入提交。
   - `_api-push.mjs` 的 main 模式只更新列出的文件；没列的文件不会动。pages 模式用 `.pub` 整棵树 force 更新 gh-pages。
7. **Pages 边缘缓存约 10 分钟**。推送后立刻访问可能还是旧的（本次踩过：gh-pages 上 blob 已更新、线上还返回旧 gz）。验证方法：用 GitHub API 取 `gh-pages` 树里 `data/app.json.gz` 的 blob sha 与本地 `git hash-object` 比对；或等 10 分钟再拉。Pages 的缓存键不含 query，加 `?cb=` 不一定绕得开。
8. **12306 限流与断连是常态**：
   - `search.12306.cn`：`RATE 403/429`，本地 IP 烧穿后全部前缀都 403，冷却一轮（约 10 分钟）后恢复。`01` 有 60s/180s 冷却与退避，别在本地连续硬刷全量。
   - Runner 出口偶发 `fetch failed`：`01/02` 已有指数退避（3s→90s）；workflow 三档 cron + 随机等待 + 探活就是为此。若某天快照没更新，先看 Actions 日志，再决定是否手动 `gh workflow run`。
   - **不要一次只抓部分前缀就以为抓全**：`01` 会覆盖写 `index.json`，分批抓会互相覆盖；一次抓全或按需重抓要有计划。
9. **开行星期 `m` 的来源是 `data/history/daily/`**（最近 7 天，单日低于窗口最大值 70% 的日子不使用）。滚动窗口断档先用 data/history/weekly.json 记录的完整一周。无可用整周时回退 `data/week/mask.json`（2026-12-01 的完整采样）。历史文件随源码提交。仅能重采查询接口仍提供的日期。`daysReliable` 目前是 `false`（`index-base.json.complete !== true`），`d` 日期偏移不会写入，不要手改它会让日期筛选误杀车次。
10. 新增站点可能缺少有效坐标。检查 `data/geo-audit.json`，补充可靠站点坐标后重跑 `node scripts/geo-check.mjs`。未核实的站点保留缺失标记。
11. **枢纽名单是人工整理的 177 个站名**（`transfer-rules.json.hubs`）。站名对不上会静默忽略；新增时要写时刻表里的正式站名（`stations.json` 的 `name`）。
12. **没有官方「便捷换乘站」接口**：12306 App 里的换乘引导是页面不是数据；所以这是产品判断，调整档位/默认值前先跟项目负责人确认。默认缓冲是「标准」(0)，保守档才是交通上的安全值，不要擅自把默认改成 +15 或 −5。
13. **Worker / 离线版**：`worker-deep.js` 必须被复制进 `.pub` 和 gh-pages（workflow 已包含）。离线 `dist/车次罗盘.html` 的数据是打包时快照，不会跟着线上更新；它靠 `body.offline` 跳过天气请求，别删那段判断。
14. **单文件版的打包依赖脚本结构**：`build-standalone.mjs` 用正则匹配 `<script src="...?v=...">` 和 `<link ...>`，改了标签结构要同步改它；样式表/脚本顺序不能乱（`search.js` 必须在 `app.js` 前）。
15. **终端编码**：Windows 控制台里中文日志可能显示乱码（脚本与数据文件本身是 UTF-8）；别把控制台乱码当成文件损坏。`.bat` 文件是 GBK 编码，改它要用 GBK 写。
16. **换乘余量展示**（`app.js` renderTrip）：普通站对显示「余 N 分」；同城换站按距离模型估算时，换乘站下方小字标「距离估算」（手工站对标「站对设定」），距离模型结果触到 120 分上限时显示「估算余 N 分」+「120 分封顶 · 实际可能更久」。已取消「余量需核实 / 坐标存疑 / 待核实」提示——坐标已全部补齐，不再有缺坐标/存疑站对。`xfer.modelCap` 字段（=120）就是上限值，改模型上限要同步 `transfer-rules.json` 与 `geo-check.mjs` 的 `cm.cap`。
17. **回归脚本退出/后台**：`regress.mjs` 会起无头浏览器（Edge），跑完可能不自动退出；用后台任务并在看到输出后结束进程。服务端口用 `PORT=` 指定，避免和残留服务冲突。
18. **看数据是否真的发布成功**：不要只看 `git status` 或 API 返回。逐层核对：本地 `data/app.json` → `.pub/data/app.json.gz` → remote `gh-pages` blob sha → 线上 curl 解压后的字段与条数。

## 8. 已知问题 / 待办

- 12 月 18 日快照新增永州北，缺坐标，涉及 9 对同城站。严格的坐标完整性断言会报告这一项，当前状态见 `data/geo-audit.json`。
- 同城距离模型 22,787 对中 14,871 对触到 120 分上限，页面按「估算余 N 分 + 120 分封顶」显示。
- 换乘 2/3 次是标签式剪枝搜索，不保证全局最优；界面已与「换 1 次全枚举」分开标注。
- 便民换乘站名单（177 个）靠人工维护，不是 12306 官方标识。
- 票价是按里程与车种费的估算（误差约 ±30%），不是 12306 实价；不看余票、不是实时。
- `data/history/daily` 有断档时开行星期可能暂缺（退化为每天开），可手动重抓今天起连续七天。
- 同一列车有多个号码时，未知上车区段并列显示。当前人工核实的两组为 D941/D944 和 D942/D943。

## 9. 一分钟验证清单

```bash
# 1) 本地数据完整
node -e "const d=require('./data/app.json');console.log(d.meta.trainCount, Object.keys(d.xfer.same).length, Object.keys(d.xfer.diff).length)"

# 2) 本地页面：换乘余量存在
node server.mjs 8813 &
# 打开 http://127.0.0.1:8813/?tab=pair&from=北京西&to=鹤壁东&tr=1
# 期望：石家庄换乘 16 分钟显示「余 6 分」；切到保守档 → 被挡或「余 1 分」红

# 3) 回归
PORT=8813 node scripts/regress.mjs

# 4) 线上
# https://et4f.github.io/train-compass/ 首屏能出结果，控制台无报错
```

## 看一座城的车站显示

百站图鉴的 100 条文案在 radar.js 的 stationTips 中单独维护。铁路查询分组与实际站址可能不同。按实际区间的站码、站名和分组同时匹配，调图后不再匹配的站不展示卡片彩蛋。城市分组改动后运行 node scripts/test-tips.cjs 和 node scripts/regress.mjs --radar。彩蛋随 radar.js 发布，线上和单文件版无需另取数据。

2026-12-28 完成站点归属核查。radar.js 的 radarData 为看一座城单独构造站点和城市索引。fromRail 取自 12306 首页 station_name_new_v10122.js，reviewed 为不在该字典内且已复核的补建站。仅匹配相应站码和站名，不覆盖后续取得新站码的车站。测试命令为 node scripts/test-radar-cities.cjs。

卡片与地图按所属城市分组。标题列出当前方向对应的实际车站，每趟分别标出上车站和下车站。同一车次在同城有多组可用车站时，按内部编号计一趟，展开可查看其余组合。

## 2027 年春节采样

出行日期下方的春运提醒常驻至北京时间 2027-02-23 全天，2 月 24 日零点自动隐藏，不受查询日期影响。

北京时间 2026-12-29 至 2027-02-06，06:00 档采当天、次日、14 天后、21 天后，18:00 档采次日、3 天后、7 天后及一个候补日。春运加抓截止初一，23:30 日增量与周一整抓保留。按实际启动时的北京时间选日期，过期恢复原计划。
早间按内部编号分七组轮换复核当天经停。data/history/observed.json 记录各出行日清单采集完成时间，不能当成整趟列车经停复查时间或实时售票信息。

## 部分更新与补抓

- 周抓按日期独立执行。失败日冷却十分钟后重试一次，仍失败时保留原清单，缺历史则留空。部分发布继续执行数量、车次号和区段校验。个别采集任务标红时，查看 refresh 的发布结果。
- data/history/pending.json 保存待补日期。日增量完成经停处理后补一天的开行清单，失败移到队尾，过期日期跳过。整批重抓成功的日期也会移出队列。
- samples.dates 仅列可用样本，可能不连续。按日期选择最近的同星期样本。没有该日清单时按原星期推算。

## 2026 年 12 月 28 日调图

- 手动 weekly 可以传 days（7–22），定时仍为 7 天。多日样本用 samples.dates 和按内部编号的位图保存。选定日期后按附近连续七天推算，未观测到底稿车保留原有星期信息。

- data/app.json 顶层为新图，meta.effectiveFrom 标记切换日。previous 只保存 12 月 27 日以前最后一张完整快照，不能递归或跨图合并号码。首次切换要求从调图日开始完整周采样。
- 两张图独立校验。旧图 C1151 属于沈阳至赤峰，新图首周 C1151 属于佛山至深圳。查询支持 ?date=2026-12-28&train=C1151。日期和星期按北京时间，跨调图日的列车和接续仍要核对实际车票。
- 周抓可以传入 start（YYYY-MM-DD）。若某次合成失败，优先只重跑 refresh 作业以复用已完成的逐日清单。周抓日期不得跨越切换日。
