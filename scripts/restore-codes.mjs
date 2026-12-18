// 对已经发布的 app.json 只修复号码，不改生成时间、开行窗口、票价和换乘规则。
// 旧原始索引位于 data/idx，修复后的别名随 data/app.json 进入后续构建。
import fs from 'node:fs';
import {historicalCodes,consolidate,audit} from './train-codes.mjs';
const root=new URL('../data/',import.meta.url);
const read=f=>JSON.parse(fs.readFileSync(new URL(f,root),'utf8'));
const d=read('app.json');
const idx=historicalCodes(fs.readdirSync(new URL('idx/',root)).filter(f=>f.endsWith('.json'))
  .flatMap(f=>read('idx/'+f).records||[]));
if (!idx.size) throw Error('缺少同日多号的历史记录');
const old=new Set(d.trains.flatMap(t=>[t.c,...(t.a||[])]));
// 仅用于 fc8d848 中已有两套时刻的三组历史数据，值表示选用哪条原始记录的完整时刻。
const pick={'54000C376400':'C3764','6j0000D91700':'D916','77000G322802':'G3228'};
const preferred=d.trains.filter(t=>pick[t.n]===t.c);
const trains=consolidate(preferred,d.trains,idx,s=>d.stations[s]?.[0]);
trains.sort((a,b)=>a.n.localeCompare(b.n));
const stats=audit(trains);
const after=new Set(trains.flatMap(t=>[t.c,...(t.a||[])]));
if ([...old].some(c=>!after.has(c))) throw Error('丢失旧号码，拒绝写入');
console.log(stats);
const byType={};
for (const t of trains) byType[t.t]=(byType[t.t]||0)+1;
d.trains=trains;
Object.assign(d.meta,{trainCount:trains.length,byType,trainCodes:stats});
fs.writeFileSync(new URL('app.json',root),JSON.stringify(d));
