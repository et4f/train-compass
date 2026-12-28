/**
 * 第一步：采集车次索引和车站字典。同一内部编号保留所有同日同路线的车次号。
 * 默认每轮采集一天，连续多天的开行信息由 history/daily 积累。
 *
 * 数据来源（12306 公开接口）：
 *   1) https://search.12306.cn/search/v1/train/search  车次前缀搜索（date 参数决定哪天）
 *   2) https://kyfw.12306.cn/otn/resources/js/framework/station_name.js  车站字典
 *
 * 输出：
 *   data/stations.json
 *   data/index.json  [ {code, codes, trainNo, from, to, stops, days:[0,1,3...]} ]
 *                    days 是相对基准日的偏移，0 = 基准日
 *
 * 用法：node scripts/01-fetch-index.mjs [起始日期YYYYMMDD] [前缀…]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {recordTimes} from './week-index.mjs';
import { addIndexRow } from '../train-codes.mjs';

const DATA = path.resolve(import.meta.dirname, '..', '..', 'data');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// 抓取基准日默认往后推 3 天：2026-11-25 起普速车次改号（T/K → Z/N/V），
// 25 日之前新字头在 12306 还查不到、当天时刻表也多为空表。
// 往后取 3 天既能拿到新字头，也避开了生效当天的过渡空窗。
const BASE = (() => {
  if (process.argv[2]) return process.argv[2];
  const d = new Date(Date.now() + 3 * 864e5);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
})();
// 2026 版《列车车次编排规定》：X/G/T/K 高速，D 动集，C 城际，S 市郊，Z/N/V 普速，Y 旅游。
// 11 月下旬起普速车次先从 T/K 改成 Z/N/V，所以这些前缀都必须抓。
// 顺序很重要：12306 的搜索接口有调用额度，抓完前面几个就会 403。
// 所以把最关键的普速（Z/N/V）放最前，高速（X/G/T/K）放后面。
// C（城际）S（市郊）放在最后：它们数量最多（C 约 3300、S 约 1000），
// 夜宿火车本身用不上，但全量视图（data/full.json）要给车次罗盘用。
// 抓完前面的前缀后如果被限流，丢的是 C/S，不影响夜宿火车自己的数据。
const PREFIXES = process.argv.slice(3).length
  ? process.argv.slice(3)
  : ['Z', 'N', 'V', 'Y', 'D', 'T', 'K', 'G', 'X', 'C', 'S'];
const DAYS = 1; // 每个任务抓一天，周抓由 week-index.mjs 汇总 7 份结果
const WEEK_DIR = process.env.WEEK_DIR;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let lastHit = 0;
const MIN_GAP = WEEK_DIR ? 1100 : 550;

function dateStr(offset) {
  const d = new Date(
    Date.UTC(
      Number(BASE.slice(0, 4)),
      Number(BASE.slice(4, 6)) - 1,
      Number(BASE.slice(6, 8)) + offset
    )
  );
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

async function getJSON(url) {

  for (let i = 0; i < 6; i++) {
    const wait = MIN_GAP - (Date.now() - lastHit);
    if (wait > 0) await sleep(wait);
    lastHit = Date.now();
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': UA, Referer: 'https://www.12306.cn/' },
        signal: AbortSignal.timeout(20000),
      });
      if (r.status === 403 || r.status === 429) throw new Error('RATE ' + r.status);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      if (i === 5) throw e;
      if (/RATE/.test(e.message)) {
        // 从当前关键词续跑，不重复请求已经成功的分支。
        const minutes = [3, 7, 10, 20, 30][i];
        console.warn('索引限流，暂停 ' + minutes + ' 分钟');
        await sleep(minutes * 60000);
        continue;
      }
      // 其余（fetch failed 断连 / 超时 / HTTP 5xx）：网络层故障，通常是
      // 分钟级事件，500ms 急速重试只会全撞墙——指数退避到 90 秒。
      const wait = Math.min(3000 * 2.5 ** i, 90000);
      console.warn(`    ! ${e.message}，${wait}ms 后重试`);
      await sleep(wait);
    }
  }
}

async function searchPrefix(prefix, date) {
  const j = await getJSON(
    'https://search.12306.cn/search/v1/train/search?keyword=' +
      encodeURIComponent(prefix) +
      `&date=${date}&from_station=&to_station=`
  );
  if (!Array.isArray(j.data) || j.status === false || j.data.some(r=>r.date && r.date!==date))
    throw Error('车次索引无效 '+date+' '+prefix);
  return j.data;
}

/** 某一天的车次集合：trainNo -> 基本信息 */
async function crawlDay(date, bucket) {
  let failed = false;
  const crawl = async (prefix, depth = 0) => {
    const rows = await searchPrefix(prefix, date);
    for (const r of rows) addIndexRow(bucket,r);
    if (rows.length >= 200 && depth < 5) {
      for (let d = 0; d <= 9; d++) await crawl(prefix + d, depth + 1);
    }
  };
  for (const t of PREFIXES) {
    if (t === '__skipstations') continue;
    try {
      await crawl(t);
      if (WEEK_DIR) console.log(date, t, '累计', bucket.size);
    } catch (e) {
      if (/RATE/.test(e.message)) throw e;
      // 撞上限流冷却 60 秒；网络层断连（fetch failed）冷却 180 秒——
      // Runner 出口断连是分钟级事件，60 秒往往不够，冷却完还是死循环。
      const cool = /RATE/.test(e.message) ? 60000 : 180000;
      console.warn(`    ! ${date} ${t} 中断：${e.message}，冷却 ${cool / 1000} 秒后重试`);
      await sleep(cool);
      try {
        await crawl(t);
      } catch (e2) {
        if (WEEK_DIR) throw e2;
        failed = true;
        console.warn(`    ! ${date} ${t} 重试仍失败：${e2.message}，跳过`);
      }
    }
  }
  return !failed;
}

async function main() {
  await fs.mkdir(DATA, { recursive: true });

  // 车站字典
  try {
    await fs.access(path.join(DATA, 'stations.json'));
  } catch {
    console.log('[1/2] 车站字典…');
    let js = '';
    for (let i = 0; i < 4; i++) {
      try {
        const r = await fetch('https://kyfw.12306.cn/otn/resources/js/framework/station_name.js', {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(25000),
        });
        js = await r.text();
        if (js.includes('station_names')) break;
        throw new Error('返回内容不对');
      } catch (e) {
        console.warn('    ! 车站字典第 ' + (i + 1) + ' 次失败：' + e.message);
        if (i === 3) throw e;
        await sleep(3000 * (i + 1));
      }
    }
    const inner = js.slice(js.indexOf("'") + 1, js.lastIndexOf("'"));
    const stations = {};
    for (const item of inner.split('@')) {
      if (!item) continue;
      const f = item.split('|');
      if (!f[2]) continue;
      stations[f[2]] = { name: f[1], city: f[7] || f[1], pinyin: f[3], province: f[8] || '' };
    }
    await fs.writeFile(path.join(DATA, 'stations.json'), JSON.stringify(stations));
    console.log('    车站数：', Object.keys(stations).length);
  }

  // 同一天只枚举一次：三档 cron 里后两档若发现今天的清单已经落盘，直接复用。
  // 12306 的搜索接口要按字头递归枚举，一轮上千次请求，重复跑纯属浪费。
  const baseIso = BASE.slice(0, 4) + '-' + BASE.slice(4, 6) + '-' + BASE.slice(6, 8);
  if (!WEEK_DIR && process.env.FORCE !== '1') {
    try {
      const b = JSON.parse(await fs.readFile(path.join(DATA, 'index-base.json'), 'utf8'));
      const idx = JSON.parse(await fs.readFile(path.join(DATA, 'index.json'), 'utf8'));
      const st = await fs.stat(path.join(DATA, 'history', 'daily', baseIso + '.json'));
      if (b.codeSchema === 1 && b.days === 1 && b.baseDate === BASE && Array.isArray(idx) && idx.length > 500 && Date.now() - st.mtimeMs < 864e5) {
        console.log('    今天（' + baseIso + '）的清单已落盘，跳过重复枚举；要强制重抓设 FORCE=1');
        return;
      }
    } catch {
      /* 没有历史清单，正常抓 */
    }
  }

  console.log(`[2/2] 车次索引（${DAYS} 天：${dateStr(0)} ~ ${dateStr(DAYS - 1)}）…`);
  const merged = new Map(); // trainNo -> {..., days:Set}
  let allPrefixes = true;

  for (let off = 0; off < DAYS; off++) {
    const date = dateStr(off);
    const bucket = new Map();
    allPrefixes = await crawlDay(date, bucket) && allPrefixes;

    let added = 0;
    for (const [no, info] of bucket) {
      const cur = merged.get(no);
      if (cur) {
        cur.days.add(off);
        if (cur.from===info.from && cur.to===info.to) cur.codes=[...new Set([...cur.codes,...info.codes])];
      }
      else {
        merged.set(no, { ...info, days: new Set([off]) });
        added++;
      }
    }
    console.log(`    ${date}：${bucket.size} 趟（新增 ${added}），累计 ${merged.size}`);
    await sleep(1000);
  }

  // 固定收录的车次（G 字头枚举容易被限流截断）：默认每天都算开行
  try {
    const pinned = JSON.parse(await fs.readFile(path.join(DATA, 'pinned.json'), 'utf8'));
    let added = 0;
    for (const p of pinned) {
      if (!merged.has(p.trainNo)) {
        merged.set(p.trainNo, {
          code: p.code,
          trainNo: p.trainNo,
          from: '',
          to: '',
          stops: 0,
          days: new Set(Array.from({ length: DAYS }, (_, i) => i)),
        });
        added++;
      }
    }
    if (added) console.log(`    并入固定车次 ${added} 趟`);
  } catch {
    /* 没有就跳过 */
  }

  const out = [...merged.values()].map((t) => ({
    code: t.code,
    codes: t.codes || [t.code],
    trainNo: t.trainNo,
    from: t.from,
    to: t.to,
    stops: t.stops,
    days: [...t.days].sort((a, b) => a - b),
  }));
  if (BASE>='20261228' && (!allPrefixes || out.length<8000)) throw Error('采集不完整，保留已发布的独立运行图');
  if (out.length < 500) throw new Error('车次索引过少，可能被限流，放弃本次更新');
  if (WEEK_DIR) {
    if (process.argv.length > 3 || out.length < 8000) throw Error('周抓必须完整采集所有字头且不少于 8000 趟 '+BASE);
    await fs.mkdir(WEEK_DIR,{recursive:true});
    await fs.writeFile(path.join(WEEK_DIR,BASE+'.json'),JSON.stringify({date:BASE,rows:out,observedAt:new Date().toISOString()}));
    console.log('周抓完成',BASE,out.length);
    return;
  }
  await fs.writeFile(path.join(DATA, 'index.json'), JSON.stringify(out));
  // 每天落一份「这一天开行了哪些车」，存进 data/history/daily/<日期>.json。
  // 构建时取最近 7 天滚动，就得到每趟车的开行星期；保留 90 天便于回溯。
  try {
    const histDir = path.join(DATA, 'history', 'daily');
    await fs.mkdir(histDir, { recursive: true });
    const iso = BASE.slice(0, 4) + '-' + BASE.slice(4, 6) + '-' + BASE.slice(6, 8);
    const target = path.join(histDir, iso + '.json');
    const before = await fs.readFile(target,'utf8').then(JSON.parse).catch(e=>{
      if (e.code==='ENOENT') return [];
      throw e;
    });
    const weekly = await fs.readFile(path.join(DATA,'history','weekly.json'),'utf8')
      .then(JSON.parse).catch(e=>{if(e.code==='ENOENT') return []; throw e;});
    if ((before.length || weekly.length) && (!allPrefixes || out.length < Math.max(8000,before.length * 0.7))) {
      console.warn('    增量不完整，保留原有清单',iso,before.length);
    } else {
      await fs.writeFile(target, JSON.stringify(out.map(t=>t.trainNo)));
      await recordTimes([[iso,new Date().toISOString()]]);
      console.log('    已保存开行清单',iso,out.length);
    }
    const keepDays = 90;
    const old = (await fs.readdir(histDir))
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort()
      .slice(0, -keepDays);
    for (const f of old) await fs.unlink(path.join(histDir, f));
  } catch (e) {
    console.warn('    ! 保存开行清单失败：' + e.message);
  }

  const complete = false;
  await fs.writeFile(
    path.join(DATA, 'index-base.json'),
    JSON.stringify({ baseDate: BASE, days: DAYS, complete, codeSchema: 1 })
  );
  if (!allPrefixes) console.warn('    ! 有字头没抓全，本次不启用按日期筛选');

  const onlyOneDay = out.filter((t) => t.days.length === 1).length;
  const notEveryDay = out.filter((t) => t.days.length < DAYS).length;
  console.log(`完成：${out.length} 趟；不是每天开行的 ${notEveryDay} 趟（只在 1 天开行的 ${onlyOneDay} 趟）`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
