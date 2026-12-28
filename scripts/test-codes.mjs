import assert from 'node:assert/strict';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {addIndexRow,consolidate,scheduleRecord,audit,historicalCodes} from './train-codes.mjs';
import '../search.js';
const RS=globalThis.RS;
const read=(p)=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const current=JSON.parse(read('data/app.json'));
// D941 固定案例使用它实际所属的旧图。两张图都独立验证所有号码。
const data=current.previous || current;
if(current.previous) {
  assert.equal(current.meta.effectiveFrom,'2026-12-28');
  assert.ok(data.meta.window.to<current.meta.effectiveFrom && current.meta.window.from>=current.meta.effectiveFrom);
  assert.ok(!data.previous);
  assert.deepEqual(audit(current.trains),current.meta.trainCodes);
  assert.equal(current.trains.length,current.meta.trainCount);
  const route=(d,c)=>{const t=d.trains.find(t=>[t.c,...t.a||[]].includes(c));return t && [d.stations[t.s[0][0]][0],d.stations[t.s.at(-1)[0]][0]]};
  assert.deepEqual(route(data,'C1151'),['沈阳','赤峰']);
  if(current.meta.window.from==='2026-12-28')assert.deepEqual(route(current,'C1151'),['佛山','深圳']);
  console.log('通过 独立运行图及 C1151 跨线复用核查',current.meta.trainCodes);
}
const stats=audit(data.trains);
assert.deepEqual(stats,data.meta.trainCodes);
assert.equal(stats.services,data.meta.trainCount);
assert.ok(stats.aliases>0,'所有变号消失');
console.log('数据核查',stats);
if(process.argv.includes('--audit-only')) process.exit(0);

assert.ok(gunzipSync(fs.readFileSync(new URL('../data/app.json.gz',import.meta.url))).equals(Buffer.from(read('data/app.json'))),'请重新生成 app.json.gz');
const load=new Function('window','data',read('app.js').split('boot().catch')[0]+`
  DATA=data; ST=data.stations; CITY=data.cities;
  CIX=buildCityIndex(DATA.trains); buildPlaces();
  state.types=new Set(DATA.trains.map(t=>t.t));
  return {state,snapshotInfo,applySamples,observedNote,lookup:trainIndexOf(),one:(a,b)=>findTransfers(resolvePlace(a),resolvePlace(b)),
    direct:(a,b)=>findDirect(resolvePlace(a),resolvePlace(b)),renderTrip};
`);
const ui=load({RS},data);
const dates=Array.from({length:22},(_,i)=>new Date(Date.UTC(2026,11,28+i)).toISOString().slice(0,10));
const example=()=>({meta:{},trains:[{n:'early'},{n:'late'},{n:'all',m:[1]},{n:'unknown',m:[2]}],
  samples:{dates,masks:{early:1,late:(1<<21)|(1<<20),unknown:0}}});
for(const i of [0,21]) {
  const pack=example();
  ui.applySamples(pack,dates[i]);
  assert.deepEqual(pack.trains,[i?{n:'late',m:[1,7]}:{n:'early',m:[1]},{n:'all'},{n:'unknown',m:[2]}]);
  assert.equal(pack.meta.window.to,'2027-01-18');
}
const sparse=example();
sparse.samples.dates=dates.filter((_,i)=>i!==6 && i!==7);
sparse.samples.masks.late=1<<19;
ui.applySamples(sparse,dates[21]);
assert.deepEqual(sparse.trains[0],{n:'late',m:[1]});
assert.equal(ui.snapshotInfo(sparse.meta,Date.parse('2027-01-04')).range,'2026/12/28–01/02、01/05–01/18');
assert.match(ui.snapshotInfo(sparse.meta,Date.parse('2027-01-04')).warning,/暂无采样/);
const sampleTime={observed:{'2027-02-06':'2027-01-22T23:00:00Z'}};
assert.match(ui.observedNote(sampleTime,'2027-02-06',Date.parse('2027-01-23')),/01\/23 07:00/);
assert.match(ui.observedNote(sampleTime,'2027-02-06',Date.parse('2027-01-26')),/超过两天/);
assert.equal(ui.observedNote(sampleTime,'2027-02-05'),'');
const snapshot={generated:'2026-12-26T18:03:40Z',window:{from:'2026-12-21',to:'2026-12-27'}};
const lastDay=ui.snapshotInfo(snapshot,Date.parse('2026-12-27T15:59:59Z'));
assert.equal(lastDay.short,'12/27 02:03');
assert.equal(lastDay.range,'12/21–12/27');
assert.equal(lastDay.warning,'');
assert.match(ui.snapshotInfo(snapshot,Date.parse('2026-12-27T16:00:00Z')).warning,/截至/);
assert.equal(ui.snapshotInfo({},0).short,'');
assert.equal(ui.snapshotInfo({window:{from:'2026-12-28',to:'2027-01-03'}},Date.parse('2027-01-01')).range,'2026/12/28–01/03');
console.log('通过 更新时间、北京时间跨日、过期提醒与跨年样本');
assert.equal(ui.lookup.size,stats.codes);
for(const t of data.trains)for(const c of RS.trainCodes(t))assert.equal(ui.lookup.get(c),t);
const train=ui.lookup.get('D941');
assert.equal(train,ui.lookup.get('D944'));
assert.equal(ui.lookup.get('D942'),ui.lookup.get('D943'));
assert.equal(RS.boardingCode(ui.lookup.get('D943'),2),'D943');
assert.equal(RS.boardingCode(ui.lookup.get('D943'),3),'D942');
for(const [i,expect] of [[0,'D941'],[2,'D941'],[4,'D944'],[5,'D941']])assert.equal(RS.boardingCode(train,i),expect);
ui.state.day=5;
const found=ui.direct('宁波站','广州南').filter(o=>o.t.n===train.n);
assert.equal(found.length,1);
assert.deepEqual([found[0].dep,found[0].arr,found[0].dur],[1313,1853,540]);
assert.match(ui.renderTrip({k:0,o:found[0]}),/data-train="D941">D941</);
ui.state.day=6;
const shen=ui.direct('深圳北','广州南').find(o=>o.t===train);
assert.ok(shen);
assert.match(ui.renderTrip({k:0,o:shen}),/data-train="D944">D944</);
ui.state.day=0;
const raw=ui.one('宁波站','珠海站');
for(const v of raw.byCity.values())for(const p of v)assert.notEqual(p.t1.n,p.t2.n);
console.log('通过 车次索引、变号、跨夜直达和上车站显示');

const row={date:'20261225',from_station:'甲',to_station:'丙',train_no:'N'};
const idx=new Map();
for(const c of ['D944','D941','D944'])addIndexRow(idx,{...row,station_train_code:c});
assert.deepEqual(idx.get('N').codes,['D944','D941']);
assert.equal(historicalCodes([{...row,station_train_code:'D944'},{...row,date:'20261226',station_train_code:'D941'}]).size,0);
const s=[['A',null,60],['B',100,125],['C',180,null]];
const cache={n:'N',c:'D944',t:'D',s};
const stationName=c=>({A:'甲',B:'乙',C:'丙'})[c];
const merge=(fresh,base)=>consolidate(fresh,base,idx,stationName);
const legacy=merge([cache],[]);
assert.equal(RS.boardingCode(legacy[0],1),'D944/D941');
const parsed=scheduleRecord({code:'D944',stops:[{code:'D941'},{},{}]},'N',s);
const fresh=merge([parsed,cache],legacy);
assert.equal(fresh.length,1);
assert.equal(RS.boardingCode(fresh[0],0),'D941');
assert.equal(RS.boardingCode(fresh[0],1),'D941/D944');
assert.deepEqual(consolidate([],fresh,new Map(),stationName),fresh);
assert.equal(merge([{...cache,s:[s[0],s[1]]}],[])[0].a,undefined);
assert.equal(merge([cache,{...cache,n:'X',c:'D941'}],[])[0].a,undefined);
assert.throws(()=>audit([cache,cache]));
assert.throws(()=>audit([cache,{...cache,n:'X'}]));
assert.throws(()=>audit([{...cache,bc:['D940','D944']}]));
console.log('通过 同日索引、历史缓存、底稿重建、未知区段、端点变更和冲突隔离');

// 复现已合并的 T228 再次与 N228 同时进入增量构建，双方都带 N225。
const oldT={n:'030000T22805',c:'T228',t:'T',a:['N228','N225'],s};
const newN={n:'030000N22800',c:'N228',t:'N',s};
const daily=new Map([[newN.n,{from:'甲',to:'丙',codes:['N228','N225']}]]);
const rebuild=(arr,base=[oldT])=>consolidate(arr,base,daily,stationName);
for(const arr of [[newN,oldT],[oldT,newN],[newN]]) {
  const rows=rebuild(arr);
  assert.equal(audit(rows).codes,3);
  assert.equal(rows.filter(t=>t.a?.includes('N225')).length,1);
}
assert.equal(rebuild([{...newN,m:[1]},oldT]).some(t=>t.a?.includes('N225')),false);
const split=rebuild([{...newN,m:[1]}]);
assert.equal(split.length,2);
assert.deepEqual(split.find(t=>t.n===newN.n).a,['N225']);
assert.equal(rebuild([newN,{...oldT,s:[s[0],s[2]]}]).some(t=>t.a?.includes('N225')),false);
assert.equal(rebuild([newN,{...newN,n:'X',c:'T1',a:['N225'],m:[1]}],[]).some(t=>t.a?.includes('N225')),false);
console.log('通过 改号列车重复构建、开行日分离和异线冲突隔离');

const synthetic={stations:{A:['甲','甲'],B:['乙','乙'],C:['丙','丙'],D:['丁','丁']},
  cities:{甲:['A'],乙:['B'],丙:['C'],丁:['D']},trains:[
    {...cache,s:s.slice(0,2)},
    {...cache,c:'D941',s:s.slice(1)},
    {n:'M',c:'G22',t:'G',s:[['C',null,200],['D',240,null]]}
  ],xfer:{baseSame:12,baseDiff:60}};
const run=()=>RS.createRouter(synthetic).search(new Set(['A']),new Set(['D']),{rounds:3,minSame:12}).journeys;
assert.equal(load({RS},synthetic).one('甲','丙').total,0);
assert.equal(run().length,0);
synthetic.trains[1].n='N2';
synthetic.trains[1].a=['D942'];
synthetic.trains[1].bc=['D942'];
const alt=load({RS},synthetic),one=alt.one('甲','丙').list;
assert.equal(one.length,1);
assert.match(alt.renderTrip({k:1,p:one[0]}),/data-train="D942">D942</);
const multi=run();
assert.equal(multi.length,1);
assert.match(alt.renderTrip({k:2,j:multi[0]}),/data-train="D942">D942</);
console.log('通过 同车禁止自换乘、不同车正常接续、单换和多换按各段上车站展示');
