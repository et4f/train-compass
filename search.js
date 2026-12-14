/* 车次罗盘 · 路径搜索核（标签式，按乘车轮次推进）
 *
 * 规则对齐 Pareto-RAPTOR 的轮次定义：
 *   第 0 轮 = 站在起点，还没上车
 *   第 k 轮 = 已经坐了 k 趟车，实际换乘 k-1 次
 *   同一趟车中途继续坐不增加轮次
 *
 * 每个车站保留若干个「到达标签」。同一车站里，若 A.到达 ≤ B.到达 且 A.乘车次数 ≤ B.乘车次数，
 * 则 A 支配 B。但我们额外保留 K 个标签而不是 1 个，因为产品上有「到达时间窗」这个约束：
 * 最早到达若落在窗外，次早的可能才在窗内。
 */
(function (root) {
  const MAX_ROUNDS = 4;      // 最多坐 4 趟车（换乘 3 次）
  const LABELS_PER_STOP = 8; // 每站每轮保留的标签数（最早到达 3 + 总时长最短 3）
  const MAX_WAIT = 360;     // 单次候车上限 18 小时，超过不算接续
  const HORIZON = 3 * 1440;  // 从出发日 0 点起最多看 3 天

  const lm = (min) => (min % 1440 + 1440) % 1440;

  /**
   * 换乘接续最少留多少分钟。
   * xfer = { baseSame, baseDiff, same:{站码:分钟}, diff:{"A|B":分钟}, buf }
   * buf 是用户选的缓冲档位（保守 +15 / 标准 0 / 赶时间 -5）。
   * 表里没有的站退回 base，没给表就退回旧的 minSame / minDiff。
   */
  function gapFor(xfer, arrCode, depCode, fallbackSame, fallbackDiff) {
    if (!xfer) return arrCode === depCode ? fallbackSame || 0 : fallbackDiff || 0;
    const buf = Number(xfer.buf) || 0;
    if (arrCode === depCode) {
      const v = (xfer.same && xfer.same[arrCode]) || xfer.baseSame || 12;
      return Math.max(0, v + buf);
    }
    const k = arrCode + '|' + depCode;
    const v =
      (xfer.diff && (xfer.diff[k] != null ? xfer.diff[k] : xfer.diff[depCode + '|' + arrCode])) ||
      xfer.baseDiff ||
      60;
    return Math.max(0, v + buf);
  }

  /** 表里最短的一档（含缓冲），给「最早可发车时刻」做下界，别漏掉 10 分钟那种接续 */
  function gapFloor(xfer, fallbackSame, fallbackDiff) {
    if (!xfer) return Math.max(0, Math.min(fallbackSame || 0, fallbackDiff || 0));
    const buf = Number(xfer.buf) || 0;
    let m = Infinity;
    for (const k in xfer.same || {}) m = Math.min(m, xfer.same[k]);
    for (const k in xfer.diff || {}) m = Math.min(m, xfer.diff[k]);
    if (!Number.isFinite(m)) m = xfer.baseSame || 12;
    return Math.max(0, m + buf);
  }

  function createRouter(DATA, ST, CIX) {
    const trains = DATA.trains;
    const N = trains.length;

    // ---- 每站发车事件，按「当天时刻」排序 ----
    const byStation = new Map();        // 站码 -> [{ti, si, t}]  t = 当天发车分钟
    for (let ti = 0; ti < N; ti++) {
      const s = trains[ti].s;
      for (let si = 0; si < s.length; si++) {
        const d = s[si][2];
        if (d == null) continue;
        const code = s[si][0];
        let arr = byStation.get(code);
        if (!arr) byStation.set(code, (arr = []));
        arr.push({ ti, si, t: lm(d) });
      }
    }
    for (const arr of byStation.values()) arr.sort((a, b) => a.t - b.t);

    // 城市级发车索引：一趟车在一个城市只算一次，换站时多留 minDiff
    const cityDep = new Map();
    for (let ti = 0; ti < N; ti++) {
      const s2 = trains[ti].s;
      for (let si = 0; si < s2.length; si++) {
        if (s2[si][2] == null) continue;
        const inf = ST[s2[si][0]];
        if (!inf) continue;
        let a = cityDep.get(inf[1]);
        if (!a) cityDep.set(inf[1], (a = []));
        a.push({ ti, si, t: lm(s2[si][2]), code: s2[si][0] });
      }
    }
    for (const a of cityDep.values()) a.sort((x, y) => x.t - y.t);

    function eachCityDeparture(city, minAbs, cb) {
      const arr = cityDep.get(city);
      if (!arr || !arr.length) return;
      const base = Math.floor(minAbs / 1440) * 1440;
      const target = minAbs - base;
      let lo = 0, hi = arr.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m].t < target) lo = m + 1; else hi = m; }
      for (let i = 0; i < arr.length; i++) {
        const idx = lo + i;
        const e = arr[idx % arr.length];
        const abs = base + e.t + (idx >= arr.length ? 1440 : 0);
        if (abs > HORIZON) break;
        if (cb(e, abs) === false) break;
      }
    }



    // ---- 每趟车到终点集的首个停靠（用于直达与终点判定） ----
    function destIndex(toSet) {
      const toJ = new Int32Array(N).fill(-1);
      const toA = new Int32Array(N);
      for (let ti = 0; ti < N; ti++) {
        const s = trains[ti].s;
        for (let j = 0; j < s.length; j++) {
          if (s[j][1] != null && toSet.has(s[j][0])) { toJ[ti] = j; toA[ti] = s[j][1]; break; }
        }
      }
      return { toJ, toA };
    }

    /** 在站 code 上，从最早可行时刻 minAbs 开始遍历发车事件（按当天时刻环形一遍） */
    function eachDeparture(code, minAbs, cb) {
      const arr = byStation.get(code);
      if (!arr || !arr.length) return;
      const base = Math.floor(minAbs / 1440) * 1440;
      const target = minAbs - base;
      let lo = 0, hi = arr.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m].t < target) lo = m + 1; else hi = m; }
      for (let i = 0; i < arr.length; i++) {
        const e = arr[(lo + i) % arr.length];
        const abs = base + e.t + (lo + i >= arr.length ? 1440 : 0);
        if (abs > HORIZON) break;
        if (cb(e, abs) === false) break;
      }
    }

    /**
     * 核心搜索
     * @param {Set<string>} fromCodes 起点站码集合
     * @param {Set<string>} toCodes   终点站码集合
     * @param {object} opt { depWin, arrWin, types, day, minSame, minDiff, arrLimit }
     * @returns {{ ladder, journeys, perRound }}
     */
    function search(fromCodes, toCodes, opt) {
      const types = opt.types || null;
      const day = opt.day || 0;
      const depWin = opt.depWin || [0, 1439];
      const { toJ, toA } = destIndex(toCodes);

      // labels: 站码 -> [{arr, boardings, prev}]，prev = {code, trip, si, k, depAbs, arrAbs}
      const perRound = []; // perRound[r] = Map(站码 -> [labels])

      // 换乘接续的最短间隔：站级表（opt.xfer）优先，没给就退回旧的固定值。
      const minSame = Number.isFinite(opt.minSame) ? opt.minSame : 0;
      const minDiff = Number.isFinite(opt.minDiff) ? opt.minDiff : minSame;
      const xfer = opt.xfer || null;
      const floorGap = gapFloor(xfer, minSame, minDiff);

      // 到达时刻上限（绝对分钟）。opt.arrLimit 是额外的收紧条件，
      // 无论给不给，最终都不会超过 HORIZON（3 天）。
      const arrLimit = Number.isFinite(opt.arrLimit)
        ? Math.min(opt.arrLimit, HORIZON)
        : HORIZON;

      const push = (code, label, bucket) => {
        if (label.arr > arrLimit) return false;
        let arr = bucket.get(code);
        if (!arr) bucket.set(code, (arr = []));
        for (const old of arr) {
          if (old.arr <= label.arr && old.boardings <= label.boardings && (old.arr - old.start) <= (label.arr - label.start)) return false;
        }
        arr.push(label);
        arr.sort((a, b) => a.arr - b.arr);
        // 混合保留：最早的 3 个 + 总时长最短的 3 个，去重后不超过 LABELS_PER_STOP
        const keepSet = new Set();
        for (let i = 0; i < arr.length && keepSet.size < 4; i++) keepSet.add(arr[i]);
        const byStart = [...arr].sort((a, b) => b.start - a.start);
        for (let i = 0; i < byStart.length && keepSet.size < LABELS_PER_STOP; i++) keepSet.add(byStart[i]);
        const next = arr.filter((x) => keepSet.has(x));
        bucket.set(code, next);
        return next.includes(label);
      };

      // 同城异站换乘不用额外扩散：cityDep 已经把该城市所有车站的发车
      // 事件收在一起，换到同城别的站时按 opt.minDiff 扣时间即可
      // （见下面 needGap 的判断），所以不需要 spreadCities。

      // 开行日按「上车日」算：始发日 + 该站累计天数，再折算回星期
      const boardingDay = (minAbs) => {
        const off = Math.floor((minAbs || 0) / 1440);
        return (((day - 1 - off) % 7) + 7) % 7 + 1;
      };
      const okTrip = (t, boardMin) => {
        if (types && !types.has(t.t)) return false;
        if (!day || !t.m) return true;
        return t.m.includes(boardMin == null ? day : boardingDay(boardMin));
      };

      // ---- 第 1 轮：从起点站上车 ----
      const r1 = new Map();
      for (const fc of fromCodes) {
        eachDeparture(fc, 0, (e, absDep) => {
          const t = trains[e.ti];
          if (!okTrip(t, t.s[e.si][2])) return;
          if (!inRange(lm(absDep), depWin[0], depWin[1])) return;
          const s = t.s;
          const seenCity = new Set();
          for (let k = e.si + 1; k < s.length; k++) {
            if (s[k][1] == null) continue;
            const arrAbs = absDep + (s[k][1] - s[e.si][2]);
            if (arrAbs > arrLimit) break;
            const cty = ST[s[k][0]] ? ST[s[k][0]][1] : s[k][0];
            if (seenCity.has(cty)) continue;
            seenCity.add(cty);
            push(s[k][0], {
              arr: arrAbs, start: absDep, boardings: 1,
              prev: { code: fc, trip: e.ti, si: e.si, k, depAbs: absDep },
            }, r1);
          }
        });
      }
      perRound[1] = r1;

      // ---- 第 k 轮 ----
      for (let r = 2; r <= MAX_ROUNDS; r++) {
        const cur = new Map();
        const sources = perRound[r - 1] || new Map();
        for (const [code, labels] of sources) {
          const city = ST[code] ? ST[code][1] : null;
          if (!city) continue;
          for (const L of labels) {
            eachCityDeparture(city, L.arr + floorGap, (e, absDep) => {
              const needGap = gapFor(xfer, code, e.code, minSame, minDiff);
              if (absDep - L.arr < needGap) return;
              if (absDep - L.arr > MAX_WAIT) return false;
              const t = trains[e.ti];
              if (!okTrip(t, t.s[e.si][2])) return;
              if (L.prev && L.prev.trip === e.ti) return; // 同一趟车不算换乘
              const s2 = t.s;
              for (let k = e.si + 1; k < s2.length; k++) {
                if (s2[k][1] == null) continue;
                const arrAbs = absDep + (s2[k][1] - s2[e.si][2]);
                if (arrAbs > HORIZON) break;
                push(s2[k][0], {
                  arr: arrAbs, start: L.start, boardings: r,
                  prev: { code: e.code, trip: e.ti, si: e.si, k, depAbs: absDep, fromLabel: L },
                }, cur);
              }
            });
          }
        }
        perRound[r] = cur;
        if (!cur.size) break;
      }

      // ---- 汇总：每个终点站，各轮的最早到达 ----
      const ladder = [];   // [{boardings, transfers, arr, journey}]
      const journeys = []; // 所有可还原的行程（用于展示）
      const seen = new Set();
      for (let r = 1; r <= MAX_ROUNDS; r++) {
        const bucket = perRound[r];
        if (!bucket) continue;
        let best = null, bestCode = null;
        for (const tc of toCodes) {
          const labels = bucket.get(tc);
          if (!labels) continue;
          for (const L of labels) {
            const d = L.arr - L.start;
            if (!best || d < best.arr - best.start) { best = L; bestCode = tc; }
            if (!inRange(lm(L.arr), opt.arrWin[0], opt.arrWin[1])) continue;
            const j = rebuild(L, tc);
            const key = j.legs.map((x) => x.train.c + x.depAbs).join('|');
            if (!seen.has(key)) { seen.add(key); journeys.push(j); }
          }
        }
        if (best) {
          const j = rebuild(best, bestCode);
          ladder.push({ boardings: r, transfers: r - 1, arr: best.arr, start: best.start, dur: best.arr - best.start, journey: j });
        }
      }

      function rebuild(L, destCode) {
        const legs = [];
        let cur = L, code = destCode;
        while (cur && cur.prev) {
          const p = cur.prev;
          legs.unshift({
            trip: p.trip, train: trains[p.trip],
            boardCode: p.code, alightCode: code,
            depAbs: p.depAbs, arrAbs: cur.arr,
            si: p.si, k: p.k,
          });
          code = p.code;
          cur = p.fromLabel || null;
        }
        return { legs, arr: L.arr, start: L.start, dur: L.arr - L.start, boardings: L.boardings, transfers: L.boardings - 1, code: destCode };
      }

      // 累计：允许换 k 次时，最快时长取 0..k 的最小值
      let bestSoFar = Infinity;
      for (const l of ladder) {
        if (l.dur < bestSoFar) bestSoFar = l.dur;
        l.durAll = bestSoFar;
      }
      return { ladder, journeys, perRound };
    }

    function inRange(v, a, b) { return a <= b ? v >= a && v <= b : v >= a || v <= b; }

    return { search };
  }

  root.RS = { createRouter, MAX_ROUNDS, LABELS_PER_STOP, gapFor, gapFloor };
})(typeof window !== 'undefined' ? window : globalThis);
