// Node.js 24，无网络和外部依赖。运行 node scripts/test-transfers.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const data = JSON.parse(read('data/app.json'));
require('../search.js');
const RS = globalThis.RS;
const full=[0,1439], names=data.stations;
const main=read('app.js').split('boot().catch')[0];
const ui = new Function('window','data',main+`
  DATA = data; ST = data.stations; CITY = data.cities;
  CIX = buildCityIndex(DATA.trains); buildPlaces();
  state.types = new Set(DATA.trains.map(t=>t.t));
  return {state,place:resolvePlace,one:(a,b)=>findTransfers(resolvePlace(a),resolvePlace(b)),renderTrip,findDirect};
`)({RS},data);
const {state,place,one}=ui;
const all = r=>[...r.byCity.values()].flat();
const test = (label,fn)=>{fn();console.log('通过',label);};
test('指定上车站与三种缓冲档',()=>{
  for (const [a,b] of [['北京南','鹤壁东'],['北京西','鹤壁东'],['上海虹桥','杭州东']]) {
    for (const [buf,extra] of [['cautious',15],['normal',0],['rush',-5]]) {
      state.buf=buf;
      const r=one(a,b);
      assert.ok(r.list.length);
      for (const p of all(r)) {
        assert.ok(place(a).codes.has(p.t1.s[p.lg.si][0]));
        assert.ok(place(b).codes.has(p.t2.s[p.j][0]));
        const gap=RS.gapFor({...data.xfer,buf:extra},p.lg.arrCode,p.t2.s[p.k2][0]);
        assert.ok(p.wait>=gap && p.wait<=360);
        assert.equal(p.total,p.lg.arr-p.lg.dep1+p.wait+p.t2.s[p.j][1]-p.t2.s[p.k2][2]);
      }
    }
  }
  state.buf='normal';
});
test('允许首程直达车提前换快车',()=>{
  state.dep=[506,506];state.arr=[665,665];
  const p=all(one('北京西','鹤壁东')).find(p=>p.t1.c==='G655' && p.t2.c==='G1179');
  assert.equal(p.wait,19);
  assert.equal(p.total,159);
  assert.equal(all(one('北京西','鹤壁东')).length,1);
});
test('跨夜星期和列车自身跨日',()=>{
  state.dep=[1261,1261];state.arr=[888,888];
  for (const day of [4,5,7]) {
    state.day=day;
    assert.equal(all(one('北京西','石林西')).some(p=>p.t1.c==='G897'&&p.t2.c==='D3807'),day!==7);
  }
  const t={m:[7],s:[['X',null,1450]]};
  assert.equal(RS.runsOn(t,0,10,1),true);
  assert.equal(RS.runsOn(t,0,1450,7),true);
  assert.equal(RS.runsOn(t,0,1450,1),false);
  state.day=0;state.dep=full;state.arr=full;
});
const stops=Object.fromEntries(['A','X','X1','X2','Y','B'].map(c=>[c,[c,c[0]]]));
const train=(c,a,d,b,r)=>({c,t:'G',s:[[a,null,d],[b,r,null]]});
const mid=train('中','X',870,'Y',900),end=train('末','Y',930,'B',960);
const start=train('晚','A',780,'X',840);
const mini=(trains,extra={})=>RS.createRouter({trains},stops).search(new Set(['A']),new Set(['B']),
  {rounds:3,minSame:12,minDiff:60,...extra}).journeys.filter(j=>j.boardings===3);
test('360 分钟上限、早到失效、到达窗与车种',()=>{
  assert.equal(mini([train('早','A',480,'X',510),mid,end]).length,1);
  assert.equal(mini([train('早','A',480,'X',509),mid,end]).length,0);
  assert.equal(mini([train('早','A',480,'X',500),start,mid,end])[0].start,780);
  assert.equal(mini([start,mid,end,train('晚到','Y',950,'B',980)],{arrWin:[980,980]})[0].arr,980);
  assert.equal(mini([start,mid,end],{types:new Set(['D'])}).length,0);
  assert.equal(mini([start,mid,end],{arrLimit:959}).length,0);
});
test('首程多次停靠同城、异站回溯和余量',()=>{
  const multi={c:'A1',s:[['A',null,780],['X1',830,832],['X2',850,null]]};
  assert.equal(mini([multi,train('中','X2',870,'Y',900),end])[0].legs[0].alightCode,'X2');
  const first=train('A2','A',780,'X1',801);
  const list=[first,train('中','X2',870,'Y',900),end];
  const j=mini(list,{minDiff:53})[0];
  assert.equal(j.legs[0].alightCode,'X1');
  assert.equal(j.legs[1].boardCode,'X2');
  assert.equal(j.legs[1].depAbs-j.legs[0].arrAbs-53,16);
  assert.equal(mini(list,{minDiff:70}).length,0);
});
test('跨日换乘遇到星期限制和跨零点时间窗',()=>{
  const t=[train('夜','A',1420,'X',1455),{...train('中','X',30,'Y',90),m:[1]},train('末','Y',110,'B',140)];
  assert.equal(mini(t,{day:7,depWin:[1380,60],arrWin:[1380,180]})[0].dur,160);
  assert.equal(mini(t,{day:1}).length,0);
});

// 小图独立枚举每一段，不合并任何前缀，比较各轮最短用时。
function exhaustive(trains,opt) {
  const best=Array(5).fill(Infinity);
  const inWindow=(v,[a,b])=>a<=b?v>=a&&v<=b:v>=a||v<=b;
  function visit(code,time,start,r,used) {
    if (code==='B') {
      if (inWindow(time%1440,opt.arrWin)) best[r]=Math.min(best[r],time-start);
      return;
    }
    if (r===4 || (r && code==='A')) return;
    for (const t of trains) {
      if (used.includes(t)) continue;
      for (let i=0;i<t.s.length-1;i++) {
        const [a,,dep]=t.s[i];
        if (stops[code][1]!==stops[a][1]) continue;
        const d=r ? time+((dep-time)%1440+1440)%1440 : dep%1440;
        if (!r && !inWindow(d,opt.depWin)) continue;
        if (r && (d-time<(code===a?12:60)||d-time>360)) continue;
        const wd=((opt.day-1+(d-dep)/1440)%7+7)%7+1;
        if (t.m && !t.m.includes(wd)) continue;
        for (let k=i+1;k<t.s.length;k++) {
          const [b,arr]=t.s[k];
          if (d+arr-dep<=4320) visit(b,d+arr-dep,r?start:d,r+1,used.concat(t));
        }
      }
    }
  }
  visit('A',0,0,0,[]);
  return best;
}
test('固定种子的 200 张小图逐轮对照穷举',()=>{
  let seed=1729;
  const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed*n/4294967296);};
  const pairs=[['A','X1'],['A','X2'],['X1','Y'],['X2','Y'],['Y','B'],['Y','X2'],['X1','B'],['X2','B'],['A','Y']];
  let feasible=0;
  for (let index=0;index<200;index++) {
    const trains=[];
    const base=rand(2)?1240:360;
    for (const [a,b] of pairs) for(let n=0;n<3;n++) {
      const dep=(base+rand(640))%1440;
      const t=train(String(trains.length),a,dep,b,dep+5+rand(90));
      if (rand(4)===0) t.m=[1,3,5,7];
      trains.push(t);
    }
    trains.push({c:'经停',t:'G',s:[['A',null,base],['X1',base+30,base+35],['Y',base+75,base+78],['B',base+150,null]]});
    const opt={day:rand(7)+1,minSame:12,minDiff:60,depWin:index%3?full:[1260,180],arrWin:index%4?full:[800,100]};
    const expected=exhaustive(trains,opt);
    const found=RS.createRouter({trains},stops).search(new Set(['A']),new Set(['B']),opt);
    for (let r=1;r<=4;r++) {
      const best=Math.min(...found.journeys.filter(j=>j.boardings===r).map(j=>j.dur));
      if (best<Infinity) feasible++;
      assert.equal(best,expected[r],'图 '+index+' 第 '+r+' 轮');
    }
  }
  assert.ok(feasible>250);
  console.log('800 个轮次中有可行解',feasible);
});
const router=RS.createRouter(data);
test('真实快照六组线路逐段校验',()=>{
  const cases=Object.keys(JSON.parse(read('data/regress-baseline.json')));
  for(const key of cases){
    const [a,b]=key.split(' ')[0].split('→');
    const rounds=key.includes('3')?4:3;
    const A=place(a).codes,B=place(b).codes;
    const elapsed=[], repeats=process.argv.includes('--bench')?3:1;
    let list;
    for (let n=0;n<repeats;n++) {
      const t=performance.now();
      list=router.search(A,B,{rounds,xfer:data.xfer,types:state.types}).journeys.filter(j=>j.boardings>=3);
      elapsed.push(Math.round(performance.now()-t));
    }
    assert.ok(list.length);
    for (const j of list) {
      assert.ok(j.boardings<=rounds && A.has(j.legs[0].boardCode) && B.has(j.code));
      const card=ui.renderTrip({k:j.transfers,j});
      for (const [i,g] of j.legs.entries()) {
        assert.equal(g.boardCode,g.train.s[g.si][0]);
        assert.equal(g.alightCode,g.train.s[g.k][0]);
        assert.equal(g.arrAbs-g.depAbs,g.train.s[g.k][1]-g.train.s[g.si][2]);
        if (!i) continue;
        const p=j.legs[i-1], wait=g.depAbs-p.arrAbs;
        assert.notEqual(g.trip,p.trip);
        assert.equal(names[p.alightCode][1],names[g.boardCode][1]);
        const gap=RS.gapFor(data.xfer,p.alightCode,g.boardCode);
        assert.ok(wait>=gap && wait<=360);
        if (p.alightCode!==g.boardCode) assert.ok(card.includes(names[p.alightCode][0]+' ⇢ '+names[g.boardCode][0]));
      }
    }
    console.log(a,b,list.length,'条，最快',Math.min(...list.map(j=>j.dur)),'分，耗时 ms',elapsed);
  }
});


// 第二版。端点站码、地理质量与评分策略。
test('精确站名、同名城市、合法的市字结尾站名',()=>{
  for (const [code,[n]] of Object.entries(names)) {
    const exact=place(n+'站');
    assert.equal(exact.kind,'station');
    assert.deepEqual([...exact.codes],[code]);
  }
  for (const [city,codes] of Object.entries(data.cities)) {
    assert.deepEqual([...place(city).codes],codes);
  }
  assert.equal(place('上海市').codes.size,18);
  assert.deepEqual([...place(' 上 海 站 ').codes],['SHH']);
  assert.deepEqual([...place('北京站').codes],['BJP']);
  assert.equal(place('南平市').kind,'city');
  assert.deepEqual([...place('南平市站').codes],['NOS']);
  assert.equal(place('上站'),null);
  assert.equal(place('上海虹桥').name,place('上海虹桥站').name);
});
test('精确站名在直达、单换和多换中使用同一组站码',()=>{
  const a=place('杭州东'),b=place('上海站');
  const direct=ui.findDirect(a,b);
  assert.ok(direct.length);
  assert.ok(direct.every(p=>a.codes.has(p.t.s[p.i][0]) && b.codes.has(p.t.s[p.j][0])));
  state.dep=[368,368];state.arr=[457,457];
  const p=one('杭州东','上海站').list;
  assert.deepEqual(p.map(x=>[x.t1.c,x.t2.c,x.wait]),[['G900','G7358',11]]);
  assert.equal(one('杭州东','上海').total,0);
  const o={rounds:2,returnRounds:[2],xfer:data.xfer,depWin:state.dep,arrWin:state.arr};
  const same=router.search(a.codes,b.codes,o).journeys;
  assert.deepEqual(same.map(j=>j.legs.map(l=>l.train.c)),[['G900','G7358']]);
  assert.equal(router.search(a.codes,place('上海').codes,o).journeys.length,0);
  state.buf='cautious';
  assert.equal(one('杭州东','上海站').total,0);
  state.buf='normal';state.dep=full;state.arr=full;
});
test('始发和目的地均在市内接续，城市模式不在端点绕行',()=>{
  const st={A:['甲','甲城'],A1:['甲东','甲城'],B:['乙','乙城'],B1:['乙南','乙城']};
  const trains=[train('1','A',400,'A1',430),train('2','A1',445,'B1',600),train('3','B1',620,'B',660)];
  const rt=RS.createRouter({trains},st);
  const run=(a,b)=>rt.search(new Set(a),new Set(b),{rounds:3,returnRounds:[3],minSame:12,minDiff:60}).journeys;
  assert.deepEqual(run(['A'],['B']).map(j=>j.dur),[260]);
  assert.equal(run(['A','A1'],['B']).length,0);
  assert.equal(run(['A'],['B','B1']).length,0);
});
test('站对分类、异常隔离及手工优先级',()=>{
  const x=data.xfer;
  const code=n=>[...place(n+'站').codes][0];
  const a=code('先锋'),b=code('观沙岭');
  assert.equal(RS.sourceFor(x,a,b),'model');
  assert.ok(RS.gapFor(x,a,b)>0 && RS.gapFor(x,a,b)<=x.modelCap);
  // 隔离逻辑用构造数据验证：suspect 站对在 checked 策略下不可用
  const syn={...x,flags:{...x.flags,[a]:'suspect'}};
  assert.equal(RS.sourceFor(syn,a,b),'suspect');
  assert.equal(RS.gapFor(syn,a,b),x.suspectGap);
  assert.equal(RS.gapFor({...syn,policy:'checked'},a,b),Infinity);
  assert.equal(RS.gapFor({...x,policy:'checked'},a,a),x.same[a]);
  const c=code('北京朝阳'),e=code('北京西');
  assert.equal(RS.sourceFor(x,c,e),'manual');
  assert.equal(RS.gapFor({...x,policy:'checked'},c,e),90);
  assert.equal(RS.gapFor({...x,policy:'same'},c,e),Infinity);
  assert.equal(RS.gapFor({...x,buf:15},e,c),105);
  const counts={model:0,suspect:0,missing:0,manual:0};
  for(const codes of Object.values(data.cities)) for(const [i,u] of codes.entries()) for (const v of codes.slice(i+1)){
    const source=RS.sourceFor(x,u,v);
    counts[source]++;
    assert.equal(RS.sourceFor(x,v,u),source);
    assert.equal(RS.gapFor(x,u,v),RS.gapFor(x,v,u));
    if(source==='suspect'||source==='missing') {
      assert.equal(x.diff[u+'|'+v],undefined);
      assert.equal(RS.gapFor({...x,policy:'checked'},u,v),Infinity);
    }
  }
  const audit=JSON.parse(read('data/geo-audit.json')).summary;
  for(const [k,n] of Object.entries(counts)) assert.equal(n,audit[k]);
  assert.equal(Object.keys(x.suspectPairs).length,0);
  assert.equal(audit.over500,5);
  assert.equal(audit.suspectStations,0);
  assert.equal(audit.missingStations,0);
  assert.equal(audit.suspect,0);
  assert.equal(audit.missing,0);
  assert.ok(require('node:zlib').gunzipSync(fs.readFileSync(path.join(__dirname,'../data/app.json.gz'))).equals(Buffer.from(read('data/app.json'))));
});
test('同城换站按距离估算并支持跨站过滤',()=>{
  state.dep=[969,969];state.arr=[1204,1204];
  const r=one('长沙站','张家界西').list;
  assert.equal(r.length,1);
  const html=ui.renderTrip({k:1,p:r[0]});
  assert.match(html,/距离估算/);
  assert.doesNotMatch(html,/余量需核实|坐标存疑|待核实/);
  state.policy='checked';assert.equal(one('长沙站','张家界西').total,1);
  state.policy='same';assert.equal(one('长沙站','张家界西').total,0);
  state.policy='all';state.dep=full;state.arr=full;
});
test('综合推荐权重和实际用时分离',()=>{
  assert.equal(RS.costOfHop(null,'a','a',400,415,3),40);
  assert.equal(RS.costOfHop(null,'a','a',1420,1510,78),35);
  assert.equal(RS.costOfHop(null,'a','a',400,490,78),15);
  const r=one('北京南','鹤壁东');
  const preferred=[...r.list].sort((a,b)=>a.cost-b.cost)[0];
  assert.equal(r.list[0].total,233);assert.ok(r.list[0].cross);
  assert.equal(preferred.total,240);assert.equal(preferred.slack,11);assert.ok(!preferred.cross);
  assert.equal(preferred.cost,265);
});

