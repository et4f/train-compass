/* 车次罗盘 · 按乘车轮次和发车事件接续。分钟均相对旅客出发日零点。 */
(function (root) {
  'use strict';
  const DAY = 1440, MAX_ROUNDS = 4, MAX_WAIT = 360, HORIZON = 3 * DAY;
  const lm = m => ((m % DAY) + DAY) % DAY;
  const inRange = (t,[a,b]) => a <= b ? a <= t && t <= b : a <= t || t <= b;

  // m 按列车始发日记录。旅客可能在次日才换车，也可能登上昨天始发的车。
  function runsOn(t, si, depAbs, day) {
    if (!day || !t.m) return true;
    const offset = Math.floor(depAbs / DAY) - Math.floor(t.s[si][2] / DAY);
    return t.m.includes(((day - 1 + offset) % 7 + 7) % 7 + 1);
  }

  const pairKey=(a,b)=>a<b?a+'|'+b:b+'|'+a;
  function sourceFor(x,a,b) {
    if (a===b) return 'same';
    const key=pairKey(a,b);
    if (x?.manual?.[key]) return 'manual';
    if (x?.flags?.[a]==='suspect' || x?.flags?.[b]==='suspect' || x?.suspectPairs?.[key]) return 'suspect';
    if (x?.diff?.[a+'|'+b]!=null || x?.diff?.[b+'|'+a]!=null) return 'model';
    return 'missing';
  }

  function gapFor(x,a,b,same=0,diff=same) {
    if (!x) return a===b?same:diff;
    const src=sourceFor(x,a,b);
    if (a!==b && (x.policy==='same' || (x.policy==='checked' && (src==='missing'||src==='suspect')))) return Infinity;
    const base = src==='same' ? (x.same?.[a] ?? x.baseSame ?? 12)
      : src==='suspect' ? (x.suspectGap ?? 120)
      : (x.diff?.[a+'|'+b] ?? x.diff?.[b+'|'+a] ?? x.baseDiff ?? 60);
    return Math.max(0,base+(Number(x.buf)||0));
  }

  // 城市查询的集合包含全城站码，指定站只包含一个站码。禁止掉头回原点、已到终点再换车。
  function canTransfer(code,fromCodes,toCodes) {
    return !fromCodes.has(code) && !toCodes.has(code);
  }

  // 号码用于展示；内部编号用于识别同一趟车。没有区段依据时并列显示。
  const trainCodes = t => [t.c,...(t.a || [])];
  const boardingCode = (t,i) => t.bc?.[i] || (t.a?.length ? trainCodes(t).join('/') : t.c);
  const sameTrain = (a,b) => a === b || !!(a.n && a.n === b.n);
  function usedTrip(prev,train) {
    for (let p=prev;p;p=p.from) if (sameTrain(p.train,train)) return true;
    return false;
  }

  // 加权值只参与推荐，不修改发到时刻和换乘可行性。
  function costOfHop(x,a,b,arr,dep,slack) {
    const src=sourceFor(x,a,b);
    const tight=slack<=5?25:slack<15?10:0;
    let overnight=0;
    for (let t=Math.floor(arr/DAY)*DAY;t<=dep;t+=DAY) {
      overnight+=Math.max(0,Math.min(dep,t+360)-Math.max(arr,t));
    }
    return 15 + (a!==b?30:0) + tight + (overnight>=60?20:0)
      + (src==='suspect'?35:src==='missing'?20:0);
  }

  function journeyCost(legs,x) {
    let cost=legs[legs.length-1].arrAbs-legs[0].depAbs;
    for (let i=1;i<legs.length;i++) {
      const prev=legs[i-1], next=legs[i], a=prev.alightCode,b=next.boardCode;
      const slack=next.depAbs-prev.arrAbs-gapFor(x,a,b);
      cost+=costOfHop(x,a,b,prev.arrAbs,next.depAbs,slack);
    }
    return cost;
  }

  // 同一后续发车事件上，越晚出发总耗时越短。平局时优先少换站、余量大。
  function better(a,b) {
    return !b || a.start > b.start || (a.start === b.start &&
      (a.cross < b.cross || (a.cross === b.cross && a.slack > b.slack)));
  }
  function compare(a,b) {
    return (a.arr-a.start)-(b.arr-b.start) || a.cross-b.cross || b.slack-a.slack || a.arr-b.arr;
  }

  function rebuild(label) {
    const legs = [];
    for (let p=label; p; p=p.from) {
      const {trip,train,si,k,depAbs,arr} = p;
      legs.push({trip,train,si,k,depAbs,arrAbs:arr,boardCode:train.s[si][0],alightCode:train.s[k][0]});
    }
    legs.reverse();
    const {arr,start} = label;
    return {legs,arr,start,dur:arr-start,boardings:legs.length,transfers:legs.length-1,
      code:legs[legs.length-1].alightCode};
  }

  function createRouter(data, st = data.stations) {
    const trains = data.trains;
    const city = code => st[code]?.[1] || code;
    const stations = new Map(), byCity = new Map();
    // 站级发车表只排一次。相同城市的每个车站都可能提供不同的接续。
    for (let trip=0; trip<trains.length; trip++) {
      const s = trains[trip].s;
      for (let si=0; si<s.length-1; si++) {
        const [code,,d] = s[si];
        if (d == null) continue;
        if (!stations.has(code)) {
          stations.set(code, []);
          if (!byCity.has(city(code))) byCity.set(city(code), []);
          byCity.get(city(code)).push(code);
        }
        stations.get(code).push({trip,si,time:lm(d)});
      }
    }
    for (const events of stations.values()) events.sort((a,b)=>a.time-b.time);

    function search(fromCodes, toCodes, opt = {}) {
      const {types, day=0, depWin=[0,1439], arrWin=[0,1439], xfer} = opt;
      const rounds = Math.max(1,Math.min(MAX_ROUNDS, opt.rounds || MAX_ROUNDS));
      const limit = Math.min(HORIZON, opt.arrLimit ?? Infinity);
      const allow=code=>canTransfer(code,fromCodes,toCodes);
      const requested=opt.returnRounds ? new Set(opt.returnRounds) : null;
      const perRound = [], journeys = [], ladder = [];
      const target = new Int32Array(trains.length).fill(-1);
      for (let trip=0; trip<trains.length; trip++) {
        const s = trains[trip].s;
        for (let k=s.length-1; k>0; k--) {
          if (s[k][1] != null && toCodes.has(s[k][0])) { target[trip]=k; break; }
        }
      }
      // 最后一轮可在任何一个目标站下车，发车点必须早于最后一次目标停靠。
      const last = new Map();
      for (const [code,events] of stations) {
        const usable = events.filter(e=>e.si<target[e.trip]);
        if (usable.length) last.set(code,usable);
      }
      let bestSoFar = Infinity;
      for (let r=1; r<=rounds; r++) {
        const arrivals = new Map(), completed = [];
        perRound[r] = arrivals;
        const eventsAt = r===rounds ? last : stations;
        const boarded = new Map();

        // 按列车及其真实始发日分组。同一上车事件只扩展最短用时的可行前缀。
        function board(e, depAbs, from, cross=0, slack=Infinity) {
          const {trip,si} = e, train = trains[trip];
          if (types && !types.has(train.t)) return;
          if (!runsOn(train,si,depAbs,day)) return;
          const base = depAbs - train.s[si][2];
          const key = trip + trains.length * (base / DAY);
          let ride = boarded.get(key);
          if (!ride) {
            ride = {trip,train,base,at:[]};
            boarded.set(key,ride);
          }
          const old = ride.at[si];
          const start = from ? from.start : depAbs;
          if (old && old.start > start) return;
          const candidate = {from,si,depAbs,start,cross,slack};
          if (better(candidate,old)) ride.at[si]=candidate;
        }

        if (r===1) {
          for (const code of fromCodes) for (const e of eventsAt.get(code) || []) {
            if (inRange(e.time,depWin)) board(e,e.time,null);
          }
        } else {
          for (const [a,labels] of perRound[r-1]) {
            if (!allow(a)) continue;
            labels.sort((x,y)=>x.arr-y.arr);
            for (const b of byCity.get(city(a)) || []) {
              if (!allow(b)) continue;
              const events = eventsAt.get(b);
              if (!events) continue;
              const gap = gapFor(xfer,a,b,opt.minSame,opt.minDiff);
              if (gap > MAX_WAIT) continue;
              const begin = labels[0].arr + gap;
              const end = Math.min(limit,labels[labels.length-1].arr + MAX_WAIT);
              // 滑动窗口 [发车-360, 发车-gap]。队首是最晚出发的可行前缀。
              const q = [];
              let head=0, lo=0, hi=0;
              for (let base=Math.floor(begin/DAY)*DAY; base<=end; base+=DAY) {
                for (const e of events) {
                  const d = base+e.time;
                  if (d < begin) continue;
                  if (d > end) break;
                  while (hi<labels.length && labels[hi].arr<=d-gap) {
                    const item=labels[hi++];
                    while (q.length>head && better(item,q[q.length-1])) q.pop();
                    q.push(item);
                  }
                  while (lo<hi && labels[lo].arr<d-MAX_WAIT) lo++;
                  while (head<q.length && q[head].arr<d-MAX_WAIT) head++;
                  if (head===q.length) continue;
                  let prev=q[head];
                  // 最优前缀若与后车同一趟，回到完整的有效区间找替代。
                  if (usedTrip(prev,trains[e.trip])) {
                    prev=null;
                    for (let i=lo; i<hi; i++) {
                      const v=labels[i];
                      if (!usedTrip(v,trains[e.trip]) && better(v,prev)) prev=v;
                    }
                    if (!prev) continue;
                  }
                  board(e,d,prev,prev.cross+Number(a!==b),Math.min(prev.slack,d-prev.arr-gap));
                }
              }
            }
          }
        }

        // 同一班车从前往后只扫一遍。先允许下车，再处理本站上车。
        for (const {trip,train,base,at} of boarded.values()) {
          let p=null, passed=false;
          const s=train.s;
          for (let k=0; k<s.length; k++) {
            const [code,t] = s[k];
            if (p && t!=null) {
              const arr=base+t;
              if (arr>limit) break;
              const goal=toCodes.has(code) && inRange(lm(arr),arrWin);
              const onward=r<rounds && allow(code) && !passed;
              if ((goal || onward) && arr>p.depAbs) {
                const label={trip,train,k,arr,si:p.si,depAbs:p.depAbs,from:p.from,
                  start:p.start,cross:p.cross,slack:p.slack};
                if (goal && (!requested || requested.has(r))) completed.push(label);
                if (onward || goal) {
                  if (!arrivals.has(code)) arrivals.set(code,[]);
                  arrivals.get(code).push(label);
                }
              }
            }
            if (p && toCodes.has(code)) passed=true;
            if (at[k] && (passed || better(at[k],p))) { p=at[k]; passed=false; }
          }
        }
        // 展示上限不参与下一轮搜索。不同终点、车次组合只在展示时去重。
        if (!arrivals.size) break;
        if (!completed.length) continue;
        completed.sort(compare);
        const seen=new Set(), candidates=[];
        for (const l of completed) {
          const j=rebuild(l);
          const key=j.legs.map(g=>(g.train.n || g.trip)+'@'+g.depAbs).join('|');
          if (seen.has(key)) continue;
          if (!seen.size) {
            bestSoFar=Math.min(bestSoFar,j.dur);
            ladder.push({boardings:r,transfers:r-1,arr:j.arr,start:j.start,dur:j.dur,durAll:bestSoFar,journey:j});
          }
          seen.add(key);
          j.cost=journeyCost(j.legs,xfer);
          candidates.push(j);
        }
        // 同一个展示池保留最快和推荐候选。切换排序无需再跑搜索。
        const selected=new Set(candidates.slice(0,30));
        if (candidates.length>30) {
          for (const j of candidates.sort((a,b)=>a.cost-b.cost || a.dur-b.dur)) {
            selected.add(j);
            if (selected.size>=60) break;
          }
        }
        journeys.push(...[...selected].sort((a,b)=>a.dur-b.dur));
      }
      return {journeys,ladder,perRound};
    }
    return {search};
  }
  root.RS = {trainCodes,boardingCode,sameTrain,createRouter,MAX_ROUNDS,MAX_WAIT,runsOn,gapFor,sourceFor,canTransfer,costOfHop,journeyCost};
})(typeof window !== 'undefined' ? window : globalThis);

