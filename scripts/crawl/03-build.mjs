/**
 * 第三步：把逐日抓来的时刻表压成前端可直接查询的数据集
 * 输出：data/app.json
 *
 * 字段约定（前端 search.js / radar.js / app.js 都按这套读）：
 *   n   内部车次号（train_no）
 *   c   车次号（Z16 / G1 …）
 *   a   同一趟车的其他车次号；bc[i] 为第 i 站上车时使用的号码，未知时不推断
 *   t   字头类型（G/D/C/S/Z/N/V/Y/T/K/X）
 *   d   相对基准日的日期偏移数组，缺省 = 每天开
 *   m   开行星期数组，1=周一 … 7=周日，缺省 = 每天开
 *   s   经停时刻 [[站码, 到达绝对分钟, 发车绝对分钟], …]
 *       绝对分钟从本趟车始发日 0 点起算，跨零点会超过 1440
 *
 * 「哪几天开」有两个来源，优先用更准的：
 *   1) data/history/daily/<日期>.json —— 每天落一份的 { [trainNo] }，最近 7 天滚动，最准
 *   2) data/index.json 的 days —— 相对日期偏移，只有基准日可靠时才用
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { consolidate, scheduleRecord, audit } from '../train-codes.mjs';

const DATA = path.resolve(import.meta.dirname, '..', '..', 'data');
// 两种目录名都认：scripts/crawl/02 用 schedules/，本地调试用 sch/
const SCHED_DIRS = [path.join(DATA, 'schedules'), path.join(DATA, 'sch')];
const WEEK = path.join(DATA, 'week');
const HISTORY = path.join(DATA, 'history', 'daily');

const toMin = (t) => {
  if (!t || !/^\d{1,2}:\d{2}$/.test(t)) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

/** 把 "HH:MM" 序列换算成"自始发站当天 0 点起的绝对分钟数"，自动补跨天 */
function absolutize(stops) {
  let day = 0;
  let prev = -1;
  const out = [];
  for (const s of stops) {
    let arr = toMin(s.arr);
    let dep = toMin(s.dep);
    if (arr != null) {
      while (arr + day * 1440 < prev) day++;
      arr = arr + day * 1440;
      prev = arr;
    }
    if (dep != null) {
      while (dep + day * 1440 < prev) day++;
      dep = dep + day * 1440;
      prev = dep;
    }
    out.push([s.station, arr, dep]);
  }
  return out;
}

/** YYYYMMDD -> 星期（1=周一 … 7=周日），按 UTC 算避免时区偏移 */
const weekdayOf = (yyyymmdd) => {
  const d = new Date(
    Date.UTC(Number(yyyymmdd.slice(0, 4)), Number(yyyymmdd.slice(4, 6)) - 1, Number(yyyymmdd.slice(6, 8)))
  );
  return d.getUTCDay() === 0 ? 7 : d.getUTCDay();
};

/**
 * G 字头的开行日：全国 G 车太多，没进 7 天周抓的前缀里，
 * 只能从单独抓的索引（data/idx/G-<日期>.json）里反推。
 * 索引只抽了几天，抽到的星期里天天都有 = 每天开行。
 */
async function loadGMask() {
  const IDX = path.join(DATA, 'idx');
  const days = new Map(); // 车次号 -> Set(星期)
  const sample = new Set();
  let files;
  try {
    files = (await fs.readdir(IDX)).filter((f) => /^G-\d{8}\.json$/.test(f));
  } catch {
    return { byCode: new Map(), sampleDays: new Set() };
  }
  for (const f of files) {
    const date = f.replace('G-', '').replace('.json', '');
    const wd = weekdayOf(date);
    sample.add(wd);
    let j;
    try {
      j = JSON.parse(await fs.readFile(path.join(IDX, f), 'utf8'));
    } catch {
      continue;
    }
    for (const rec of j.records || []) {
      const code = rec.station_train_code;
      if (!code) continue;
      let s = days.get(code);
      if (!s) days.set(code, (s = new Set()));
      s.add(wd);
    }
  }
  const byCode = new Map();
  for (const [code, s] of days) if (s.size < sample.size) byCode.set(code, [...s].sort((a, b) => a - b));
  return { byCode, sampleDays: sample };
}

// 底稿包含离线缓存中已不存在的别名和时刻，损坏时中止以免误删。
async function readBase() {
  try {
    const d = JSON.parse(await fs.readFile(path.join(DATA, 'app.json'), 'utf8'));
    if (!Array.isArray(d.trains)) throw Error('底稿缺少 trains');
    return d;
  } catch (e) {
    if (e.code==='ENOENT') return {trains:[]};
    throw e;
  }
}

/** 找出实际存在的时刻表目录（可能不止一个，见下方说明） */
async function findSchedDirs() {
  const dirs = [];
  for (const d of SCHED_DIRS) {
    try {
      const files = await fs.readdir(d);
      if (files.some((f) => f.endsWith('.json'))) dirs.push({ dir: d, files: files.filter((f) => f.endsWith('.json')) });
    } catch {
      /* 试下一个 */
    }
  }
  return dirs;
}

/**
 * 开行星期：trainNo -> Set(星期)
 *
 * 来源优先级：
 *   1) data/history/daily 最近 7 天 —— 前提是这 7 天每天都采全了（有的日子被限流，
 *      清单只有正常量的一半，拿它算「这天不开」会把上千趟车误标成单日车）；
 *   2) data/week/mask.json —— 12-01 那次完整 7 天采样算出来的旧掩码，作为过渡；
 *   3) 都没有就返回空，全部按「每天开」处理。
 *
 * 完整度判据：某天的清单条数 >= 窗口内最大条数的 70% 才算采全。
 */
async function loadWeekMask() {
  const byNo = new Map();
  const lists = new Map(); // iso -> [trainNo]
  const add = (no, wd) => {
    let s = byNo.get(no);
    if (!s) byNo.set(no, (s = new Set()));
    s.add(wd);
  };
  for (const dir of [HISTORY, WEEK]) {
    let files = [];
    try {
      files = (await fs.readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f));
    } catch {
      continue;
    }
    for (const f of files) {
      const iso = f.slice(0, 10);
      if (lists.has(iso)) continue; // 新目录优先
      try {
        const list = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
        if (Array.isArray(list)) lists.set(iso, list);
      } catch {
        /* 坏文件跳过 */
      }
    }
  }

  // 预抓多周时优先使用今天起七天，避免未来的开行规律提前覆盖本周。
  const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const sorted=[...lists.keys()].sort();
  const start=sorted.indexOf(today);
  const recent=start>=0 && sorted.length-start>=7 ? sorted.slice(start,start+7) : sorted.slice(-7);
  const counts = recent.map((iso) => lists.get(iso).length);
  const max = Math.max(0, ...counts);
  let trusted = recent.filter((iso, i) => max > 0 && counts[i] >= max * 0.7);
  // 下一周还没抓齐时，优先保留最近一次整抓的连续七天，不能拼跨周的星期。
  const weekly = await fs.readFile(path.join(DATA,'history','weekly.json'),'utf8')
    .then(JSON.parse).catch(e=>{if(e.code==='ENOENT') return []; throw e;});
  const consecutive = dates => dates.length===7 && dates.every((iso,i)=>
    lists.has(iso) && Date.parse(iso)-Date.parse(dates[0])===i*86400000);
  if (!consecutive(trusted) && consecutive(weekly)) trusted=weekly;
  const dates = trusted;
  // 每日独立校验。缺日不占位，不截断后面已通过校验的样本。
  const samples=[];
  if (consecutive(dates) && dates[0]>='2026-12-28') {
    for (const date of sorted.filter(d=>d>=dates[0])) {
      const ids=lists.get(date);
      if (samples.length>=22) break;
      if (ids.length<Math.max(8000,max*0.7)) continue;
      samples.push({date,ids});
    }
  }

  for (const iso of trusted) {
    const wd = weekdayOf(iso.replace(/-/g, ''));
    for (const no of lists.get(iso)) add(no, wd);
  }
  const sampleDays = new Set(trusted.map((iso) => weekdayOf(iso.replace(/-/g, ''))));

  // 历史窗口还没覆盖满一周，就先用旧的完整采样顶住，免得整套标注消失
  if (sampleDays.size < 7) {
    try {
      const mask = JSON.parse(await fs.readFile(path.join(WEEK, 'mask.json'), 'utf8'));
      const fallback = new Map();
      for (const [no, list] of Object.entries(mask)) if (Array.isArray(list) && list.length) fallback.set(no, new Set(list));
      if (fallback.size) {
        const allWeek = new Set([1, 2, 3, 4, 5, 6, 7]);
        console.log(`    开行星期：历史窗口只覆盖 ${sampleDays.size}/7 天，暂用 data/week/mask.json（${fallback.size} 趟）`);
        return { byNo: fallback, dates, sampleDays: allWeek, source: 'week-mask', dropped: recent.filter((iso) => !trusted.includes(iso)).length };
      }
    } catch {
      /* 没有旧掩码 */
    }
  }
  console.log(`    开行星期：历史窗口 ${trusted.length} 天 / ${sampleDays.size} 个星期几（共读到 ${recent.length} 天）`);
  return { byNo, dates, samples, sampleDays, source: sampleDays.size === 7 ? 'history' : 'history-partial' };
}

async function main() {
  const stations = JSON.parse(await fs.readFile(path.join(DATA, 'stations.json'), 'utf8'));
  const geoRaw = JSON.parse(await fs.readFile(path.join(DATA, 'cities.json'), 'utf8'));
  const nameToCode = {};
  const cityOf = {};
  for (const [code, v] of Object.entries(stations)) {
    if (!v || !v.name) continue;
    nameToCode[v.name] = nameToCode[v.name] || code;
    cityOf[code] = v.city || null;
  }

  // 站名不在字典里时，猜它属于哪个城市：先按名字猜（「金山园站」→「金山园」），
  // 猜出来的名字在经纬度字典里存在就用它；猜不到再退回邻站的城市。
  const guessCity = (name) => {
    const g = name.replace(/(东|南|西|北|新|站|中心|机场|高铁)$/u, '');
    return g && geoRaw[g] ? g : null;
  };

  // 基准日与「几天之内算可靠」——必须在建车次之前读，
  // 否则日期偏移数组的长度会用错（默认 3 天，实际可能是 7 天）。
  let baseDate = null;
  let daysReliable = false;
  let daysCount = 3;
  try {
    const b = JSON.parse(await fs.readFile(path.join(DATA, 'index-base.json'), 'utf8'));
    baseDate = b.baseDate || null;
    daysReliable = b.complete === true;
    daysCount = b.days || 3;
  } catch {
    /* 没有索引基准，当作每天都开 */
  }

  // 相对日期偏移（每天开行的车次记 [0,1,2…]）
  const daysMap = new Map(), indexByNo = new Map();
  try {
    const idx = JSON.parse(await fs.readFile(path.join(DATA, 'index.json'), 'utf8'));
    for (const t of idx) {
      indexByNo.set(t.trainNo,t);
      if (Array.isArray(t.days)) daysMap.set(t.trainNo,t.days);
    }
  } catch {
    /* 没有索引就当作每天都开 */
  }
  if (!daysReliable) daysMap.clear(); // 抓不全就当作每天都开，避免误杀车次

  const week = await loadWeekMask();
  const weekMask = week.byNo;
  const gMask = await loadGMask();
  const allDays = Array.from({ length: daysCount }, (_, i) => i);

  // 已有数据集当作底稿。
  // 有些车次（尤其普速）的原始时刻表文件早就删掉了，只剩这里的时刻；
  // 每次重建都从零开始的话，这批车会悄悄消失，所以先把底稿读进来兜底。
  // 两张图各自维护编号唯一性。切换时完整冻结旧图，新图不继承旧图的任何车次。
  const saved=await readBase();
  const after=baseDate>='20261228';
  if (saved.previous && !after) throw Error('索引日期早于当前运行图，拒绝回退');
  const first=after && !saved.previous;
  if (first && (daysCount!==7 || week.source!=='history' || week.dates[0]<'2026-12-28' ||
      week.dates.length!==7 || saved.meta.window.to>='2026-12-28')) throw Error('首次调图必须使用独立完整的新图周采样');
  const base=first ? {trains:[],stations:saved.stations} : saved;

  const schedDirs = await findSchedDirs();

  // schedules 是当前抓取结果，sch 是历史缓存。重复记录只补同车号码，不混拼时刻。
  const files = [];
  for (const { dir, files: list } of schedDirs) {
    for (const f of list) files.push({ dir, name: f });
  }
  if (!files.length && !base.trains.length) {
    console.error('没有找到时刻表目录（data/schedules 或 data/sch），也没有可用的底稿');
    process.exit(1);
  }

  const fresh = [];
  let empty = 0;
  let dropped = 0;
  const unknownNames = new Set();

  for (const { dir, name: f } of files) {
    let s;
    try {
      s = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    if (s.empty || !Array.isArray(s.stops) || s.stops.length < 2) {
      empty++;
      continue;
    }
    if (after && (!(s.date>='2026-12-28') || dir!==SCHED_DIRS[0])) continue;
    if (after && !indexByNo.has(s.trainNo)) continue;
    // 12306 的时刻表里有些站名带填充空格（「青  岛北」「哈  尔  滨」），
    // 不洗掉会查不到字典、整趟车被丢掉。
    const clean = (n) => String(n || '').replace(/[\s　]+/g, '');
    const names = s.stops.map((st) => clean(st.station));
    const codes = names.map((n) => nameToCode[n] || null);

    // 车站字典并不全（金山铁路的一整条线都不在里面），直接丢掉会整趟车消失。
    // 对查不到的站名做邻站补位：借用同一趟车上最近一个已知站的城市，
    // 给它建一个合成站码，城市跟着邻站走。
    for (let i = 0; i < names.length; i++) {
      if (codes[i] || !names[i]) continue;
      let city = guessCity(names[i]);
      if (!city) {
        for (let j = i - 1; j >= 0; j--) if (codes[j] && cityOf[codes[j]]) { city = cityOf[codes[j]]; break; }
      }
      if (!city) for (let j = i + 1; j < names.length; j++) if (codes[j] && cityOf[codes[j]]) { city = cityOf[codes[j]]; break; }
      const fake = 'U:' + names[i];
      if (!cityOf[fake]) cityOf[fake] = city || names[i];
      codes[i] = fake;
      unknownNames.add(names[i]);
    }
    if (codes.some((c) => !c)) {
      dropped++;
      continue;
    }

    const stops = s.stops.map((st, i) => ({ station: codes[i], arr: st.arr, dep: st.dep }));
    const abs = absolutize(stops);
    const trainNo = s.trainNo || f.replace(/\.json$/, '').split('__')[0];
    const rec = scheduleRecord(s,trainNo,abs);
    // 日期偏移：只在基准日可靠时才写，否则留空表示"每天开"。
    // 抓不全还硬写 [0] 会让按日期筛选把整批车误删。
    if (daysReliable) rec.d = daysMap.get(trainNo) || allDays;
    // 开行星期：整周都出现的不写，缺省即"每天开"。
    const wd = week.sampleDays.size === 7 ? weekMask.get(trainNo) : null;
    if (wd && wd.size > 0 && wd.size < 7) rec.m = [...wd].sort((a, b) => a - b);
    // G 字头那份掩码是按 data/idx 里几个日期采样算的，采样日不足 7 个就一律不认——
    // 三天样本会把「只在其中一天出现」的车误标成单日车。
    else if (gMask.sampleDays.size === 7 && gMask.byCode.has(s.code)) rec.m = gMask.byCode.get(s.code);
    // 底稿里的 m 不继承：它可能是上一轮用几天样本算出来的，来源不可考，
    // 继承下来就会把错误一代代传下去。宁可这轮没有标注，也不能标错。
    fresh.push(rec);
  }

  // 没有可用经停缓存的列车也按本次实际观测到的开行星期更新。
  if (week.sampleDays.size===7) for (const t of base.trains) {
    const wd=weekMask.get(t.n);
    if (!wd?.size) continue;
    if (wd.size===7) delete t.m;
    else t.m=[...wd].sort((a,b)=>a-b);
  }
  // 每日索引也要应用到未重新抓取的时刻表和仅存在于底稿的车次。
  const trains = consolidate(fresh,base.trains,indexByNo,
    code => stations[code]?.name || code.replace(/^U:/, ''));

  // 车站与城市字典（只保留真正出现在时刻表里的车站）
  const used = new Set();
  for (const t of trains) for (const st of t.s) used.add(st[0]);
  const st = {};
  const cities = {};
  for (const code of used) {
    const info = stations[code];
    // 增量重建时仅有底稿的 U: 车站仍需保留原城市，避免把车站误当成城市。
    const previous = base.stations?.[code];
    const name = info?.name || previous?.[0] || code.replace(/^U:/, '');
    const city = info?.city || cityOf[code] || previous?.[1] || name;
    st[code] = [name, city];
    (cities[city] ||= []).push(code);
  }
  // 同城车站按重要性排序（站名短的优先）
  for (const k of Object.keys(cities)) cities[k].sort((a, b) => st[a][0].length - st[b][0].length);

  // 城市经纬度（前端按标准地图的投影换算成像素）
  const norm = (n) => String(n).replace(/(市辖区|市|地区|盟|特别行政区|自治州|自治县|林区|区|县)$/u, '');
  const geo = {};
  let geoMiss = 0;
  for (const city of Object.keys(cities)) {
    let hit = geoRaw[city] || geoRaw[norm(city)];
    if (!hit) {
      for (const suf of ['市', '区', '县', '地区', '盟', '自治州']) {
        if (geoRaw[norm(city) + suf]) { hit = geoRaw[norm(city) + suf]; break; }
        if (geoRaw[city + suf]) { hit = geoRaw[city + suf]; break; }
      }
    }
    if (!hit) {
      for (const k of Object.keys(geoRaw)) {
        if (k.length > city.length && k.startsWith(city) && k.length - city.length <= 8) { hit = geoRaw[k]; break; }
      }
    }
    if (hit) geo[city] = hit;
    else geoMiss++;
  }

  // 2026 车次编排改革期间，12306 会同时返回旧号（如 K1507）与新号（如 V1507），
  // 两者经停与时刻完全一致。同一趟车只保留一张时刻表，旧号仍能查询。
  const PREF = { G: 6, D: 6, C: 6, S: 6, X: 6, Z: 5, V: 5, Y: 4, K: 3, T: 2, N: 1 };
  const seenSeq = new Map();
  let renamedDup = 0;
  for (const t of trains) {
    // 开行日不同的列车可能恰好时刻相同，不合并。
    const key = JSON.stringify([t.s,t.m,t.d]);
    const prev = seenSeq.get(key);
    if (!prev) { seenSeq.set(key, t); continue; }
    renamedDup++;
    const keep=(PREF[t.t] || 0) > (PREF[prev.t] || 0) ? t : prev;
    const other=keep===t ? prev : t;
    keep.a=[...new Set([...(keep.a||[]),other.c,...(other.a||[])])];
    seenSeq.set(key, keep);
  }
  if (renamedDup) {
    trains.length = 0;
    trains.push(...seenSeq.values());
    console.log(`去重：${renamedDup} 趟存在新旧两个号，已合并号码`);
  }

  trains.sort((a, b) => a.n.localeCompare(b.n));

  const trainCodes=audit(trains);
  // 新抓取结果可能很少。对仍有相同路线的列车，不允许悄悄丢掉已收录的号码。
  const current=new Map(trains.map(t=>[t.n,t]));
  const listed=new Set(trains.flatMap(t=>[t.c,...(t.a||[])]));
  for (const old of base.trains) {
    const now=current.get(old.n);
    if (!now || now.s[0][0]!==old.s[0][0] || now.s.at(-1)[0]!==old.s.at(-1)[0]) continue;
    const missing=[old.c,...(old.a||[])].filter(c=>!listed.has(c));
    if (missing.length) throw Error('已有车次号丢失 '+old.n+' '+missing.join('/'));
  }
  console.log('车次号核查',trainCodes);
  const byType = {};
  for (const t of trains) byType[t.t] = (byType[t.t] || 0) + 1;
  const withM = trains.filter((t) => t.m).length;

  // 数据覆盖的日期窗口：前端用它显示「时刻表是哪几天的」，
  // 也能在基准日缺失时作为雷达页日期选择的起点。
  const winFrom = week.dates[0] || null;
  const winTo = week.dates[week.dates.length - 1] || null;
  const baseDateIso = baseDate
    ? `${baseDate.slice(0, 4)}-${baseDate.slice(4, 6)}-${baseDate.slice(6, 8)}`
    : null;

  // ---- 换乘接续：每站最少留多少分钟 ----
  // 同站：有站内换乘通道的大枢纽 10 分、一般站 12 分、小站（<30 趟/天）25 分；
  // 同城异站：默认 60 分，北京朝阳↔西/丰台这类远距离组合按手工表加码。
  // 站名对不上的一律忽略，不猜。
  const rules = await fs
    .readFile(path.join(DATA, 'transfer-rules.json'), 'utf8')
    .then(JSON.parse)
    .catch(() => ({}));
  const stNameCode = {};
  for (const [code, [name]] of Object.entries(st)) stNameCode[name] = code;
  const stopCount = new Map();
  for (const t of trains) for (const s of t.s) stopCount.set(s[0], (stopCount.get(s[0]) || 0) + 1);
  const hubSet = new Set(rules.hubs || []);
  const clamp = (v) => Math.max(5, Math.min(180, Math.round(v)));
  const same = {};
  let hubHit = 0;
  let smallHit = 0;
  for (const code of Object.keys(st)) {
    const name = st[code][0];
    const n = stopCount.get(code) || 0;
    let v = rules.baseSame || 12;
    if (hubSet.has(name)) {
      v = rules.hubSame || 10;
      hubHit++;
    } else if (n < (rules.smallStops || 30)) {
      v = rules.smallSame || 25;
      smallHit++;
    }
    same[code] = clamp(v);
  }
  // 同城异站：按两站直线距离估算最短换乘时间
  //   minutes = 进出站 20 + 2.5/公里 + 大城市 5，区间 [45, 120]
  // 站坐标见 data/station-geo.json（TrainVis 从 12306 抓的站名 → [经度, 纬度]）；
  // 缺坐标的站退回 baseDiff 60，不猜。
  const stationGeo = await fs
    .readFile(path.join(DATA, 'station-geo.json'), 'utf8')
    .then(JSON.parse)
    .catch(() => ({}));
  const cm = rules.cityModel || {};
  const bigCities = new Set(cm.bigCities || []);
  const rad = Math.PI / 180;
  const km = (a, b) => {
    const [lng1, lat1] = a;
    const [lng2, lat2] = b;
    const dLat = (lat2 - lat1) * rad;
    const dLng = (lng2 - lng1) * rad;
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  };
  const diff = {};
  let modelHit = 0;
  for (const [city, codes] of Object.entries(cities)) {
    if (codes.length < 2) continue;
    for (let i = 0; i < codes.length; i++) {
      for (let j = i + 1; j < codes.length; j++) {
        const a = codes[i];
        const b = codes[j];
        const ga = stationGeo[st[a][0]];
        const gb = stationGeo[st[b][0]];
        if (!ga || !gb) continue;
        const d = km(ga, gb);
        const extra = bigCities.has(city) ? cm.bigExtra || 0 : 0;
        const v = Math.round((cm.base ?? 20) + (cm.perKm ?? 2.5) * d + extra);
        diff[`${a}|${b}`] = Math.max(cm.floor ?? 45, Math.min(cm.cap ?? 120, v));
        diff[`${b}|${a}`] = diff[`${a}|${b}`];
        modelHit++;
      }
    }
  }
  // 手工加码放在后面：实测更长的组合覆盖模型值
  let pairHit = 0;
  for (const [k, v] of Object.entries(rules.pairs || {})) {
    const [a, b] = k.split('|').map((x) => stNameCode[x]);
    if (!a || !b || a === b) continue;
    diff[`${a}|${b}`] = clamp(v);
    diff[`${b}|${a}`] = clamp(v);
    pairHit++;
  }
  const xfer = { baseSame: rules.baseSame || 12, baseDiff: rules.baseDiff || 60, same, diff };
  console.log(`换乘表：按枢纽 ${hubHit} 站、按小站 ${smallHit} 站、同城距离 ${modelHit} 对、手工加码 ${pairHit} 对`);

  const observed=await fs.readFile(path.join(DATA,'history','observed.json'),'utf8').then(JSON.parse)
    .catch(e=>{if(e.code==='ENOENT')return {};throw e;});
  const included=week.samples?.length>7?week.samples.map(s=>s.date):week.dates;
  const out = {
    meta: {
      observed:Object.fromEntries(included.filter(d=>observed[d]).map(d=>[d,observed[d]])),
      generated: new Date().toISOString(),
      baseDate,
      window: winFrom ? { from: winFrom, to: winTo } : null,
      daysReliable,
      days: daysCount,
      trainCount: trains.length,
      stationCount: Object.keys(st).length,
      cityCount: Object.keys(cities).length,
      byType,
      trainCodes,
    },
    stations: st,
    cities,
    xfer,
    geo,
    trains,
  };
  if (week.samples?.length>7) {
    const observed=new Map();
    for (const [i,{ids}] of week.samples.entries())
      for (const n of ids) observed.set(n,(observed.get(n)||0)|(1<<i));
    const all=(1<<week.samples.length)-1;
    out.samples={dates:week.samples.map(s=>s.date), masks:{}};
    for (const {n} of trains) {
      const mask=observed.get(n)||0;
      if (mask!==all) out.samples.masks[n]=mask;
    }
  }
  if (after) {
    out.previous=first?saved:saved.previous;
    out.meta.effectiveFrom='2026-12-28';
    if (out.previous.previous || out.previous.meta.window.to>='2026-12-28') throw Error('旧图边界不合法');
    audit(out.previous.trains);
    if (first && trains.length<indexByNo.size*0.75) throw Error('新图有效经停覆盖率不足，拒绝切换');
    console.log('独立运行图',out.previous.trains.length,'→',trains.length);
  }
  await fs.writeFile(path.join(DATA, 'app.json'), JSON.stringify(out));
  const size = (await fs.stat(path.join(DATA, 'app.json'))).size;
  console.log(
    `列车 ${trains.length} 趟（空表 ${empty}，站名无法识别 ${dropped}），车站 ${out.meta.stationCount}，城市 ${out.meta.cityCount}，缺经纬度 ${geoMiss}`
  );
  console.log(
    `带开行星期限制 ${withM} 趟，其余 ${trains.length - withM} 趟每天开；基准日 ${baseDateIso || '无'}，日期偏移${daysReliable ? '可用' : '不可用（按每天开处理）'}`
  );
  if (winFrom) console.log(`数据窗口 ${winFrom} ~ ${winTo}`);
  if (unknownNames.size) {
    const list = [...unknownNames].slice(0, 20).join('、');
    console.log(`邻站补位 ${unknownNames.size} 个站名：${list}${unknownNames.size > 20 ? ' …' : ''}`);
  }
  console.log('app.json', (size / 1024 / 1024).toFixed(2), 'MB');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
