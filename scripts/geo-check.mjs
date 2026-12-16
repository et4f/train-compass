// 本地快照处理器。只替换异站换乘表，不改原始坐标、车次、同站时间。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const dir = path.join(import.meta.dirname, '../data');
const read = f => JSON.parse(fs.readFileSync(path.join(dir, f),'utf8'));
const data = read('app.json'), geo = read('station-geo.json'), rules = read('transfer-rules.json');
const {stations:st, cities, trains, xfer:x} = data;
delete x.capped;
const cm = rules.cityModel, R = Math.PI/180;
const valid = p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
  && Math.abs(p[0])<=180 && Math.abs(p[1])<=90 && (p[0]!==0||p[1]!==0);
function km(p,q) {
  if (!valid(p)||!valid(q)) return null;
  const h=Math.sin((p[1]-q[1])*R/2)**2+Math.cos(p[1]*R)*Math.cos(q[1]*R)*Math.sin((p[0]-q[0])*R/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,h)));
}
const points=Object.fromEntries(Object.entries(st).map(([c,[n]])=>[c,geo[n]]));
const info = {};
for (const [code,[name,city]] of Object.entries(st)) {
  const center=km(points[code],data.geo[city]);
  const peers=cities[city].filter(b=>b!==code).map(b=>km(points[code],points[b])).filter(x=>x!=null).sort((a,b)=>a-b);
  const median=peers.length?peers[Math.floor(peers.length/2)]:null;
  info[code]={code,name,city,center,median,neighbors:new Set(),stops:0};
}
for (const {s} of trains) {
  for (let i=0;i<s.length;i++) {
    const [a,,d]=s[i];
    info[a].stops++;
    if (i===s.length-1 || d==null) continue;
    const [b,arr]=s[i+1], dist=km(points[a],points[b]);
    if (arr==null || arr<=d || dist==null || dist<40 || dist*60/(arr-d)<=550) continue;
    // 对异常区段只归因于明显偏离所属城市的端点，避免误伤整条线路。
    for (const [u,v] of [[a,b],[b,a]]) {
      if (info[u].center>60 && info[u].center>(info[v].center??0)+35) info[u].neighbors.add(v);
    }
  }
}
const flags={}, report=[];
for (const i of Object.values(info)) {
  const {code,center,median,neighbors}=i;
  const reasons=[];
  if (!valid(points[code])) reasons.push('缺少有效坐标');
  else {
    if (center>250 && (median>200 || neighbors.size)) reasons.push('远离城市且同城分布或相邻区间异常');
    if (center>60 && median>60 && neighbors.size>=2) reasons.push('至少两个相邻区间速度异常');
    if (center==null && median>500 && cities[i.city].length>=4) reasons.push('同城距离中位数异常');
  }
  if (!reasons.length) continue;
  flags[code]=valid(points[code])?'suspect':'missing';
  report.push({...i,neighbors:[...neighbors],status:flags[code],reasons});
}
const diff={},manual={},suspectPairs={}, stats={pairs:0,manual:0,model:0,missing:0,suspect:0,over500:0,modelAtCap:0};
const key=(a,b)=>a<b?a+'|'+b:b+'|'+a;
for (const [city,codes] of Object.entries(cities)) {
  for (let i=0;i<codes.length;i++) for (const b of codes.slice(i+1)) {
    const a=codes[i], n=st[a][0], m=st[b][0], dist=km(points[a],points[b]);
    const override=rules.pairs[n+'|'+m]??rules.pairs[m+'|'+n];
    let v;
    stats.pairs++;
    if (dist>500) stats.over500++;
    if (override!=null) {
      manual[key(a,b)]=true; v=override; stats.manual++;
    } else if (dist>500 || flags[a]==='suspect' || flags[b]==='suspect') {
      // 暂时隔离，使用单独的固定预留。不能将这类值显示为按距离算出的精确结果。
      if (dist>500) suspectPairs[key(a,b)]=true;
      stats.suspect++;
      continue;
    } else if (dist==null) { stats.missing++; continue; }
    else {
      const extra=cm.bigCities.includes(city)?cm.bigExtra:0;
      v=Math.min(cm.cap,Math.max(cm.floor,Math.round(cm.base+dist*cm.perKm+extra)));
      stats.model++;
      if (v===cm.cap) stats.modelAtCap++;
    }
    diff[a+'|'+b]=diff[b+'|'+a]=v;
  }
}
Object.assign(x,{diff,manual,flags,suspectPairs,suspectGap:120,modelCap:cm.cap});
const summary={...stats,missingStations:report.filter(i=>i.status==='missing').length,suspectStations:report.filter(i=>i.status==='suspect').length};
report.sort((a,b)=>b.stops-a.stops);
fs.writeFileSync(path.join(dir,'geo-audit.json'),JSON.stringify({summary,stations:report},null,2));
const bytes=Buffer.from(JSON.stringify(data));
fs.writeFileSync(path.join(dir,'app.json'),bytes);
fs.writeFileSync(path.join(dir,'app.json.gz'),zlib.gzipSync(bytes,{level:9}));
console.log(summary);

