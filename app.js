/* 车次罗盘 —— 按「始发地 / 目的地 / 出发时间窗 / 到达时间窗」筛直达车次 */

const TYPE_NAME = {
  X: '高速', G: '高速', T: '特快', K: '快速',
  D: '动集', C: '城际', S: '市郊',
  Z: '直达', N: '管内', V: '普速', Y: '旅游',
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
  trSel: new Set(['0', '1']),
  buf: 'normal', // 换乘缓冲：cautious / normal / rush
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
// 换乘缓冲：站级基础值之外，按「敢不敢追」再加减几分钟
const XFER_BUF = { cautious: 15, normal: 0, rush: -5 };
const XFER_NAME = { cautious: '保守', normal: '标准', rush: '赶时间' };
const MAX_WAIT = 360;  // 等车超过 6 小时就不列了

/** 站级换乘表 + 当前缓冲档位；表来自 data/app.json 的 xfer */
function xferOpt() {
  const x = (DATA && DATA.xfer) || { baseSame: 12, baseDiff: 60, same: {}, diff: {} };
  return { ...x, buf: XFER_BUF[state.buf] || 0 };
}
/** 从 A 站到 B 站（同站则 A===B）至少留的分钟数 */
function minGapAt(arrCode, depCode) {
  const f = window.RS && window.RS.gapFor;
  return f ? f(xferOpt(), arrCode, depCode, 12, 60) : arrCode === depCode ? 12 : 60;
}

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
    if (!dayOk(t, t.s[si][2])) continue;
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
      if (!dayOk(t2, t2.s[k2][2])) continue;
      const dep2 = t2.s[k2][2];
      if (dep2 == null) continue;
      // 第二程自己就经过起点城，那第一程是同一条线的前半段，换乘纯属绕路
      const ff = firstFromIdx(t2);
      if (ff >= 0 && ff < k2) {
        // 只有当这趟车从出发城市的发车时刻本来就在时间窗内时，才算绕路
        if (inRange(lm(t2.s[ff][2]), state.dep[0], state.dep[1])) continue;
      }
      let wait = lm(dep2) - arrClock;
      if (wait < 0) wait += 1440;
      const minGap = minGapAt(lg.arrCode, t2.s[k2][0]);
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
    // 全枚举的方案总数（同一组车次只算一种接法）。
    // 列表只展示最快的若干条，这个总数放在说明行里，说明还有多少可选。
    total: best.size,
    hubs: hubs.map(([city, arr]) => ({ city, n: arr.length, best: arr[0].total })),
    byCity,
  };
}

/* ---------- 启动 ---------- */
// 首屏瓶颈是 2.8 MB 的 app.json：发布时同时给一份 app.json.gz，
// 用浏览器原生 DecompressionStream 解压，传输量只剩三分之一。
// 拿不到 gzip（文件缺失 / 中间层自动解压）就退回明文，功能不受影响。
async function loadAppData() {
  if (window.DecompressionStream) {
    try {
      const r = await fetch('data/app.json.gz');
      if (r.ok) {
        const buf = new Uint8Array(await r.arrayBuffer());
        // 1f 8b = gzip 魔数：被代理自动解压成明文时放弃这条捷径
        if (buf[0] === 0x1f && buf[1] === 0x8b) {
          const text = await new Response(
            new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
          ).text();
          return JSON.parse(text);
        }
      }
    } catch (e) {
      /* 解压失败就落到明文 */
    }
  }
  const res = await fetch('data/app.json');
  return res.json();
}

async function boot() {
  let d = window.__NIGHT_DATA__;
  if (!d) {
    const snap = document.querySelector('#snapDate');
    if (snap) snap.textContent = '读取中';
    d = await loadAppData();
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
  bindTrChips();
  bindXgChips();

  // 页头显示数据覆盖的日期：优先用 meta.window（哪几天抓的），
  // 其次用基准日，都没有就显示生成时间，别留一个空占位。
  const md = (iso) => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}` : '');
  const win = d.meta.window;
  if (win && win.from && win.to) {
    $('#snapDate').textContent = win.from === win.to ? md(win.from) : `${md(win.from)}–${md(win.to)}`;
  } else if (d.meta.baseDate) {
    $('#snapDate').textContent = `${d.meta.baseDate.slice(0, 4)}/${d.meta.baseDate.slice(4, 6)}/${d.meta.baseDate.slice(6, 8)}`;
  } else {
    $('#snapDate').textContent = '最新';
  }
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

  enhanceA11y();
  watchA11y();
  applyTheme();
  bindEvents();
  bindTabs();
  bindToTop();
  bindTrainDialog();
  const tq = $('#trainQuery');
  if (tq) tq.disabled = false;
  readURL();
  window.dispatchEvent(new CustomEvent('data-ready', { detail: d }));
  search();
  // 深链接：?train=D94 直接打开这趟车的经停表，省去打字与时序问题
  const wantTrain = new URLSearchParams(location.search).get('train');
  if (wantTrain) openTrain(wantTrain);
}

/* ---------- 车次类型 ---------- */
/* chip 的选中态有两个：.on 管视觉，aria-pressed 管语义，改的时候要一起改 */
function setChip(el, on) {
  el.classList.toggle('on', on);
  el.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function bindDayChips() {
  const box = $('#dayChips');
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    state.day = Number(b.dataset.d);
    box.querySelectorAll('.chip').forEach((c) => setChip(c, c === b));
    search();
  });
}

function bindTrChips() {
  const box = $('#trChips');
  if (!box) return;
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const k = b.dataset.tr;
    if (k === 'all') {
      const all = ['0', '1', '2', '3'];
      if (state.trSel.size === 4) state.trSel = new Set(['0', '1']);
      else state.trSel = new Set(all);
    } else if (state.trSel.has(k)) {
      state.trSel.delete(k);
      if (!state.trSel.size) state.trSel.add('0'); // 至少留一个
    } else {
      state.trSel.add(k);
    }
    syncTrChips();
    search();
  });
  syncTrChips();
}

function bindXgChips() {
  const box = $('#xgChips');
  if (!box) return;
  const sync = () => {
    box.querySelectorAll('.chip').forEach((c) => setChip(c, c.dataset.xg === state.buf));
  };
  box.addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b || b.dataset.xg === state.buf) return;
    state.buf = b.dataset.xg;
    sync();
    search();
  });
  sync();
}

function syncTrChips() {
  document.querySelectorAll('#trChips .chip').forEach((c) => {
    const k = c.dataset.tr;
    if (k === 'all') {
      c.classList.toggle('on', state.trSel.size === 4); // 全选是动作，不是开关
      return;
    }
    setChip(c, state.trSel.has(k));
  });
}

function renderChips(types) {
  $('#typeChips').innerHTML = types
    .map((t) => `<button class="chip on" type="button" data-t="${t}" aria-pressed="true">${t}</button>`)
    .join('');
  $('#typeChips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const t = b.dataset.t;
    if (state.types.has(t)) {
      if (state.types.size === 1) return; // 至少留一个
      state.types.delete(t);
      setChip(b, false);
    } else {
      state.types.add(t);
      setChip(b, true);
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


/* ---------- 视图切换：看一座城 / 看两座城 ---------- */
function setTab(name) {
  const tab = name === 'pair' ? 'pair' : 'city';
  $('#view-city').hidden = tab !== 'city';
  $('#view-pair').hidden = tab !== 'pair';
  document.querySelectorAll('#tabbar .seg').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
  });
  try {
    const u = new URL(location.href);
    u.searchParams.set('tab', tab);
    history.replaceState(null, '', u);
  } catch (e) { /* file:// 忽略 */ }
  if (tab === 'pair') search();
  jumpTop();
}

function bindTabs() {
  const bar = $('#tabbar');
  if (!bar) return;
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) setTab(b.dataset.tab);
  });
  bar.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const btns = [...bar.querySelectorAll('[data-tab]')];
    const i = btns.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = btns[(i + (e.key === 'ArrowRight' ? 1 : btns.length - 1)) % btns.length];
    setTab(next.dataset.tab);
    next.focus();
  });
  setTab(new URLSearchParams(location.search).get('tab'));
}

/* ---------- 事件 ---------- */
/* 结果列表是动态渲染的，用观察器补语义 */
function watchA11y() {
  let queued = false;
  const obs = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      enhanceA11y();
    });
  });
  obs.observe(document.body, { childList: true, subtree: true });
}

/* 把可点击的 div 补成可聚焦元素 */
function enhanceA11y() {
  document.querySelectorAll('.rcard, .rtrain, [data-train]').forEach((el) => {
    if (el.dataset.a11y) return;
    el.dataset.a11y = '1';
    if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
    if (el.tagName !== 'BUTTON' && !el.hasAttribute('role')) el.setAttribute('role', 'button');
  });
}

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

function jumpTop() {
  const root = document.documentElement;
  const prev = root.style.scrollBehavior;
  root.style.scrollBehavior = 'auto';
  window.scrollTo(0, 0);
  root.style.scrollBehavior = prev;
}

function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

function syncThemeColor(t) {
  const m = document.getElementById('themeColor');
  if (m) m.setAttribute('content', t === 'light' ? '#f2f2f7' : '#000000');
}

function applyThemeTo(t) {
  syncThemeColor(t);
  document.documentElement.dataset.theme = t === 'light' ? 'light' : 'dark';
  $('#themeBtn').textContent = t === 'light' ? '🌙 夜间' : '☀️ 白天';
  $('#themeBtn').setAttribute('aria-label', t === 'light' ? '切换到夜间模式' : '切换到白天模式');
}

function systemTheme() {
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme() {
  const q = new URLSearchParams(location.search).get('theme');
  let saved = null;
  try {
    saved = localStorage.getItem('compass-theme');
  } catch (e) { /* 忽略 */ }
  const fixed = q || saved;
  applyThemeTo(fixed || systemTheme());
  if (!fixed) {
    // 没有手动选择时，跟随系统切换
    const mq = matchMedia('(prefers-color-scheme: light)');
    const onChange = () => applyThemeTo(systemTheme());
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }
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
    const s = t.s;
    let i = -1;
    for (let k = 0; k < s.length; k++) {
      if (A.has(s[k][0]) && s[k][2] != null) {
        i = k;
        break;
      }
    }
    if (i < 0) continue;
    if (!dayOk(t, s[i][2])) continue;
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
  const sel = state.trSel;
  const wantDirect = sel.has('0');
  const want1 = sel.has('1');
  const want2 = sel.has('2');
  const want3 = sel.has('3');
  const wantDeep = want2 || want3;

  const base = `${state.from} → ${state.to}`;
  const dayTag = state.day ? ` · 周${'一二三四五六日'[state.day - 1]}` : '';
  // 汇总数字与列表条数保持一致（列表里就是这么多条）。
  // 换 1 次的全枚举总数放在上面的说明行里，不混进汇总。
  const counts = { d: wantDirect ? out.length : 0, t1: want1 ? tr.length : 0, t2: 0, t3: 0 };

  function paintSum(bestDur, pending, n2, n3) {
    if (typeof n2 === 'number') counts.t2 = n2;
    if (typeof n3 === 'number') counts.t3 = n3;
    const bits = [];
    if (wantDirect) bits.push(`直达 ${counts.d}`);
    if (want1) bits.push(`换 1 次 ${counts.t1}`);
    if (want2) bits.push(`换 2 次 ${pending.t2 ? '…' : counts.t2}`);
    if (want3) bits.push(`换 3 次 ${pending.t3 ? '…' : counts.t3}`);
    let total = (wantDirect ? counts.d : 0) + (want1 ? counts.t1 : 0) + counts.t2 + counts.t3;
    if (state.hub && typeof state._shown === 'number') total = state._shown;
    $('#sumN').textContent = total;
    $('#sumT').textContent = state.hub
      ? `仅经 ${state.hub} 中转　${base}${dayTag}`
      : `${bits.join(' · ')}　${base}${dayTag}`;
    $('#sumTip').textContent = bestDur < Infinity ? `最快 ${durText(bestDur)}` : '';
  }

  let fastest = Infinity;
  for (const x of out) if (wantDirect && x.dur < fastest) fastest = x.dur;
  for (const x of tr) if (want1 && x.total < fastest) fastest = x.total;
  paintSum(fastest, { t2: want2, t3: want3 });

  const CAP = 60;
  const parts = [];

  // 换 1 次的城市筛选（只在勾了「换 1 次」时有意义）
  let hubFilterCity = '';
  if (want1 && trRes.hubs.length) {
    const hubs = trRes.hubs;
    hubFilterCity = state.hub && hubs.some((h) => h.city === state.hub) ? state.hub : '';
    const more = trRes.total > tr.length ? `，下面列最快的 ${tr.length} 种` : '';
    parts.push(
      `<div class="sec">换 1 次可经由 ${hubs.length} 个城市中转 · 共 ${trRes.total} 种组合${more}<span class="sectip">点一下只看该城市</span></div>`
    );
    parts.push(
      `<div class="chips hubs" id="hubChips">` +
        `<button class="chip${hubFilterCity ? '' : ' on'}" type="button" data-hub="">全部</button>` +
        hubs
          .map(
            (h) =>
              `<button class="chip${h.city === hubFilterCity ? ' on' : ''}" type="button" data-hub="${h.city}" title="${h.n} 个方案，最快 ${durText(h.best)}">${h.city}</button>`
          )
          .join('') +
        `</div>`
    );
  }

  // 把所有勾选的类别汇成一个列表，按当前排序键统一排
  const items = [];
  if (wantDirect) {
    for (const o of out) items.push({ k: 0, o, dep: o.dep, arr: o.arr, dur: o.dur });
  }
  if (want1) {
    const pool = hubFilterCity ? trRes.byCity.get(hubFilterCity) || [] : tr;
    for (const p of pool) items.push({ k: 1, p, dep: p.lg.dep1, arr: p.lg.dep1 + p.total, dur: p.total });
  }

  state._items = items;
  state._paint = { wantDirect, want1, want2, want3, counts, paintSum, parts, base };

  if (!wantDirect && !want1 && !wantDeep) {
    list.innerHTML = `<div class="empty"><span class="big">🛤️</span>上面几种都关掉了，至少勾一个。</div>`;
    return;
  }
  if (!items.length && !wantDeep) {
    list.innerHTML = `<div class="empty"><span class="big">🛤️</span>
      这两个城市、这段时间窗里，没有你勾选的这几类车次。<br />
      试试放宽时间窗，或者把「换 2 次」也勾上。</div>`;
    return;
  }

  parts.push(`<div id="listHead" class="list"></div>`);
  list.innerHTML = parts.join('');
  deepPending = !!wantDeep;
  paintItems();
  writeURL();
  if (wantDeep) kickDeep(PA, PB, want2, want3, paintSum);
}

/** 开行日判断：按上车日（始发日 + 停站累计天数）折算星期 */
function dayOk(t, boardMin) {
  if (!state.day || !t.m) return true;
  if (boardMin == null) return t.m.includes(state.day);
  const off = Math.floor(boardMin / 1440);
  const wd = (((state.day - 1 - off) % 7) + 7) % 7 + 1;
  return t.m.includes(wd);
}

function paintItems() {
  const st = state._paint;
  if (!st) return;
  // 选中了中转城市时，只留经该城中转的方案（直达不经过它，一并去掉）
  const hub = state.hub || '';
  const hubPass = (it) => {
    if (!hub) return true;
    if (it.k === 1) return true; // 换 1 次已在取数时按城市过滤
    if (it.k === 0) return false;
    const legs = it.j && it.j.legs;
    if (!legs) return false;
    for (let i = 0; i < legs.length - 1; i++) {
      const info = ST[legs[i].alightCode];
      if (info && info[1] === hub) return true;
    }
    return false;
  };
  const items = state._items.filter(hubPass);
  if (state.sort === 'tr') items.sort((a, b) => a.k - b.k || a.dur - b.dur);
  else if (state.sort === 'dur') items.sort((a, b) => a.dur - b.dur || a.k - b.k);
  else if (state.sort === 'arr') items.sort((a, b) => a.arr - b.arr || a.k - b.k);
  else items.sort((a, b) => a.dep - b.dep || a.k - b.k);

  // 选中中转城市时，汇总行改成「仅经 X 中转」，数字用筛选后的条数
  state._shown = items.length;
  if (hub) {
    const nEl = document.getElementById('sumN');
    if (nEl) nEl.textContent = items.length;
    const tEl = document.getElementById('sumT');
    if (tEl) {
      const parts = tEl.textContent.split('\u3000');
      if (parts.length > 1) tEl.textContent = `仅经 ${hub} 中转\u3000${parts.slice(1).join('\u3000')}`;
    }
  }

  const CAP = 60;
  const head = document.getElementById('listHead');
  if (!head) return;
  head.innerHTML = items.length
    ? items
        .slice(0, CAP)
        .map((it) => renderTrip(it))
        .join('') + (items.length > CAP ? `<div class="more">还有 ${items.length - CAP} 个没显示，收紧条件再看。</div>` : '')
    : deepPending
      ? `<div class="empty computing"><span class="big">⏳</span>正在算换 2 / 3 次的方案，直达和换 1 次的结果已经出来了。</div>`
      : `<div class="empty"><span class="big">🛤️</span>这两个城市、这段时间窗里，没有你勾选的这几类车次。</div>`;
}

function renderTrip(it) {
  const st = (code) => (ST[code] ? ST[code][0] : code);
  let legs;
  let extra = '';

  if (it.k === 0) {
    const o = it.o;
    const s = o.t.s;
    legs = [
      { train: o.t, boardCode: s[o.i][0], alightCode: s[o.j][0], depAbs: o.dep, arrAbs: o.arr },
    ];
    extra = `经停 ${s.length} 站 · 全程 ${st(s[0][0])} → ${st(s[s.length - 1][0])}`;
  } else if (it.k === 1) {
    const p = it.p;
    const dep = p.lg.dep1;
    const arr = dep + p.total;
    const arr1 = dep + ((((p.lg.arr - dep) % 1440) + 1440) % 1440);
    legs = [
      { train: p.t1, boardCode: p.t1.s[p.lg.si][0], alightCode: p.t1.s[p.lg.k][0], depAbs: dep, arrAbs: arr1 },
      { train: p.t2, boardCode: p.t2.s[p.k2][0], alightCode: p.toCode, depAbs: arr1 + p.wait, arrAbs: arr },
    ];
  } else {
    legs = it.j.legs;
  }

  const dep = legs[0].depAbs;
  const arr = legs[legs.length - 1].arrAbs;
  const dur = arr - dep;
  const base = Math.floor(dep / 1440);
  const arrDay = Math.floor(arr / 1440) - base;

  let maxWait = 0;
  const hops = [];
  for (let i = 0; i < legs.length - 1; i++) {
    const g = legs[i];
    const w = legs[i + 1].depAbs - g.arrAbs;
    if (w > maxWait) maxWait = w;
    const cross = g.alightCode !== legs[i + 1].boardCode;
    const need = minGapAt(g.alightCode, legs[i + 1].boardCode);
    hops.push({
      name: st(g.alightCode) + (cross ? ' ⇢ ' + st(legs[i + 1].boardCode) : ''),
      wait: w,
      need,
      slack: w - need,
    });
  }

  const cities = [];
  for (let i = 0; i < legs.length - 1; i++) {
    const c = ST[legs[i].alightCode] ? ST[legs[i].alightCode][1] : '';
    if (c && cities[cities.length - 1] !== c) cities.push(c);
  }

  const label = it.k === 0 ? '直达' : `换 ${it.k} 次`;
  const cars = legs.map((g) => g.train.c).join(' + ');
  const foot = cities.length ? `经 ${cities.join(' · ')}` : extra;
  // 每一段「箭头上是方向，箭头下车次号」，换乘站作为胶囊夹在两段之间
  let flow = `<b>${hm(dep % 1440)}</b><span class="sn">${st(legs[0].boardCode)}</span>`;
  legs.forEach((g, i) => {
    flow += `<span class="leg" title="${g.train.c}"><i>→</i><em data-train="${g.train.c}">${g.train.c}</em></span>`;
    if (i < hops.length) {
      const h = hops[i];
      // 余量 = 实际等待 − 该站最少接续时间；≤5 分标「紧」，让人自己判断追不追
      const slack =
        h.slack >= 0
          ? `<i class="slack${h.slack <= 5 ? ' tight' : ''}">${h.slack ? '余 ' + h.slack + ' 分' : '刚好'}</i>`
          : '';
      flow += `<span class="hop">${h.name}<em>等 ${durText(h.wait)}</em>${slack}</span>`;
    }
  });
  flow += `<b>${hm(arr % 1440)}${arrDay ? `<small>+${arrDay}</small>` : ''}</b><span class="sn">${st(legs[legs.length - 1].alightCode)}</span>`;

  return `<article class="trip2 lv${it.k}">
    <div class="badge">${label}</div>
    <div class="body">
      <div class="times">${flow}</div>
      ${it.k === 0 && it.o.t.m && it.o.t.m.length < 7 ? `<div class="chain"><span class="daytag">${dayLabel(it.o.t.m)}</span></div>` : ''}
    </div>
    <div class="right">
      <div class="dur">${durText(dur)}</div>
      <div class="fareline">${fareTag(legs)}</div>
      <div class="via">${foot}${maxWait ? ` · 最长等 ${durText(maxWait)}` : ''}</div>
    </div>
  </article>`;
}


/** 把多段行程渲染成一张卡（2 段或 3 段） */

/** 用标签搜索核算 2 次以上换乘 */
function multiTransfer(PA, PB) {
  if (!window.RS || !PA || !PB) return null;
  if (!DATA._router) {
    DATA._router = window.RS.createRouter(DATA, ST, CIX);
  }
  const r = DATA._router.search(PA.codes, PB.codes, {
    depWin: state.dep, arrWin: state.arr, types: state.types.size ? state.types : null,
    day: state.day, xfer: xferOpt(),
  });
  const maxLegs = state.trSel.has('3') ? 4 : 3;
  const list = r.journeys.filter((j) => j.legs.length >= 2 && j.legs.length <= maxLegs);
  return { list, ladder: r.ladder };
}

let deepSeq = 0;
let deepPending = false; // 换 2/3 次是否正在计算（决定空状态怎么显示）
let deepWorker = null;
let workerReq = 0;
const workerPending = new Map();

/** 取（并初始化）后台计算 Worker；file:// 下不可用，返回 null */
const DEEP_WORKER_ENABLED = true; // 深度计算放 Worker，主线程不冻结
function getDeepWorker() {
  if (!DEEP_WORKER_ENABLED) return null;
  if (location.protocol === 'file:') return null;
  if (deepWorker) return deepWorker;
  try {
    deepWorker = new Worker('worker-deep.js');
    const payload = {};
    for (const k of Object.keys(DATA)) if (k !== '_router') payload[k] = DATA[k];
    deepWorker.postMessage({ type: 'init', data: payload, st: ST, cix: CIX });
    deepWorker.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'init-error') { window.__deepErr = m.message; return; }
      if (m.type !== 'result' && m.type !== 'error') return;
      if (m.type === 'error') window.__deepErr = m.message;
      const cb = workerPending.get(m.id);
      if (!cb) return;
      workerPending.delete(m.id);
      cb(m.type === 'result' ? { journeys: m.journeys, ladder: m.ladder } : null);
    };
    deepWorker.onerror = () => {
      for (const cb of workerPending.values()) cb(null);
      workerPending.clear();
      deepWorker = null;
    };
  } catch (e) {
    deepWorker = null;
  }
  return deepWorker;
}

/* ---------- 票价估算 ----------
 * 没有 12306 的实时报价，这里按「里程 × 车种费率」估。
 * 里程用经停城市坐标的折线距离（比首末站直线准得多）。
 * 高铁各线费率 0.37–0.60 元/km 不等，估算误差约 ±20%；
 * 动车 0.44–0.47 较稳；普速用铁路递远递减票价表。
 */
const GEO = () => (DATA && DATA.geo) || {};
const R_EARTH = 6371;
function havKm(a, b) {
  const A = GEO()[a];
  const B = GEO()[b];
  if (!A || !B) return 0;
  const r = Math.PI / 180;
  const dp = (B[1] - A[1]) * r;
  const dl = (B[0] - A[0]) * r;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(A[1] * r) * Math.cos(B[1] * r) * Math.sin(dl / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(h));
}
/** 第 i 站到第 j 站的折线里程（km），坐标缺失时退化为 0 */
function legKm(t, i, j) {
  const s = t.s;
  if (!s || i >= j) return 0;
  let sum = 0;
  for (let k = i + 1; k <= j && k < s.length; k++) {
    const a = ST[s[k - 1][0]] ? ST[s[k - 1][0]][1] : null;
    const b = ST[s[k][0]] ? ST[s[k][0]][1] : null;
    if (a && b) sum += havKm(a, b);
  }
  return sum;
}
/** 普速硬座基本票价：铁路递远递减分段费率 */
function baseFare(km) {
  const seg = [[200, 0.05861], [500, 0.05233], [1000, 0.04655], [1500, 0.04078], [2500, 0.03589], [1e9, 0.03221]];
  let total = 0;
  let prev = 0;
  for (const [up, rate] of seg) {
    if (km <= prev) break;
    const take = Math.min(km, up) - prev;
    total += take * rate;
    prev = up;
  }
  return total;
}
const FARE_RATE = {
  G: { seat: '二等座', k: 0.5 },
  C: { seat: '二等座', k: 0.5 },
  D: { seat: '二等座', k: 0.45 },
};
/** 单段票价估算：{ km, seat, price } */
function fareOf(t, i, j) {
  const km = legKm(t, i, j);
  if (!km) return null;
  const r = FARE_RATE[t.t];
  if (r) {
    return { km, seat: r.seat, price: Math.round(km * r.k / 5) * 5 }; // 5 元取整
  }
  const p = baseFare(km) * 2.25; // 硬座（含加快/空调的近似倍率）
  return { km, seat: '硬座', price: Math.round(p / 0.5) * 0.5 };
}
/** 整条行程票价：多段相加 */
function tripFare(legs) {
  let sum = 0;
  let km = 0;
  const names = [];
  for (const g of legs) {
    const s = g.train.s;
    const bi = s.findIndex((x) => x[0] === g.boardCode);
    const ai = s.findIndex((x) => x[0] === g.alightCode);
    if (bi < 0 || ai <= bi) continue;
    const f = fareOf(g.train, bi, ai);
    if (!f) continue;
    sum += f.price;
    km += f.km;
    if (!names.includes(f.seat)) names.push(f.seat);
  }
  if (!sum) return null;
  return { price: sum, km: Math.round(km), seat: names.join(' + ') };
}
function fareTag(legs) {
  const f = tripFare(legs);
  if (!f) return '';
  return `<span class="fare" title="按折线里程 ${f.km} km 估算，误差约 ±20%">≈¥${f.price}<em>${f.seat}</em></span>`;
}

/** 把 search 结果并进列表（worker 与内联两条路共用） */
function applyMulti(multi, seq, want2, want3, paintSum, tip, prevTip) {
  if (seq !== deepSeq || !state._items) return;
  let n2 = 0;
  let n3 = 0;
  for (const j of multi.list) {
    const legs = j.legs.length;
    if (legs === 3 && want2) {
      state._items.push({ k: 2, j, dep: j.start, arr: j.arr, dur: j.arr - j.start });
      n2++;
    } else if (legs === 4 && want3) {
      state._items.push({ k: 3, j, dep: j.start, arr: j.arr, dur: j.arr - j.start });
      n3++;
    }
  }
  deepPending = false;
  paintItems();
  let best = Infinity;
  for (const it of state._items) if (it.dur < best) best = it.dur;
  if (paintSum) paintSum(best, { t2: false, t3: false }, n2, n3);
  if (tip && tip.textContent === '正在算换 2 / 3 次…') tip.textContent = prevTip;
}

function kickDeep(PA, PB, want2, want3, paintSum) {
  const seq = ++deepSeq;
  // 先给可见反馈，再让出两帧确保它真的画出来，最后才跑重活
  const tip = document.getElementById('sumTip');
  const prevTip = tip ? tip.textContent : '';
  if (tip) tip.textContent = '正在算换 2 / 3 次…';
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
    if (seq !== deepSeq) return;
    const finish = (multi) => {
      if (!multi) return;
      applyMulti(multi, seq, want2, want3, paintSum, tip, prevTip);
    };
    const w = getDeepWorker();
    if (w) {
      const id = ++workerReq;
      const maxLegs = state.trSel.has('3') ? 4 : 3;
      workerPending.set(id, (res) => {
        if (!res) return finish(multiTransfer(PA, PB));
        finish({
          list: res.journeys.filter((j) => j.legs.length >= 2 && j.legs.length <= maxLegs),
          ladder: res.ladder,
        });
      });
      setTimeout(() => {
        if (seq !== deepSeq || !workerPending.has(id)) return;
        workerPending.delete(id);
        finish(multiTransfer(PA, PB));
      }, 12000);
      w.postMessage({
        type: 'search', id, a: PA.codes, b: PB.codes,
        opt: {
          depWin: state.dep, arrWin: state.arr,
          types: state.types.size ? Array.from(state.types) : null,
          day: state.day, xfer: xferOpt(),
        },
      });
      return;
    }
    let multi = null;
    try {
      multi = multiTransfer(PA, PB);
    } catch (e) {
      deepPending = false;
      paintItems();
      return;
    }
    if (!multi || seq !== deepSeq || !state._items) {
      deepPending = false;
      paintItems();
      return;
    }

    finish(multi);
  }, 16)));
}



/* ---------- 车次详情 ---------- */
const TYPE_FULL = { G: '高速动车组', D: '动集动车组', C: '城际动车组', S: '市郊列车', Z: '直达特快', T: '特快', K: '快速', N: '管内快速', V: '普速', Y: '旅游列车', X: '临时旅客' };

let trainMap = null;
function trainIndexOf() {
  if (!trainMap) {
    trainMap = new Map();
    for (const t of DATA.trains) trainMap.set(String(t.c).toUpperCase(), t);
  }
  return trainMap;
}
function dayMark(min) {
  const d = Math.floor(min / 1440);
  return d > 0 ? `<em>+${d}</em>` : '';
}
function stopName(code) {
  const s = ST[code];
  return s ? s[0] : code;
}

function openTrain(raw) {
  const key = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!key) return false;
  const t = trainIndexOf().get(key);
  if (!t) return false;
  const modal = $('#trainModal');
  $('#tmTitle').textContent = t.c;
  $('#tmType').textContent = TYPE_FULL[t.t] || t.t || '—';
  const first = t.s[0];
  const last = t.s[t.s.length - 1];
  $('#tmRoute').textContent =
    `${stopName(first[0])} → ${stopName(last[0])} · 全程 ${durText(last[1] - first[2])} · 经停 ${t.s.length} 站`;
  $('#tmCount').textContent = `共 ${t.s.length} 站`;
  $('#tmStops').innerHTML = t.s
    .map((st, i) => {
      const [code, arr, dep] = st;
      const isFirst = i === 0;
      const isLast = i === t.s.length - 1;
      const showArr = isFirst ? '—' : `${hm(arr)}${dayMark(arr)}`;
      const showDep = isLast ? '—' : `${hm(dep)}${dayMark(dep)}`;
      const stay = !isFirst && !isLast && dep > arr ? `<span class="stop">停 ${durText(dep - arr)}</span>` : '';
      return `<li${i === 0 || isLast ? ' class="here"' : ''}>
        <span class="n">${i + 1}</span>
        <span class="s">${stopName(code)}</span>
        <span class="t">${showArr}</span>
        <span class="t">${showDep}${stay ? ' ' + stay : ''}</span>
      </li>`;
    })
    .join('');
  modal.hidden = false;
  lastFocus = document.activeElement;
  document.body.style.overflow = 'hidden';
  // 焦点给面板本身，不要给关闭按钮：
  // 某些浏览器（Safari / 部分内嵌内核）回车是在 keyup 时才「点击」聚焦元素，
  // 若此刻焦点落在 ✕ 上，弹窗会在松手的瞬间被自己关掉——表现就是「输入框清空了但没弹窗」。
  const panel = modal.querySelector('.tm-panel');
  const focusTarget = panel || modal.querySelector('.tm-x');
  if (focusTarget) setTimeout(() => focusTarget.focus(), 0);
  return true;
}
let lastFocus = null;

function closeTrain() {
  const m = $('#trainModal');
  if (!m || m.hidden) return;
  m.hidden = true;
  document.body.style.overflow = '';
  if (lastFocus && lastFocus.focus) lastFocus.focus();
  lastFocus = null;
}

/* 弹窗打开时把 Tab 关在面板里 */
function trapTab(e) {
  const m = $('#trainModal');
  if (!m || m.hidden || e.key !== 'Tab') return;
  const f = m.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (!f.length) return;
  const first = f[0];
  const last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}
function bindTrainDialog() {
  const modal = $('#trainModal');
  if (!modal) return;
  modal.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) closeTrain();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeTrain();
    else trapTab(e);
  });
  // 键盘：Enter / 空格 触发可点元素
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest('.rcard, .rtrain, [data-train]');
    if (!el || el.tagName === 'A' || el.tagName === 'BUTTON') return;
    e.preventDefault();
    el.click();
  });

  // 全站任何带 data-train 的车次号都能点
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-train]');
    if (!el) return;
    const ok = openTrain(el.dataset.train);
    if (!ok) return;
    e.preventDefault();
    e.stopPropagation();
  });
  const q = $('#trainQuery');
  if (q) {
    const tip = $('#tqTip');
    let tipTimer = 0;
    const go = () => {
      const raw = q.value.trim();
      if (!raw) return;
      let opened = false;
      let stale = false;
      try {
        opened = openTrain(raw);
      } catch (err) {
        // 弹窗节点缺失＝页面还是旧版本，把异常变成一句人话
        stale = true;
        console.error('[trainQuery]', err);
      }
      if (opened) {
        q.value = '';
        q.blur();
        if (tip) tip.hidden = true;
        return;
      }
      // 找不到 / 页面过期：原地给一句话，不用弹窗打断
      if (tip) {
        tip.textContent = stale
          ? '页面是旧版本，请强制刷新（Ctrl+Shift+R）'
          : `没有「${raw.toUpperCase()}」这趟车`;
        tip.hidden = false;
        clearTimeout(tipTimer);
        tipTimer = setTimeout(() => { tip.hidden = true; }, 2400);
      }
      const box = q.closest('.tq');
      if (box) {
        box.classList.add('bad');
        setTimeout(() => box.classList.remove('bad'), 500);
      }
    };
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  }
}

/* ---------- 回到顶部 ---------- */
function bindToTop() {
  const btn = $('#toTop');
  if (!btn) return;
  let tick = false;
  const sync = () => {
    tick = false;
    btn.hidden = window.scrollY < 600;
  };
  window.addEventListener(
    'scroll',
    () => {
      if (!tick) {
        tick = true;
        requestAnimationFrame(sync);
      }
    },
    { passive: true }
  );
  btn.addEventListener('click', () => {
    const soft = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: soft ? 'auto' : 'smooth' });
  });
  sync();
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
  if (state.sort !== 'dep') p.set('sort', state.sort);
  if (state.hub) p.set('hub', state.hub);
  {
    const sel = ['0', '1', '2', '3'].filter((k) => state.trSel.has(k));
    if (sel.join(',') !== '0,1') p.set('tr', sel.join(','));
  }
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
  if (p.get('sort') && ['dep', 'arr', 'dur', 'tr'].includes(p.get('sort'))) {
    state.sort = p.get('sort');
    $('#sort').value = state.sort;
  }
  if (p.get('hub')) state.hub = p.get('hub');
  if (p.get('tr')) {
    const keys = p.get('tr').split(',').filter((k) => ['0', '1', '2', '3'].includes(k));
    if (keys.length) state.trSel = new Set(keys);
    syncTrChips();
  }
  if (p.get('day')) {
    state.day = Number(p.get('day')) || 0;
    document.querySelectorAll('#dayChips .chip').forEach((c) => setChip(c, Number(c.dataset.d) === state.day));
  }
}

/** 给「看一座城」用的票价查询：按车次号 + 起讫站码算，保证两处口径一致 */
window.__fareFor = (code, fromCode, toCode) => {
  const t = trainIndexOf().get(String(code || '').toUpperCase());
  if (!t) return null;
  const s = t.s;
  const bi = s.findIndex((x) => x[0] === fromCode);
  let ai = -1;
  for (let k = bi + 1; k < s.length; k++) if (s[k][0] === toCode) { ai = k; break; }
  if (bi < 0 || ai <= bi) return null;
  const f = fareOf(t, bi, ai);
  if (!f) return null;
  return { price: Math.round(f.price), km: Math.round(f.km), seat: f.seat };
};

boot().catch((e) => {
  document.querySelector('#list').innerHTML =
    `<div class="empty">数据加载失败：${e.message}</div>`;
});
