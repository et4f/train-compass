/**
 * 第二步：抓取每趟列车的完整经停时刻表（可断点续传）
 *
 * 接口：https://kyfw.12306.cn/otn/czxx/queryByTrainNo?train_no=&from_station_telecode=&to_station_telecode=&depart_date=
 * 输出：data/schedules/<train_no>.json   { code, trainNo, codes, stops:[{station,arr,dep,code?}] }
 *
 * 用法：node scripts/02-fetch-schedules.mjs [日期YYYY-MM-DD] [类型过滤，如 ZTK]
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const DATA = path.resolve(import.meta.dirname, '..', '..', 'data');
const SCHED = path.join(DATA, 'schedules');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// 与 01 保持一致：默认用 +3 天，避开 2026-11-25 车次改号的过渡空窗
const DATE = process.argv[2] || new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
const TYPE_FILTER = (process.argv[3] || '').toUpperCase();
const CONCURRENCY = Number(process.env.CONC || 4);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let cookie = '';
let hits = 0;
const t0 = Date.now();

async function initSession() {
  try {
    const r = await fetch('https://kyfw.12306.cn/otn/leftTicket/init', {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(20000),
    });
    const list = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
    cookie = list.map((c) => c.split(';')[0]).join('; ');
  } catch {}
}

async function getTimetable(train) {
  const url =
    'https://kyfw.12306.cn/otn/czxx/queryByTrainNo?train_no=' +
    encodeURIComponent(train.trainNo) +
    '&from_station_telecode=' +
    (train.fromCode || '') +
    '&to_station_telecode=' +
    (train.toCode || '') +
    '&depart_date=' +
    train.departDate;
  let backoff = 2000;
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(url, {
        headers: {
          'User-Agent': UA,
          Referer: 'https://kyfw.12306.cn/otn/leftTicket/init',
          Cookie: cookie,
          Accept: 'application/json, text/javascript, */*; q=0.01',
          'X-Requested-With': 'XMLHttpRequest',
        },
        signal: AbortSignal.timeout(25000),
      });
      if (r.status === 403 || r.status === 429) throw new Error('RATE ' + r.status);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const rows = j?.data?.data;
      if (!Array.isArray(rows)) return null;
      const stops = rows.map((s) => ({
        station: s.station_name,
        ...(s.station_train_code ? { code: s.station_train_code } : {}),
        arr: s.arrive_time === '----' ? null : s.arrive_time,
        dep: s.start_time === '----' ? null : s.start_time,
      }));
      return stops.length ? { code: train.code, codes: train.codes || [train.code], trainNo: train.trainNo, stops, date: train.departDate } : null;
    } catch (e) {
      if (i === 5) throw e;
      // 网络层失败（fetch failed/超时/5xx）指数退避到 90 秒，500/800ms 急速重试撞不上恢复的出口
      const wait = /RATE/.test(e.message) ? backoff * (i + 1) : Math.min(3000 * 2.5 ** i, 90000);
      console.warn(`    ! ${e.message}，退避 ${wait}ms`);
      await sleep(wait);
    }
  }
}

async function main() {
  await fs.mkdir(SCHED, { recursive: true });
  const stations = JSON.parse(await fs.readFile(path.join(DATA, 'stations.json'), 'utf8'));
  const nameToCode = {};
  for (const [code, s] of Object.entries(stations)) if (!nameToCode[s.name]) nameToCode[s.name] = code;

  let index = JSON.parse(await fs.readFile(path.join(DATA, 'index.json'), 'utf8'));
  if (TYPE_FILTER) index = index.filter((t) => TYPE_FILTER.includes(t.code[0].toUpperCase()));

  // 整周并集中的列车不一定在同一天开。用各自实际出现的第一天查经停。
  const base=JSON.parse(await fs.readFile(path.join(DATA,'index-base.json'),'utf8'));
  for (const t of index) {
    t.departDate=DATE;
    if (process.argv[2] || !(base.days>=7)) delete t.next;
    if (!process.argv[2] && base.days>=7 && t.days?.length) {
      const b=base.baseDate;
      const dt=Date.UTC(+b.slice(0,4),+b.slice(4,6)-1,+b.slice(6,8)+t.days[0]);
      t.departDate=new Date(dt).toISOString().slice(0,10);
    }
  }
  const byNo=new Map(index.map(t=>[t.trainNo,t]));
  const changed=new Set();
  const clean=s=>String(s||'').replace(/\s/g,'');
  const matches=(row,stops)=>Array.isArray(stops) && stops.length>=2 &&
    (!row.stops || row.stops===stops.length) &&
    (!row.from || clean(row.from)===clean(stops[0].station)) &&
    (!row.to || clean(row.to)===clean(stops.at(-1).station));

  // 断点续传：抓到过时刻表的直接跳过；抓回来是空表的过一天再重试——
  // 空表多半是「那天这趟车不开」，换个日期它就有时刻表了，永久跳过会漏车。
  const done = new Set();
  const DAY = 864e5;
  for (const f of await fs.readdir(SCHED).catch(() => [])) {
    if (!f.endsWith('.json')) continue;
    const no=f.slice(0,-5);
    const row=byNo.get(no);
    if (!row) continue;
    const full = path.join(SCHED, f);
    const st = await fs.stat(full).catch(() => null);
    if (!st) continue;
    let isEmpty = false;
    let emptyDate = null;
    if (st.size < 500) {
      // 空结果文件很小，只对这种读内容
      const txt = await fs.readFile(full, 'utf8').catch(() => '');
      if (txt.includes('"empty":true')) {
        isEmpty = true;
        try {
          emptyDate = JSON.parse(txt).date || null;
        } catch {
          /* 老文件没记日期 */
        }
      }
    }
    // 增量也要复核命中的缓存，避免旧缓存覆盖刚更新的经停。
    if (!isEmpty && (base.days>=7 || row.stops)) {
      const schedule=JSON.parse(await fs.readFile(full,'utf8'));
      // 调图前的缓存即使站数相同也不能证明新图沿用旧时刻。
      if (base.baseDate>='20261228' && !(schedule.date>='2026-12-28')) continue;
      // 春运每天轮换复核约七分之一的近程缓存，覆盖站数未变但时刻调整的情况。
      if (base.rotate && row.departDate===base.baseDate.replace(/^(....)(..)(..)$/, '$1-$2-$3') &&
          [...no].reduce((h,c)=>(h*31+c.charCodeAt(0))%7,0)===new Date(row.departDate).getUTCDay()) {
        changed.add(no);
        continue;
      }
      if (!matches(row,schedule.stops) && !(row.next && matches({...row,...row.next},schedule.stops))) {
        changed.add(no);
        continue;
      }
    }
    if (isEmpty && row.next && emptyDate===row.departDate) {
      Object.assign(row,row.next);
      delete row.next;
    }
    // 空表只对「抓到它的那个日期」有效：换一天再试一次，车可能就开了。
    if (!isEmpty || emptyDate === row.departDate || (emptyDate === null && Date.now() - st.mtimeMs < DAY)) done.add(no);
  }
  const todo = index.filter((t) => !done.has(t.trainNo));
  console.log(`共 ${index.length} 趟，已完成 ${done.size}，待抓 ${todo.length}`);

  console.log('经停复核：',changed.size,'趟起终点或经停站数发生变化，重新查询');
  await initSession();
  let cursor = 0;
  let ok = 0;
  let empty = 0;
  let fail = 0;

  async function worker(id) {
    while (cursor < todo.length) {
      const t = todo[cursor++];
      const task = { ...t, fromCode: nameToCode[t.from] || '', toCode: nameToCode[t.to] || '' };
      try {
        let data = await getTimetable(task);
        const recheck=changed.has(t.trainNo);
        if (task.next && (!data || (recheck && !matches(task,data.stops)))) {
          Object.assign(task,task.next);
          await sleep(200);
          data=await getTimetable(task);
          if (matches(task,data?.stops)) console.log('换日核实',task.code,task.departDate);
        }
        if (recheck && !matches(task,data?.stops)) {
          console.warn('经停与索引不一致，保留原表', task.code, task.departDate);
          fail++;
        } else if (data) {
          await fs.writeFile(path.join(SCHED, t.trainNo + '.json'), JSON.stringify(data));
          ok++;
        } else {
          await fs.writeFile(path.join(SCHED, t.trainNo + '.json'), JSON.stringify({ empty: true, ...t, date: task.departDate }));
          empty++;
        }
      } catch (e) {
        fail++;
        console.warn(`    x ${t.code} ${e.message}`);
      }
      hits++;
      if (hits % 50 === 0) {
        const sec = (Date.now() - t0) / 1000;
        console.log(
          `    ${hits}/${todo.length}  ok=${ok} empty=${empty} fail=${fail}  ${(hits / sec).toFixed(1)}/s`
        );
      }
      await sleep(90 + Math.random() * 160);
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, (_, i) => worker(i)));
  console.log(`完成：ok=${ok} empty=${empty} fail=${fail}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
