// n（train_no）标识一趟车，c 是首选的对外号码。a 只放其他号码，
// bc[i] 只记录在第 i 站上车的已知号码。末站不上车，缺失时绝不从 n 猜。
import { readFileSync } from 'node:fs';
const sections = JSON.parse(readFileSync(new URL('../data/section-codes.json', import.meta.url), 'utf8'));
const valid = c => typeof c === 'string' && /^[A-Z]*\d+$/.test(c);
const unique = list => [...new Set(list.filter(valid))];
const codes = t => [t.c, ...(t.a || [])];
const sameEnds = (a,b) => a.s[0][0] === b.s[0][0] && a.s.at(-1)[0] === b.s.at(-1)[0];
const sameRoute = (t, route) => route.length === t.s.length && route.every((s,i) => s === t.s[i][0]);

export function addIndexRow(bucket,r) {
  const {train_no:trainNo,station_train_code:code,from_station:from,to_station:to}=r;
  if (!trainNo || !valid(code)) return;
  const old=bucket.get(trainNo);
  if (!old) {
    bucket.set(trainNo,{trainNo,code,codes:[code],from,to,stops:Number(r.total_num)||0});
  } else if (old.from===from && old.to===to) {
    if (!old.codes.includes(code)) old.codes.push(code);
  } else {
    console.warn('内部编号起终点冲突，跳过不相符的号码',trainNo,code);
  }
}

// 从同日同起终点的原始索引恢复旧版丢失的号码，不跨日期拼凑别名。
export function historicalCodes(records) {
  const days = new Map(), result = new Map();
  for (const r of records) {
    if (!r.date) continue;
    if (!days.has(r.date)) days.set(r.date,new Map());
    addIndexRow(days.get(r.date),r);
  }
  for (const date of [...days.keys()].sort()) {
    for (const [n,t] of days.get(date)) if (t.codes.length>1) result.set(n,t);
  }
  return result;
}

export function scheduleRecord(s, n, stops) {
  const bc=s.stops.slice(0,-1).map(v=>valid(v.code)?v.code:null);
  const list=unique([bc[0],s.code,...(s.codes||[]),...bc]);
  if (!list.length) throw Error('缺少有效车次号 '+n);
  const [c,...a]=list;
  const t={n,c,t:c.replace(/\d/g,'')||'K',s:stops};
  if (a.length) t.a=a;
  if (bc.some(Boolean)) t.bc=bc;
  return t;
}

// 新时刻表优先，旧底稿只补缺。不同来源的同一趟车只保留一张完整时刻表。
export function consolidate(fresh,base,index,stationName) {
  const groups=new Map(), owners=new Map(), out=[];
  const incoming=new Map();
  for (const t of fresh) {
    if (!t.a?.length) continue;
    if (!incoming.has(t.n)) incoming.set(t.n,new Set());
    for (const c of t.a) incoming.get(t.n).add(c);
  }
  const previous=new Map();
  for (const t of base) previous.set(t.n,previous.has(t.n)?null:t);
  for (const t of [...fresh,...base]) {
    const old=groups.get(t.n);
    if (!old) groups.set(t.n,{...t});
    else if (sameEnds(old,t)) {
      old.a=unique([...codes(old),...codes(t)]).filter(c=>c!==old.c);
      if (t.bc && sameRoute(old,t.s.map(s=>s[0]))) old.bc=t.bc.map((v,i)=>old.bc?.[i]||v);
    }
  }
  // 新快照的主号优先于旧底稿。别名绝不抢另一趟车的主号。
  for (const t of groups.values()) {
    if (!valid(t.c) || !t.n) throw Error('无效车次 '+t.n+' '+t.c);
    // 相同对外号码有时对应不同日期的独立时刻表。优先沿用各自已确认的号码。
    const before=previous.get(t.n);
    if (before && sameEnds(before,t) && codes(t).includes(before.c) && before.c!==t.c) {
      t.a=unique(codes(t)).filter(c=>c!==before.c);
      t.c=before.c;
    }
    if (owners.has(t.c)) {
      const spare=t.a?.find(c=>!owners.has(c));
      if (!spare) continue;
      t.c=spare;
    }
    owners.set(t.c,t.n);
    out.push(t);
  }
  const claims=new Map(), indexed=new Map();
  const clean=s=>String(s||'').replace(/\s/g,'');
  for (const t of out) {
    const idx=index.get(t.n);
    const tag=sections[t.n];
    const names=codes(t);
    if (idx && clean(idx.from)===clean(stationName(t.s[0][0])) &&
        clean(idx.to)===clean(stationName(t.s.at(-1)[0])) &&
        idx.codes?.some(c=>names.includes(c))) {
      names.push(...idx.codes);
      indexed.set(t.n,idx.codes);
    }
    if (tag && sameRoute(t,tag.stations) && tag.departures.some(c=>names.includes(c))) {
      // 12306 常常只在首站给出号码，不能把这个号码顺延到每一个站。
      t.bc=tag.departures.map((v,i)=>t.bc?.[i]||v);
    }
    t.a=unique([...names,...(t.bc||[])]).filter(c=>c!==t.c && !owners.has(c));
    for (const c of t.a) {
      if (!claims.has(c)) claims.set(c,[]);
      claims.get(c).push(t);
    }
  }
  // 旧快照已合并改号车，下一轮又会读到两份原始时刻表。别在去重前把共有别名删光。
  const aliases=new Map();
  for (const [c,list] of claims) {
    const first=list[0];
    if (list.length===1) { aliases.set(c,first); continue; }
    // 与 03-build 去重保持一致。时刻和开行日都相同，号码最终只需保留一份。
    const key=t=>JSON.stringify([t.s,t.m,t.d]);
    const signature=key(first);
    if (list.every(t=>key(t)===signature)) {
      aliases.set(c,list.find(t=>t.bc?.includes(c)) || first);
      continue;
    }
    // 改号后时刻或开行日可能分开。仅当站序相同且其他记录只从底稿继承该号，
    // 才交给当期索引唯一确认的记录。异线、多个现行来源仍按冲突处理。
    const live=list.filter(t=>indexed.get(t.n)?.includes(c));
    if (live.length!==1) continue;
    const route=live[0].s.map(st=>st[0]);
    const inherited=t=>previous.get(t.n)?.a?.includes(c) && !incoming.get(t.n)?.has(c) && !t.bc?.includes(c);
    if (list.every(t=>t===live[0] || (sameRoute(t,route) && inherited(t)))) aliases.set(c,live[0]);
  }
  for (const t of out) {
    const names=[t.c,...t.a.filter(c=>aliases.get(c)===t)];
    if (t.bc) t.bc=t.bc.map(c=>names.includes(c)?c:null);
    if (t.bc?.[0]) t.c=t.bc[0];
    t.t=t.c.replace(/\d/g,'')||'K';
    t.a=names.filter(c=>c!==t.c).sort();
    if (!t.a.length) delete t.a;
    if (!t.a || !t.bc?.some(Boolean)) delete t.bc;
  }
  return out;
}

export function audit(trains) {
  const numbers=new Set(), names=new Set();
  let multiple=0, known=0;
  for (const t of trains) {
    if (!t.n || numbers.has(t.n)) throw Error('内部编号重复或为空 '+t.n);
    numbers.add(t.n);
    const list=codes(t);
    for (const c of list) {
      if (!valid(c) || names.has(c)) throw Error('车次号重复或非法 '+c);
      names.add(c);
    }
    if (t.a?.length) multiple++;
    if (t.bc) {
      if (t.bc.length!==t.s.length-1 || t.bc.some(c=>c!==null&&!list.includes(c))) throw Error('分段号码无效 '+t.n);
      if (t.bc.every(Boolean)) known++;
    }
    const rule=sections[t.n];
    if (rule && sameRoute(t,rule.stations) && rule.departures.some((c,i)=>t.bc?.[i]!==c)) {
      throw Error('已核对的区段号码丢失或变化，请复核 '+t.n);
    }
  }
  return {services:numbers.size,codes:names.size,aliases:names.size-numbers.size,multiple,known};
}
