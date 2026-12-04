/* 车次罗盘 —— 按「始发地 / 目的地 / 出发时间窗 / 到达时间窗」筛直达车次 */

const TYPE_NAME = {
  X: '高速', G: '高速', T: '高速', K: '高速',
  D: '动集', C: '城际', S: '市郊',
  Z: '普速', N: '普速', V: '普速', Y: '旅游',
  L: '临时',
};
const ORDER = ['X', 'G', 'T', 'K', 'D', 'C', 'S', 'Z', 'N', 'V', 'Y'];

const state = {
  from: '',
  to: '',
  dep: [0, 23 * 60 + 59],
  arr: [0, 23 * 60 + 59],
  types: new Set(),
  day: 0,
  hub: '',
  sort: 'dep',
};

let DATA = null;
let ST = null;
let CITY = null;
let CIX = null; // 城市 → 经过该城的车次（打包成 车次下标<<8 | 停靠下标）
let PLACE = null; // 地名 → { codes, city, kind }，城市名和站名都能查

const $ = (s) => document.querySelector(s);

/* ---------- 时间工具 ---------- */
const t2m = (v) => {
  if (!v) return null;
  const [h, m] = v.split(':').map(Number);
  return h * 60 + (m || 0);
};
const hm = (min) => {
  const m = ((min % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
};
const lm = (min) => (min % 1440 + 1440) % 1440;
const inRange = (v, a, b) => (a <= b ? v >= a && v <= b : v >= a || v <= b);
const durText = (min) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} 小时${m ? ` ${m} 分` : ''}` : `${m} 分`;
};


/* ---------- 城市索引 ---------- */
function buildCityIndex(trains) {
  const idx = {};
  for (let ti = 0; ti < trains.length; ti++) {
    const s = trains[ti].s;
    for (let si = 0; si < s.length; si++) {
      const info = ST[s[si][0]];
      if (!info) continue;
      const city = info[1];
      (idx[city] ||= []).push((ti << 8) | si);
    }
  }
  return idx;
}

/* ---------- 地名解析：城市名与站名 ---------- */
// 城市是一个集合（北京＝北京＋北京南＋北京西…），车站是单个点。
// 两者都当「地名」处理：查到的是一组站码，后面的匹配逻辑只认站码，
// 所以城市查询与站名查询走同一条路。
function buildPlaces() {
  PLACE = new Map();
  for (const [city, codes] of Object.entries(CITY)) {
    PLACE.set(city, { codes: new Set(codes), city, kind: 'city', name: city });
  }
  for (const [code, info] of Object.entries(ST)) {
    const name = info && info[0];
    if (!name || PLACE.has(name)) continue; // 与城市同名的站（如「上海」站）以城市为准
    PLACE.set(name, { codes: new Set([code]), city: info[1] || name, kind: 'station', name });
  }
}

function resolvePlace(text) {
  const raw = String(text || '').trim().replace(/[\s\u3000]+/g, '');
  if (!raw) return null;
  if (PLACE.has(raw)) return PLACE.get(raw);
  const alt = raw.replace(/(市|站)$/, '');
  if (alt && PLACE.has(alt)) return PLACE.get(alt);
  // 允许打一半：取唯一的前缀匹配，多个等长候选就当作有歧义，不猜
  const cands = [];
  for (const k of PLACE.keys()) if (k.startsWith(alt)) cands.push(k);
  if (!cands.length) return null;
  cands.sort((a, b) => a.length - b.length);
  if (cands.length > 1 && cands[0].length === cands[1].length) return null;
  return PLACE.get(cands[0]);
}

/* ---------- 换乘（只中转一次） ---------- */
const MIN_SAME = 20;   // 同站换乘最少留 20 分钟
const MIN_DIFF = 60;   // 同城不同站最少留 60 分钟
const MAX_WAIT = 360;  // 等车超过 6 小时就不列了

function findTransfers(fromPlace, toPlace) {
  const N = DATA.trains.length;
  const fromCity = fromPlace.city;
  const toCity = toPlace.city;
  const toSet = toPlace.codes;
  const fromSet = fromPlace.codes;
  if (!toSet.size || !fromSet.size) return { list: [], hubs: [], byCity: new Map() };

  // 每趟车到终点城的下标与时刻（-1 表示不到），用定长数组比 Map 快一个量级
  const toJ = new Int32Array(N).fill(-1);
  const toA = new Int32Array(N);
  for (let ti = 0; ti < N; ti++) {
    const s = DATA.trains[ti].s;
    for (let j = 0; j < s.length; j++) {
      if (s[j][1] != null && toSet.has(s[j][0])) { toJ[ti] = j; toA[ti] = s[j][1]; break; }
    }
  }

  // 第一程：从起点城上车，坐到中间某城
  const legs = [];
  for (const packed of CIX[fromCity] || []) {
    const ti = packed >> 8;
    const si = packed & 255;
    const t = DATA.trains[ti];
    if (!state.types.has(t.t)) continue;
    if (state.day && t.m && !t.m.includes(state.day)) continue;
    const s = t.s;
    const dep = s[si][2];
    if (dep == null) continue;
    if (!inRange(lm(dep), state.dep[0], state.dep[1])) continue;
    // 这趟车自己就到终点城，那是直达，不该出现在换乘里
    let reachesTo = false;
    for (let k = si + 1; k < s.length; k++) {
      if (toSet.has(s[k][0]) && s[k][1] != null) { reachesTo = true; break; }
    }
    if (reachesTo) continue;
    for (let k = si + 1; k < s.length; k++) {
      const st = s[k];
      if (st[1] == null) continue;
      const info = ST[st[0]];
      if (!info) continue;
      const city = info[1];
      if (city === fromCity || city === toCity) continue;
      legs.push({ ti, si, k, city, arrCode: st[0], arr: st[1], dep1: dep });
    }
  }

  // 每趟车最早在哪个下标经过起点城
  const firstFrom = new Int32Array(N).fill(-2);
  const firstFromIdx = (t2) => {
    const ti = t2.__i;
    if (firstFrom[ti] !== -2) return firstFrom[ti];
    let v = -1;
    for (let z = 0; z < t2.s.length; z++) if (fromSet.has(t2.s[z][0])) { v = z; break; }
    firstFrom[ti] = v;
    return v;
  };

  // 每个中转城市里「真正能到终点」的车，只筛一次，别在双层循环里反复判断
  const cityToB = new Map();
  const passersOf = (city) => {
    let arr = cityToB.get(city);
    if (arr) return arr;
    const src = CIX[city] || [];
    arr = [];
    for (const p of src) if (toJ[p >> 8] >= 0) arr.push(p);
    cityToB.set(city, arr);
    return arr;
  };

  // 同一组换乘车次只留最快的一种接法；同时记下经由城市
  const best = new Map();
  for (const lg of legs) {
    const arrClock = lm(lg.arr);
    const t1 = DATA.trains[lg.ti];
    for (const packed of passersOf(lg.city)) {
      const ti2 = packed >> 8;
      if (ti2 === lg.ti) continue;
      const tj = toJ[ti2];
      if (tj < 0) continue;
      const k2 = packed & 255;
      if (k2 >= tj) continue;
      const t2 = DATA.trains[ti2];
      if (!state.types.has(t2.t)) continue;
      if (state.day && t2.m && !t2.m.includes(state.day)) continue;
      const dep2 = t2.s[k2][2];
      if (dep2 == null) continue;
      // 第二程自己就经过起点城，那第一程是同一条线的前半段，换乘纯属绕路
      const ff = firstFromIdx(t2);
      if (ff >= 0 && ff < k2) continue;
      let wait = lm(dep2) - arrClock;
      if (wait < 0) wait += 1440;
      const minGap = t2.s[k2][0] === lg.arrCode ? MIN_SAME : MIN_DIFF;
      if (wait < minGap || wait > MAX_WAIT) continue;
      if (!inRange(lm(toA[ti2]), state.arr[0], state.arr[1])) continue;
      const total = lg.arr - lg.dep1 + wait + (toA[ti2] - dep2);
      const key = t1.c + '|' + t2.c;
      const prev = best.get(key);
      if (!prev || total < prev.total) {
        best.set(key, {
          t1, lg, t2, k2, j: tj, wait, total,
          city: lg.city, toCode: t2.s[tj][0], arr2: toA[ti2],
        });
      }
    }
  }

  // 按经由城市分组：先保证每个城市都有一个，再给最快的几个城市补第二个
  const all = [...best.values()];
  const byCity = new Map();
  for (const p of all) {
    let arr = byCity.get(p.city);
    if (!arr) byCity.set(p.city, (arr = []));
    arr.push(p);
  }
  for (const arr of byCity.values()) arr.sort((x, y) => x.total - y.total);
  const hubs = [...byCity.entries()].sort((x, y) => x[1][0].total - y[1][0].total);

  const picked = [];
  for (const [, arr] of hubs) {
    picked.push(arr[0]);
    if (picked.length >= 10) break;
  }
  for (const [, arr] of hubs) {
    if (arr[1] && picked.length < 14) picked.push(arr[1]);
    if (picked.length >= 14) break;
  }
  picked.sort((x, y) => x.total - y.total);

  return {
    list: picked,
    hubs: hubs.map(([city, arr]) => ({ city, n: arr.length, best: arr[0].total })),
    byCity,
  };
}

/* ---------- 启动 ---------- */
async function boot() {
  let d = window.__NIGHT_DATA__;
  if (!d) {
    const res = await fetch('data/app.json');
    d = await res.json();
  }
  DATA = d;
  ST = d.stations;
  CITY = d.cities;
  d.trains.forEach((t, i) => (t.__i = i));
  CIX = buildCityIndex(d.trains);
  buildPlaces();

  const types = [...new Set(d.trains.map((t) => t.t))].sort(
    (a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99)
  );
  state.types = new Set(types);
  renderChips(types);
  bindDayChips();

  $('#snapDate').textContent = (d.meta.baseDate || '')
    ? `${d.meta.baseDate.slice(0, 4)}/${d.meta.baseDate.slice(4, 6)}/${d.meta.baseDate.slice(6, 8)}`
    : '—';
  $('#trainCount').textContent = d.meta.trainCount || d.trains.length;
  $('#cityCount').textContent = Object.keys(d.cities).length;

  const dl = $('#cityList');
  const cityNames = new Set(Object.keys(d.cities));
  const names = [...cityNames];
  for (const code of Object.keys(d.stations)) {
    const n = d.stations[code] && d.stations[code][0];
    if (n && !cityNames.has(n)) names.push(n);
  }
  names.sort((a, b) => a.localeCompare(b, 'zh'));
  dl.innerHTML = names.map((c) => `<option value="${c}"></option>`).join('');

  const total = d.trains.length;
  const daily = d.trains.filter((t) => !t.m).length;
  const el = $('#dayStat');
  if (el) {
    el.textContent =
      `${total} 趟里 ${daily} 趟每天开，${total - daily} 趟只在部分星期开（周末线、隔日车等）。`;
  }

  applyTheme();
  bindEvents();
  readURL();
  search();
}

/* ---------- 车次类型 ---------- */
function bindDayChips() {
  const box = $('#dayChips');
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    state.day = Number(b.dataset.d);
    box.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === b));
    search();
  });
}

function renderChips(types) {
  $('#typeChips').innerHTML = types
    .map((t) => `<button class="chip on" type="button" data-t="${t}">${t}</button>`)
    .join('');
  $('#typeChips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const t = b.dataset.t;
    if (state.types.has(t)) {
      if (state.types.size === 1) return; // 至少留一个
      state.types.delete(t);
      b.classList.remove('on');
    } else {
      state.types.add(t);
      b.classList.add('on');
    }
    search();
  });
}

/** 把开行日数组变成短标签：多数情况用「除X外每天」，少的情况直接列 */
function dayLabel(m) {
  if (!m || m.length >= 7) return '';
  const N = '一二三四五六日';
  if (m.length >= 5) {
    const miss = [1, 2, 3, 4, 5, 6, 7].filter((d) => !m.includes(d));
    return '除周' + miss.map((d) => N[d - 1]).join('、') + '外每天';
  }
  return m.map((d) => '周' + N[d - 1]).join(' ');
}

/* ---------- 事件 ---------- */
function bindEvents() {
  const sync = () => {
  state.from = $('#fromCity').value.trim();
    state.to = $('#toCity').value.trim();
    state.dep = [t2m($('#depFrom').value) ?? 0, t2m($('#depTo').value) ?? 1439];
    state.arr = [t2m($('#arrFrom').value) ?? 0, t2m($('#arrTo').value) ?? 1439];
    state.sort = $('#sort').value;
    search();
  };

  ['#fromCity', '#toCity'].forEach((s) => $(s).addEventListener('input', debounce(sync, 220)));
  ['#depFrom', '#depTo', '#arrFrom', '#arrTo', '#sort'].forEach((s) =>
    $(s).addEventListener('change', sync)
  );

  $('#swapBtn').addEventListener('click', () => {
    const a = $('#fromCity').value;
    $('#fromCity').value = $('#toCity').value;
    $('#toCity').value = a;
    sync();
  });

  // 换乘城市 chip 是随结果重绘的，用事件委托
  $('#list').addEventListener('click', (e) => {
    const b = e.target.closest('#hubChips .chip');
    if (!b) return;
    state.hub = b.dataset.hub || '';
    search();
  });

  $('#themeBtn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    applyThemeTo(next);
    try {
      localStorage.setItem('compass-theme', next);
    } catch (e) { /* 隐私模式下不可用 */ }
  });
}

function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

function applyThemeTo(t) {
  if (t === 'light') {
    document.documentElement.dataset.theme = 'light';
    document.body.dataset.theme = 'light';
    $('#themeBtn').textContent = '☀️ 白天';
  } else {
    document.documentElement.removeAttribute('data-theme');
    document.body.removeAttribute('data-theme');
    $('#themeBtn').textContent = '🌙 夜间';
  }
}

function applyTheme() {
  const q = new URLSearchParams(location.search).get('theme');
  let saved = null;
  try {
    saved = localStorage.getItem('compass-theme');
  } catch (e) { /* 忽略 */ }
  applyThemeTo(q || saved);
}

/* ---------- 查询 ---------- */
function search() {
  const list = $('#list');
  const PA = resolvePlace(state.from);
  const PB = resolvePlace(state.to);
  const A = PA ? PA.codes : new Set();
  const B = PB ? PB.codes : new Set();

  if (!state.from || !state.to) {
    $('#sumN').textContent = 0;
    $('#sumT').textContent = '请输入始发地和目的地';
    $('#sumTip').textContent = '';
    list.innerHTML = `<div class="empty"><span class="big">🧭</span>
      填上<b>始发地</b>和<b>目的地</b>，就能看到两地之间所有直达车次。<br />
      比如「北京 → 上海」「成都 → 昆明」。</div>`;
    return;
  }
  if (PA && PB && PA.codes.size === PB.codes.size && [...PA.codes].every((c) => PB.codes.has(c))) {
    $('#sumN').textContent = 0;
    $('#sumT').textContent = '始发地与目的地相同';
    $('#sumTip').textContent = '';
    list.innerHTML = `<div class="empty"><span class="big">🤔</span>两个城市一样，换个目的地试试。</div>`;
    return;
  }
  if (!A.size || !B.size) {
    $('#sumN').textContent = 0;
    $('#sumT').textContent = '没找到这个地名';
    list.innerHTML = `<div class="empty"><span class="big">📍</span>
      「${!A.size ? state.from : state.to}」不在收录范围内，<br />
      城市名和车站名都能查，比如「苏州」「上海虹桥」「金山卫」。</div>`;
    return;
  }

  const out = [];
  for (const t of DATA.trains) {
    if (!state.types.has(t.t)) continue;
    if (state.day && t.m && !t.m.includes(state.day)) continue;
    const s = t.s;
    let i = -1;
    for (let k = 0; k < s.length; k++) {
      if (A.has(s[k][0]) && s[k][2] != null) {
        i = k;
        break;
      }
    }
    if (i < 0) continue;
    let j = -1;
    for (let k = i + 1; k < s.length; k++) {
      if (B.has(s[k][0]) && s[k][1] != null) {
        j = k;
        break;
      }
    }
    if (j < 0) continue;
    const dep = s[i][2];
    const arr = s[j][1];
    if (!inRange(dep % 1440, state.dep[0], state.dep[1])) continue;
    if (!inRange(arr % 1440, state.arr[0], state.arr[1])) continue;
    const dur = arr - dep;
    if (dur <= 0) continue;
    out.push({ t, i, j, dep, arr, dur });
  }

  out.sort((a, b) =>
    state.sort === 'dur' ? a.dur - b.dur : state.sort === 'arr' ? a.arr - b.arr : a.dep - b.dep
  );

  const trRes = findTransfers(PA, PB);
  const tr = trRes.list;

  $('#sumN').textContent = out.length;
  $('#sumT').textContent =
    (out.length ? `趟直达车次 · ${state.from} → ${state.to}` : `没有直达 · ${state.from} → ${state.to}`) +
    (state.day ? ` · 周${'一二三四五六日'[state.day - 1]}` : '') +
    (trRes.hubs.length ? `　${trRes.hubs.length} 个城市可换乘` : '');
  let fastest = Infinity;
  for (const x of out) if (x.dur < fastest) fastest = x.dur;
  for (const x of tr) if (x.total < fastest) fastest = x.total;
  $('#sumTip').textContent =
    (out.length || tr.length) && fastest < Infinity ? `最快 ${durText(fastest)}` : '';

  // 热门线路上百趟是常态，先渲染一屏，剩下的提示收窄条件
  const CAP = 60;
  const shown = out.slice(0, CAP);
  const parts = [];

  if (!out.length && !tr.length) {
    list.innerHTML = `<div class="empty"><span class="big">🛤️</span>
      这两个城市、这段时间窗里，没有直达车次，也没有能当天换乘的方案。<br />
      试试放宽<b>出发</b>或<b>到达</b>的时间窗，或者换一对城市。</div>`;
    return;
  }

  if (!out.length) {
    parts.push(`<div class="nodirect">这两个城市之间没有直达车次，下面是可以换乘的方案。</div>`);
  } else {
    parts.push(shown.map(card).join(''));
    if (out.length > CAP) {
      parts.push(`<div class="more">还有 ${out.length - CAP} 趟直达没显示，收紧时间窗或换个排序再看。</div>`);
    }
  }

  if (trRes.hubs.length) {
    const hubs = trRes.hubs;
    const shown = state.hub ? hubs.filter((h) => h.city === state.hub) : hubs;
    const cur = state.hub && hubs.some((h) => h.city === state.hub) ? state.hub : '';
    const plans = (cur ? trRes.byCity.get(cur) || [] : tr.length ? tr : [])
      .slice(0, cur ? 24 : 14);
    parts.push(
      `<div class="sec">换乘 1 次${out.length ? '（备选）' : ''}<span class="sectip">可经由 ${hubs.length} 个城市中转</span></div>`
    );
    const top = hubs;
    parts.push(
      `<div class="chips hubs" id="hubChips">` +
        `<button class="chip${cur ? '' : ' on'}" type="button" data-hub="">全部</button>` +
        top
          .map(
            (h) =>
              `<button class="chip${h.city === cur ? ' on' : ''}" type="button" data-hub="${h.city}" title="${h.n} 个方案，最快 ${durText(h.best)}">${h.city}</button>`
          )
          .join('') +

        `</div>`
    );
    parts.push(
      plans.length
        ? plans.map(trCard).join('')
        : `<div class="nodirect">没有符合当前条件的方案。</div>`
    );
  }

  list.innerHTML = parts.join('');
  writeURL();
}

function card(o) {
  const t = o.t;
  const s = t.s;
  const fromSt = ST[s[o.i][0]] || [s[o.i][0]];
  const toSt = ST[s[o.j][0]] || [s[o.j][0]];
  const dayOff = Math.floor(o.arr / 1440) - Math.floor(o.dep / 1440);
  const origin = (ST[s[0][0]] || [s[0][0]])[0];
  const term = (ST[s[s.length - 1][0]] || [s[s.length - 1][0]])[0];
  return `<article class="trip">
    <div class="head">
      <span class="code">${t.c}</span>
      <span class="tag">${TYPE_NAME[t.t] || t.t}</span>${
        dayLabel(t.m)
          ? `<span class="tag day" title="开行：${t.m.map((d) => '周' + '一二三四五六日'[d - 1]).join('、')}">${dayLabel(t.m)}</span>`
          : ''
      }
      <span class="dur">${durText(o.dur)} · 经停 ${s.length} 站</span>
    </div>
    <div class="line">
      <div class="pt">
        <b>${hm(o.dep)}</b>
        <span>${fromSt[0]}</span>
      </div>
      <div class="rail"></div>
      <div class="pt">
        <b>${hm(o.arr)}${dayOff ? `<small>+${dayOff}</small>` : ''}</b>
        <span>${toSt[0]}</span>
      </div>
    </div>
    <div class="route">全程 ${origin} → ${term}</div>
  </article>`;
}

function trCard(p) {
  const s1 = p.t1.s;
  const s2 = p.t2.s;
  const st1 = ST[s1[p.lg.si][0]] || [s1[p.lg.si][0]];
  const x1 = ST[s1[p.lg.k][0]] || [s1[p.lg.k][0]];
  const x2 = ST[s2[p.k2][0]] || [s2[p.k2][0]];
  const st2 = ST[p.toCode] || [p.toCode];
  const d1 = Math.floor(p.arr2 / 1440) - Math.floor(p.lg.dep1 / 1440);
  return `<article class="trip transfer">
    <div class="head">
      <span class="code">${p.t1.c} + ${p.t2.c}</span>
      <span class="tag tr">经 ${p.city}</span>
      <span class="dur">共 ${durText(p.total)}</span>
    </div>
    <div class="legs">
      <div class="leg">
        <b>${hm(p.lg.dep1)}</b><span class="st">${st1[0]}</span>
        <i>→</i>
        <b>${hm(p.lg.arr)}</b><span class="st">${x1[0]}</span>
        <span class="no">${p.t1.c}</span>
      </div>
      <div class="wait">${x1[0] !== x2[0] ? `${x1[0]} 下车，换到 ${x2[0]}，` : `在 ${x2[0]} `}等 ${durText(p.wait)}</div>
      <div class="leg">
        <b>${hm(s2[p.k2][2])}</b><span class="st">${x2[0]}</span>
        <i>→</i>
        <b>${hm(p.arr2)}${d1 ? `<small>+${d1}</small>` : ''}</b><span class="st">${st2[0]}</span>
        <span class="no">${p.t2.c}</span>
      </div>
    </div>
  </article>`;
}

/* ---------- URL 同步 ---------- */
function writeURL() {
  const p = new URLSearchParams();
  if (state.from) p.set('from', state.from);
  if (state.to) p.set('to', state.to);
  if (state.dep[0] > 0) p.set('d0', hm(state.dep[0]));
  if (state.dep[1] < 1439) p.set('d1', hm(state.dep[1]));
  if (state.arr[0] > 0) p.set('a0', hm(state.arr[0]));
  if (state.arr[1] < 1439) p.set('a1', hm(state.arr[1]));
  if (state.day) p.set('day', state.day);
  if (state.hub) p.set('hub', state.hub);
  const q = p.toString();
  try {
    history.replaceState(null, '', q ? '?' + q : location.pathname);
  } catch (e) {
    /* file:// 下浏览器可能禁止改地址栏，忽略即可 */
  }
}

function readURL() {
  const p = new URLSearchParams(location.search);
  if (p.get('from')) $('#fromCity').value = p.get('from');
  if (p.get('to')) $('#toCity').value = p.get('to');
  if (p.get('d0')) $('#depFrom').value = p.get('d0');
  if (p.get('d1')) $('#depTo').value = p.get('d1');
  if (p.get('a0')) $('#arrFrom').value = p.get('a0');
  if (p.get('a1')) $('#arrTo').value = p.get('a1');
  state.from = $('#fromCity').value.trim();
  state.to = $('#toCity').value.trim();
  state.dep = [t2m($('#depFrom').value) ?? 0, t2m($('#depTo').value) ?? 1439];
  state.arr = [t2m($('#arrFrom').value) ?? 0, t2m($('#arrTo').value) ?? 1439];
  if (p.get('hub')) state.hub = p.get('hub');
  if (p.get('day')) {
    state.day = Number(p.get('day')) || 0;
    document.querySelectorAll('#dayChips .chip').forEach((c) => c.classList.toggle('on', Number(c.dataset.d) === state.day));
  }
}

boot().catch((e) => {
  document.querySelector('#list').innerHTML =
    `<div class="empty">数据加载失败：${e.message}</div>`;
});
