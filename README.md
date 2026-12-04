# 🧭 车次罗盘

> 给两座城市和两个时间窗，列出所有对得上的直达车次。

[![在线体验](https://img.shields.io/badge/在线体验-et4f.github.io-2f6fed)](https://et4f.github.io/train-compass/)
[![离线版](https://img.shields.io/badge/离线版-单文件-f38020)](https://github.com/et4f/train-compass/raw/gh-pages/dist/%E8%BD%A6%E6%AC%A1%E7%BD%97%E7%9B%98.zip)
[![License](https://img.shields.io/badge/license-MIT-3da639)](LICENSE)
[![AI](https://img.shields.io/badge/AI-dsv4.1flash-7c3aed)](#关于-ai)

![界面](screenshot.png)

填上出发地和目的地，再给出发、到达各一个时间窗，把时刻表里所有对得上的车次列出来——
几点开、几点到、全程多久、中间停几站、全程从哪到哪。

- 🕗 **时间窗**：出发和到达各设一个区间，可以跨零点（`22:00–02:00` 是合法的）
- 🔁 **一次中转**：没有直达的，按「最快耗时」给出换乘方案，能中转的城市全部列成按钮
- 📅 **按星期筛**：时刻表逐日核对过，周末线、隔日车、临客都能按开行日筛掉
- 📍 **城市和站名都能查**：「上海虹桥」「金山卫」这种具体车站也能作为起终点
- 🌗 **白天 / 夜间**两套配色，一键切换

## 在线体验

**<https://et4f.github.io/train-compass/>**

查询条件都写在网址里，复制链接就能发给人：

```
https://et4f.github.io/train-compass/?from=北京&to=上海&d0=18:00&d1=23:59&a0=05:00&a1=10:00
```

## 开始使用

**直接用（推荐）**：打开上面的网址，不用注册、不用安装。

**离线版**：下载 [`车次罗盘.zip`](https://github.com/et4f/train-compass/raw/gh-pages/dist/%E8%BD%A6%E6%AC%A1%E7%9B%98.zip)，
解压后双击 `车次罗盘.html`。单个文件约 3.4 MB，不联网也能用，数据是打包当天的。

**本地跑开发版**（需要 Node.js 18+，零依赖）：

```bash
node server.mjs 8812      # 或双击 start.bat
# → http://127.0.0.1:8812
```

## 数据

来自中国铁路 12306 公开时刻表，由 [夜宿火车](https://github.com/et4f/night-train) 的抓取管线统一生产。
按 **2026 版《列车车次编排规定》** 覆盖六类车次：高速（X/G/T/K）、动集（D）、城际（C）、市郊（S）、普速（Z/N/V）、普速旅游（Y）。

| | |
| --- | --- |
| 车次 | 15205 趟 |
| 车站 | 2807 座 |
| 城市 | 419 座 |
| 数据体积 | 约 3.3 MB |

时刻是**运行图计划时刻**，不是当日实际开行，出行前请以 12306 为准；不含票价、余票、席别。

### 只抓一次，两个站共用

全项目每天只在夜宿火车仓库抓一次 12306，一次抓取产出两份视图：

| 文件 | 内容 | 去处 |
| --- | --- | --- |
| `data/app.json` | 夜宿火车自己的，只留可能夜行的区间 | [夜宿火车](https://et4f.github.io/night-train/) |
| `data/full.json` | 全量，不做任何过滤 | 孤儿分支 `data`，本站消费 |

本站的 [`.github/workflows/sync.yml`](.github/workflows/sync.yml) 每天北京时间 09:30 从
`raw.githubusercontent.com/et4f/night-train/data/full.json` 取全量数据，重建后发布到 `gh-pages` 分支——
不重复抓 12306，也不占本仓库体积（`main` 只放源码）。

## 换乘是怎么算的

只算**中转一次**的方案。三条约束：

- 同站换乘至少留 **20 分钟**，同城换站至少留 **60 分钟**
- 等车超过 **6 小时**的不列
- 第一程本身就能直达终点、或第二程本身经过起点的，判为绕路，剔除

按「全程耗时」排序，先保证每个中转城市各出一个方案（最多 10 个城市），再由最快的几个城市补第二个，
最多列 14 个。点中转城市按钮只看该城的方案。

## 关于 AI

本项目由 **dsv4.1flash** 于 2026 年 12 月生成，人类负责需求、验收与发布。

GitHub 对 AI 辅助编写代码**没有强制标注要求**——平台政策里唯一相关的条款是
[GitHub Synthetic Media and AI Tools](https://docs.github.com/en/site-policy/acceptable-use-policies/github-synthetic-media-and-ai-tools)，
它只禁止用 AI 生成违法内容（CSAM、极端主义宣传、未经同意的私密影像），与正常写代码无关。
这里自愿注明来源，方便你判断代码质量与可信度。

## 更多

同一份时刻表的另一种问法见 [夜宿火车](https://github.com/et4f/night-train)：不问「怎么过去」，问「睡一晚能到哪」。

## 免责声明

- 本项目与 12306、中国国家铁路集团**无任何关联**，不代表官方，也不提供购票、抢票、余票查询。
- 数据为**每天更新一次**的运行图计划时刻，非实时，仅作出行参考；实际开行以 12306 为准。
- 车次数据为公开时刻表信息，不含用户数据；抓取由夜宿火车仓库统一完成，每天一次，不影响 12306 正常服务。
- 如权利方认为本项目不妥，请通过仓库 Issue 联系，会**立即停止更新并删除数据**。

## License

代码 [MIT](LICENSE)。
