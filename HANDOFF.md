> **状态更新（2026-12-09）**：本文第 4 节记录的 Worker 卡点**已解决并上线**。
> 根因是 `arrLimit: null`（`Infinity` 过结构化克隆变成 `null`）在 Worker 里抛错，
> 而主线程 `onmessage` 只处理 `result`/`ready`，`error` 分支没接住，所以表现成「消息发出去没有回应」。
> 修复：`7b02f93`（Worker 端 `arrLimit === null → Infinity`）、`0bb8563`（主线程补 12 秒超时兜底、
> 计算中不再误显示「没有车次」）。第 3 节表里第 2 条的状态以最新提交为准。
> 线上版本 `?v=12091302`，回归 6 组可经 `BASE_URL=https://et4f.github.io/train-compass node scripts/regress.mjs` 验证。

# 车次罗盘 · 交接说明（2026-12-09）

给接手的 agent：这份文档包含当前状态、正在卡住的地方、我准备怎么改、以及「做完」的判定标准。读完再动手。

## 1. 项目概况

| 项 | 值 |
| --- | --- |
| 本地目录 | `D:\dsh\车次罗盘\` |
| 线上 | https://et4f.github.io/train-compass/ |
| 仓库 | `et4f/train-compass`，`main` 分支存源码，`gh-pages` 分支存发布产物 |
| 数据 | `data/app.json`，15205 趟车 / 2807 座车站 / 419 座城市，基准日 2026-12-04 |
| 数据来源 | 本仓库自己抓：`.github/workflows/refresh.yml` 每天三档（北京 06:00 / 18:00 / 23:30）跑 `scripts/crawl/01→02→03`。2026-12 起不再依赖 `night-train` 的 `data` 分支之 `full.json` |
| 开行清单 | `01-fetch-index.mjs` 每天把当天抓到的车次号写进 `data/history/daily/<日期>.json`（保留 90 天，随源码一起提交）；`03-build.mjs` 取最近 7 天算每趟车的开行星期。某天清单条数低于窗口最大值的 70% 视为没采全，整段不用；窗口不足 7 个星期几时回退到 `data/week/mask.json`。旧存档并入用 `node scripts/migrate-history.mjs` |
| 维护状态 | **本项目是唯一维护目标**。`et4f/night-train`（夜宿火车）已停止维护，只保留静态站点与老链接；不要再往那边加功能 |
| 线上版本号 | `?v=12090955`（`index.html` 里的查询串，每次发布要重新生成） |

### 文件职责

| 文件 | 行数 | 作用 |
| --- | --- | --- |
| `index.html` | ~180 | 页面骨架，含 `<script src="app.js?v=...">` |
| `app.js` | ~900 | 全部 UI 逻辑：查询、渲染、主题、弹窗、URL 同步、`kickDeep()` |
| `search.js` | ~300 | 路径搜索核（标签式 RAPTOR），暴露 `globalThis.RS.createRouter(DATA, ST, CIX)` |
| `radar.js` | ~330 | 城市视图：地图、天气、出口 |
| `worker-deep.js` | ~45 | **新增，当前未启用**：把 `search.js` 放进 Worker 跑 |
| `style.css` | ~1900 | 令牌 + 组件样式，深/浅两套主题 |
| `data/app.json` | 2.7 MB | 时刻表 |
| `dist/车次罗盘.html` / `.zip` | 4.5 MB / 1.6 MB | 单文件离线版（`file://` 可用） |

### 发布方式

```bash
# 1) 改完先跑回归（需本地服务）
node server.mjs 8813 &
PORT=8813 node scripts/regress.mjs        # 对比基线
PORT=8813 node scripts/regress.mjs --save # 确认无误后更新基线

# 2) 重建单文件
node scripts/build-standalone.mjs

# 3) 生成新版本号（index.html 里四个 ?v=）
# 4) 推送：main 存源码，pages 存 .pub 目录
node scripts/_api-push.mjs main "提交说明" app.js index.html "dist/车次罗盘.zip"
node scripts/_api-push.mjs pages "提交说明" .pub
```

`.pub` 目录是发布用的临时拷贝，文件清单：`index.html style.css app.js search.js radar.js worker-deep.js README.md LICENSE screenshot.png data/app.json dist/*.zip assets/china-standard-map.png assets/fonts/*.woff2 .nojekyll`。

## 2. 当前线上状态

```
main      d2f9c8b
gh-pages  694db2c（15 个文件）
?v        12090955
```

`app.js` 里 `DEEP_WORKER_ENABLED = false`，即 Worker 路径关闭，`kickDeep()` 走原来的内联同步计算。行为与引入 Worker 之前完全一致。

### 回归基线（`data/regress-baseline.json`）

| 城市对 | 参数 | 方案数 | 最快（分钟） |
| --- | --- | --- | --- |
| 上海→拉萨 | `tr=2` | 8 | 1925 |
| 北京→乌鲁木齐 | `tr=2` | 8 | 1341 |
| 西安→昆明 | `tr=2,3` | 26 | 656 |
| 上海→邯郸 | `tr=0,1,2,3` | 28 | 329 |
| 哈尔滨→昆明 | `tr=1,2` | 21 | 1253 |
| 乌鲁木齐→厦门 | `tr=1,2` | 20 | 1799 |

改动核心算法前后必须跑，6 组全一致才算过。

## 3. 已修 / 未修清单

| # | 问题 | 状态 | 提交 |
| --- | --- | --- | --- |
| 1 | 换 2/3 次漏快方案：城市发车索引存未取模的累计分钟 | **已修**（`search.js:50` 改 `lm(...)`），上海→拉萨 45.6h → 32.05h | `67eda87` |
| 2 | 勾选换 2/3 次时页面卡 3–6 秒 | **未完成**：提示已加，Worker 未打通 | `95450e5` / `d2f9c8b` |
| 3 | 星期筛选按列车始发日而非上车日 | **已修**（`app.js` 三处 + `search.js` 两处），影响 317 趟非每日车 | `4bbea9b` |
| 4 | 换 1 次汇总数字最多到 14 | **未修**：代码里找不到硬上限，需要复现者提供行号 | — |
| 5 | 换 1 次回溯规则丢方案 | **已修**：仅当直达时刻也在窗内才丢弃 | `cab5d2a` |
| 6 | 直达只取每城第一个站 | **判定为设计取舍，不改** | — |

另外存在的样式债（不影响功能，未动）：9 段 `@media (max-width: 620px)` 待合并、地图配色未令牌化、字号未改 rem。

## 4. 卡点：Worker 收不到任何回应

### 现象

在 `kickDeep()` 里埋点，跑上海→拉萨：

```
{"log":["posted id=1 seq=1"],"err":null}
```

`posted` 出现，`callback` 从未出现。没有 `ready`、没有 `result`、没有 `error`、连 `onerror` 都没触发。

### 已排除

| 怀疑点 | 结论 |
| --- | --- |
| 脚本路径 / MIME | `worker-deep.js` 返回 `200 text/javascript` |
| Worker 里没有 `window` | `search.js` 用 `typeof window !== 'undefined' ? window : globalThis`，会挂到 `globalThis` |
| `types` 是 `Set`，跨线程变数组 | `worker-deep.js` 里 `new Set(opt.types)` 已修 |
| `arrLimit` 的 `Infinity` 被克隆成 `null` | Worker 端已还原成 `Infinity` |
| 初始化抛错 | `init-error` 会写 `window.__deepErr`，实测为 `null` |

### 剩余假设

1. **Worker 构造成功但脚本未执行**：Chromium 对部分初始化失败只写 console、不派发事件
2. **`onmessage` 赋值时序**：当前在 `postMessage({type:'init'})` 之后赋 `onmessage`，理论上安全，但值得改成先赋值后通信
3. **`seq` 校验误杀**：`applyMulti()` 首行 `if (seq !== deepSeq || !state._items) return;`——但日志显示 `applyMulti` 一次都没进，符合"回调没被调用"而非"被 seq 拦截"

## 5. 我准备改的内容

### 第一步：最小复现（不改 `app.js`）

新建 `_wtest.html`，只做三件事：建 Worker、把结果写进 `document.title`、`--dump-dom` 抓取。

```html
<script>
const w = new Worker('worker-deep.js');
w.onmessage = e => { document.title = 'MSG ' + JSON.stringify(e.data).slice(0, 200); };
w.onerror = e => { document.title = 'ERR ' + (e.message || 'unknown'); };
w.postMessage({ type: 'init', data: {}, st: {}, cix: {} });
</script>
```

- 连 `ready` 都收不到 → 问题在加载层，下一步查 CSP / 同源 / Worker 选项
- 收到 `ready` 或 `init-error` → 问题在调用时序，转第二步

### 第二步：改 `worker-deep.js` 与 `app.js` 的接线

```js
// worker-deep.js：init 里加 try/catch 并显式回包
self.onmessage = (e) => {
  const m = e.data || {};
  try {
    if (m.type === 'init') { router = self.RS.createRouter(m.data, m.st, m.cix);
      self.postMessage({ type: 'ready' }); return; }
    if (m.type === 'search') { /* 同现在，arrLimit null → Infinity */ }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, message: String(err) });
  }
};
```

`app.js` 侧：

1. `onmessage` 必须在 `postMessage` **之前**赋值
2. 加 `ready` 握手：`init` 回包前不进队列，避免第一发丢失
3. `workerPending` 增加超时（3 秒），超时回调 `cb(null)` 走内联兜底
4. `applyMulti` 的 `seq` 校验保留，但增加一条日志变量 `window.__deepDiag`，仅在 `?debug=1` 时写入

### 第三步：验证与收尾

```bash
PORT=8813 node scripts/regress.mjs   # 6 组必须全部一致
```

一致 → 清掉诊断代码、`DEEP_WORKER_ENABLED = true`、发布；不一致 → 回退 flag，记录差异。

## 6. 「做完」的判定标准

第 2 条真正完成需要同时满足：

1. **结果不变**：`node scripts/regress.mjs` 输出「全部与基线一致」
2. **主线程不冻结**：勾「换 2 次」后，计算期间页面能滚动、能点击下拉、按钮有按压反馈
3. **兜底有效**：把 `worker-deep.js` 临时改名后重跑，页面仍能出结果（走内联），只是又卡起来
4. **离线版不受影响**：`dist/车次罗盘.html` 双击打开仍能出结果（`file://` 下不出 Worker）
5. **线上一致**：发布后 `app.js` 本地与线上 `git hash-object` 相同

## 7. 约束与坑

- **不要改 `search.js` 的算法**。它已修过一处（`lm` 取模），现在行为是基线，任何算法改动都会让回归基线失效。
- **`?v=` 必须更新**。`index.html` 里四个 `?v=` 是防缓存的，不更新用户会拿到旧文件。`build-standalone.mjs` 用正则匹配带查询串的 `<script src>`，改标签结构要同步改它。
- **单文件版靠 `body.offline` 判断**：`radar.js` 的 `getWx()` 用 `document.body.classList.contains('offline')` 跳过天气请求，不要把这段当死代码删掉。
- **本轮已踩的坑**：探针页写在临时目录（不同源，iframe 拿不到 `contentDocument`）；`--dump-dom` 的输出去用正则匹配 JSON，四次都失败，改用 `indexOf('JSON:')` + `indexOf('</pre>')`。
- **验证要双向**：过去五轮回归都是"新功能点一下能出结果"就算过，漏掉了"旧功能还能不能用"。改完至少反向操作一次（点进去再点回来、切页签再切回）。

## 8. 建议给接手者的第一句话

先跑一次 `PORT=8813 node scripts/regress.mjs`，确认现在是绿的；然后按第 5 节第一步写 `_wtest.html`，把 Worker 到底通不通搞成二值事实，再决定改哪一层。

## 9. 换乘接续时间按站计算（2026-12-14）

固定 20 / 60 分钟已废弃。现在：

- `data/transfer-rules.json`：`baseSame 12 / baseDiff 60 / hubSame 10 / smallSame 25 / smallStops 30`，`hubs` 是「有站内换乘通道」的站名单（按站名，构建时解析成站码，对不上就忽略），`pairs` 是同城异站的手工加码（北京朝阳↔北京西 90、↔丰台 85、↔北京 70；广州↔广州南 70、广州东↔广州南 75；武汉↔汉口 70、武汉↔武昌 70、汉口↔武昌 65）。
- `scripts/crawl/03-build.mjs` 生成 `xfer: { baseSame, baseDiff, same:{站码:分钟}, diff:{"A|B":分钟} }` 写进 `app.json`；`same` 覆盖全部 3314 站，`diff` 只有 16 条（8 对双向）。
- `search.js`：`gapFor(xfer, arrCode, depCode, fallbackSame, fallbackDiff)` 与 `gapFloor(...)` 挂在 `window.RS`；`search()` 收 `opt.xfer`，第 2 轮起用 `floorGap` 做下界、`gapFor` 逐对判接续。
- `app.js`：`xferOpt()` = `DATA.xfer` + 当前缓冲（`XFER_BUF`：保守 +15 / 标准 0 / 赶时间 −5），`minGapAt()` 同时服务单次换乘枚举与卡片「余 N 分」；`#xgChips` 三档。
- **改了阈值必须重存回归基线**：`PORT=8813 node scripts/regress.mjs --save`，否则下次会报不一致。
- 数据坑：`app.js` 先取 `data/app.json.gz`，**改完 `app.json` 必须跑 `node scripts/build-gz.mjs`**，否则页面读到的是旧 gz（这次就踩了：xfer 有表但页面按 12 分钟算）。

**本地/远端分叉**：本轮推送时 `github.com:443` 不通，用 `scripts/_api-push.mjs` 提交（远端 main `82e0e33`、gh-pages `1be60ff`）；本地 `99bf1ba` 内容相同但 sha 不同。网络恢复后 `git fetch && git reset --hard origin/main` 对齐即可。
