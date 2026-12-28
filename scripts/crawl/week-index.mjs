// 周抓按北京时间确定一次日期，跨午夜、重试均沿用这一批的日期。
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {pathToFileURL} from 'node:url';
const DATA = path.resolve(import.meta.dirname, '../../data');
const day = 86400000;
export const weekDates = (start=Date.now()+8*3600000,count=7) => {
  if (!Number.isInteger(count) || count<7 || count>22) throw Error("需要连续 7 至 22 天");
  return Array.from({length:count},(_,i)=>new Date(start+i*day).toISOString().slice(0,10).replaceAll('-',''));
};
const iso = d=>d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6);

const morning='0 22 * * *', evening='0 10 * * *';
export function springDates(cron,now=Date.now(),pending=[]) {
  const horizon=weekDates(now+8*3600000,22);
  const end='20270206';
  if (horizon[0]<'20261229'||horizon[0]>end) return [];
  const offsets=cron===morning?[0,1,14,21]:cron===evening?[1,3,7]:[];
  const selected=new Set(offsets.map(i=>horizon[i]).filter(d=>d<=end));
  if (cron===evening) {
    const retry=pending.find(d=>d<=end && horizon.includes(d) && !selected.has(d));
    if (retry) selected.add(retry);
  }
  return [...selected].sort();
}
// 非连续清单必须保留相对日期偏移，未安排的日期不进入缺日队列。
export function targeted(dates,batches,partial=false) {
  if (!dates.length || dates.length>4 || dates.length!==batches.length ||
      dates.some((d,i)=>!/^\d{8}$/.test(d) || (i && d<=dates[i-1])) ||
      (!partial && batches.includes(null))) throw Error('春运采样日期无效或缺日');
  const start=Date.parse(iso(dates[0]));
  const span=Math.max(7,1+(Date.parse(iso(dates.at(-1)))-start)/day);
  const calendar=weekDates(start,span);
  if (!dates.every(d=>calendar.includes(d))) throw Error('春运日期越界');
  const rows=new Map(dates.map((d,i)=>[d,batches[i]]));
  return {...combine(calendar,calendar.map(d=>rows.get(d)??null),true),span};
}

export function combine(dates, batches,partial=false) {
  if (dates.length<7 || dates.length>22 || dates.length!==batches.length || !dates.every(d=>/^\d{8}$/.test(d)) ||
      weekDates(Date.parse(iso(dates[0])),dates.length).some((d,i)=>d!==dates[i])) throw Error('需要连续多日');
  const merged = new Map(), daily = new Map();
  const received=batches.filter(b=>b!==null);
  if (!received.length || (!partial && received.length!==dates.length)) throw Error('缺日或没有有效采样');
  const min = Math.max(8000, ...received.map(b=>b.rows.length*0.7));
  for (const [i,batch] of batches.entries()) {
    if (batch===null) continue; // 保持原日期偏移，不把缺失日记成停运
    const {date,rows}=batch;
    if (date!==dates[i] || !Array.isArray(rows) || rows.length<min)
      throw Error('周抓日期或数量异常 '+date+' '+rows.length);
    const ids = new Set();
    for (const row of rows) {
      const {trainNo:n,code,codes,from,to}=row;
      if (!n || ids.has(n) || !code || !Array.isArray(codes) || !codes.includes(code))
        throw Error('每日索引重复或损坏 '+date+' '+n);
      ids.add(n);
      const cur=merged.get(n);
      if (!cur) merged.set(n,{...row,days:[i]});
      else {
        if (cur.from!==from || cur.to!==to) throw Error('同一编号起终点变化 '+n+' '+date);
        cur.days.push(i);
        // 首个开行日可能处于调图过渡期，复核时用第二个实际开行日的日期和站数。
        if (cur.days.length===2) cur.next={departDate:iso(date),stops:row.stops,code,codes};
        // 同一天有共同号码才补别名，不能把日期间的改号硬拼成一组。
        if (codes.some(c=>cur.codes.includes(c))) cur.codes=[...new Set([...cur.codes,...codes])];
      }
    }
    daily.set(iso(date),[...ids]);
  }
  return {daily,index:[...merged.values()]};
}

// 只记录实际采集完成时间。缓存复用、重新打包和失败日都不能刷新时间。
export async function recordTimes(updates) {
  const file=path.join(DATA,'history','observed.json');
  const times=await fs.readFile(file,'utf8').then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return {};throw e;});
  for (const [date,stamp] of updates) {
    if (typeof stamp==='string' && Number.isFinite(Date.parse(stamp))) times[date]=stamp;
    else delete times[date];
  }
  await fs.writeFile(file,JSON.stringify(Object.fromEntries(Object.keys(times).sort().slice(-90).map(k=>[k,times[k]]))));
}

const pendingFile=path.join(DATA,'history','pending.json');
async function pendingDates() {
  const saved=await fs.readFile(pendingFile,'utf8').then(JSON.parse).catch(e=>{
    if (e.code==='ENOENT') return [];
    throw e;
  });
  const today=weekDates()[0];
  return saved.filter(d=>/^\d{8}$/.test(d) && d>=today);
}
export function updatePending(previous,dates,missing) {
  return [...new Set([...previous.filter(d=>!dates.includes(d)),...dates.filter(d=>missing.has(d))])];
}
// 每次日增量最多补一天，失败放队尾。补抓只刷新开行清单，不覆盖主任务的经停索引。
async function repair(folder) {
  const pending=await pendingDates();
  const date=pending.shift();
  if (!date) return;
  try {
    execFileSync(process.execPath,[fileURLToPath(new URL('./01-fetch-index.mjs',import.meta.url)),date],{
      env:{...process.env,WEEK_DIR:folder},stdio:'inherit',timeout:75*60*1000
    });
    const batch=JSON.parse(await fs.readFile(path.join(folder,date+'.json'),'utf8'));
    const dates=weekDates(Date.parse(iso(date)));
    const {daily}=combine(dates,dates.map(d=>d===date?batch:null),true);
    const target=path.join(DATA,'history','daily',iso(date)+'.json');
    const old=await fs.readFile(target,'utf8').then(JSON.parse).catch(e=>{if(e.code==='ENOENT')return [];throw e;});
    const ids=daily.get(iso(date));
    if (ids.length<old.length*0.7) throw Error('补抓数量低于历史样本的 70%');
    await fs.writeFile(target,JSON.stringify(ids));
    await recordTimes([[iso(date),batch.observedAt]]);
    console.log('补抓成功',date,ids.length);
  } catch(e) {
    pending.push(date);
    console.warn('::warning::'+date+' 补抓未完成，保留旧样本并排到队尾 '+e.message);
  }
  await fs.writeFile(pendingFile,JSON.stringify(pending));
}

async function save(folder,dates) {
  const partial=process.env.ALLOW_PARTIAL==='true';
  const missing=new Set();
  const batches=await Promise.all(dates.map(async d=>{
    if (!/^\d{8}$/.test(d)) throw Error('日期非法');
    let raw;
    try { raw=await fs.readFile(path.join(folder,d+'.json'),'utf8'); }
    catch(e) {
      if (!partial || e.code!=='ENOENT') throw e;
      missing.add(d);
      return null;
    }
    const batch=JSON.parse(raw);
    if (!batch) throw Error('损坏的采样 '+d);
    return batch;
  }));
  const cron=process.env.PLAN_CRON;
  const seasonal=cron===morning || cron===evening;
  const {daily,index,span}=seasonal?targeted(dates,batches,partial):combine(dates,batches,partial);
  if (missing.size) {
    const msg='本次通过 '+daily.size+'/'+dates.length+' 天，保留历史样本或留空的日期 '+[...missing].sort().join('、');
    console.warn('::warning::'+msg);
    if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,msg+'\n');
  }
  const history=path.join(DATA,'history','daily');
  await fs.mkdir(history,{recursive:true});
  const pending=updatePending(await pendingDates(),dates,missing);
  await fs.writeFile(pendingFile,JSON.stringify(pending));
  for (const [d,ids] of daily) {
    await fs.writeFile(path.join(history,d+'.json'),JSON.stringify(ids));
    console.log(d,ids.length,'趟');
  }
  await recordTimes(batches.filter(Boolean).map(b=>[iso(b.date),b.observedAt]));
  // 留下已通过整批校验的日期，后续不完整的日采样不能替换整周星期依据。
  if (!seasonal && dates.slice(0,7).every(d=>daily.has(iso(d))))
    await fs.writeFile(path.join(DATA,'history','weekly.json'),JSON.stringify(dates.slice(0,7).map(iso)));
  await fs.writeFile(path.join(DATA,'index.json'),JSON.stringify(index));
  // 周采样可用于星期；不把公开搜索结果当成完整的逐日售票数据。
  await fs.writeFile(path.join(DATA,'index-base.json'),JSON.stringify({
    baseDate:dates[0],days:span||dates.length,rotate:seasonal && cron===morning,complete:false,codeSchema:1
  }));
  console.log(daily.size+' 天共',index.length,'趟，非每日',index.filter(t=>t.days.length<daily.size).length,'趟');
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (process.argv[2]==='--dates') {
    const cron=process.env.PLAN_CRON;
    if (cron===morning || cron===evening) {
      console.log(JSON.stringify(springDates(cron,Date.now(),await pendingDates())));
    } else {
      const start=process.env.WEEK_START;
      if (start && (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(Date.parse(start)) ||
          new Date(start).toISOString().slice(0,10)!==start)) throw Error('起始日期无效');
      const days=weekDates(start?Date.parse(start):undefined,Number(process.env.WEEK_DAYS || 7));
      if (days[0]<'20261228' && days.at(-1)>='20261228') throw Error('请按调图日期分批采集');
      console.log(JSON.stringify(days));
    }
  }
  else if (process.argv[2]==='--repair') await repair(process.argv[3]);
  else await save(process.argv[2],JSON.parse(process.argv[3]));
}
