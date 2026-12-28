/* 车次罗盘 —— 按「始发地 / 目的地 / 出发时间窗 / 到达时间窗」筛直达车次 */

// 新规解释只作出行提示。保留的旧号与调图后的新号可能共用字母。
const PREFIX = {
  G: ['高铁', '高速动车组', '350'],
  T: ['看日期', '高速动车组', '300'],
  K: ['看日期', '高速动车组', '200–250'],
  X: ['高速', '更高速度等级预留', '350 以上'],
  D: ['动车', '动力集中动车组', '≤200'],
  C: ['城际', '城际动车组', '≤200'],
  S: ['市郊', '市郊（域）列车', '≤160'],
  Z: ['普速', '普速 · 快速旅客列车', '160'],
  N: ['普速', '普速 · 快速旅客列车', '140'],
  V: ['普速', '普速 · 快车或慢车', '120'],
  Y: ['旅游', '普速旅游列车', ''],
};
const ORDER = ['G','T','K','X','D','C','S','Z','N','V','Y'];
const guideGroups = [['高速旅客列车','GTKX'],['动车、城际与市郊','DCS'],['普速与旅游','ZNVY']];
function prefixName(t) {
  if (t==='T' || t==='K') return t+' 字头 · 注意改号';
  if (t==='D') return '动车组';
  return PREFIX[t]?.[1] || t;
}
function openGuide(letter) {
  const dialog=$('#prefixGuide');
  const selected=Object.hasOwn(PREFIX,letter) ? letter : '';
  $('#guideTitle').textContent=selected ? selected+' 字头怎么看？' : '看懂车次字头';
  const row=t=>{
    const [,name,speed]=PREFIX[t];
    return `<div class="prefix-row${selected===t?' current':''}"><b>${t}</b><span>${name}</span><small>${speed}</small></div>`;
  };
  $('#guideRows').innerHTML=guideGroups.map(([name,letters])=>
    `<h3>${name}<span>最高时速</span></h3>${[...letters].map(row).join('')}`).join('');
  const body=dialog.querySelector('.guide-body');
  body.querySelector('.prefix-summary')?.remove();
  if (selected) {
    const [,name,speed]=PREFIX[selected];
    const info=document.createElement('p');
    info.className='prefix-summary';
    info.textContent=selected+' · '+name+(speed?' · 最高时速 '+speed+' 公里':'')+
      ('GTKDCS'.includes(selected)?'（2026 年 12 月 28 日起）':'');
    body.prepend(info);
  }
  dialog.showModal();
  body.scrollTop=0;
}

// 统一按北京时间生成日期键，不依赖访客设备时区。
const railDate = (ms=Date.now()) => new Date(ms+8*3600000).toISOString().slice(0,10);
const compactDate = (date,today) => date.slice(0,4)===today.slice(0,4)
  ? date.slice(5).replace('-','/') : date.replaceAll('-','/');
function snapshotInfo(meta,now=Date.now()) {
  const today=railDate(now);
  const time=Date.parse(meta.generated);
  const stamp=Number.isFinite(time)?new Date(time+8*3600000).toISOString():'';
  const win=meta.window;
  const valid=s=>typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s));
  const hasWindow=valid(win?.from) && valid(win?.to) && win.from<=win.to;
  const span=(a,b)=>compactDate(a,today)+(a===b?'':'–'+compactDate(b,today));
  const ranges=[];
  for (const d of meta.sampleDates||[]) {
    const prev=ranges.at(-1);
    if (prev && Date.parse(d)-Date.parse(prev[1])===86400000) prev[1]=d;
    else ranges.push([d,d]);
  }
  const range=ranges.length?ranges.map(([a,b])=>span(a,b)).join('、'):hasWindow?span(win.from,win.to):'';
  const clock=stamp?stamp.slice(11,16):'';
  const short=stamp?compactDate(stamp.slice(0,10),today)+' '+clock:'';
  const full=stamp?stamp.slice(0,10).replaceAll('-','/')+' '+clock:'';
  let warning='';
  if (hasWindow && today>win.to) warning='开行样本截至 '+compactDate(win.to,today)+'，请到 12306 核对最新时刻。';
  else if (hasWindow && today<win.from) warning='今天不在采样范围内，行程按星期推算。';
  else if (meta.sampleDates && !meta.sampleDates.includes(today)) warning='今天暂无采样，按星期推算。';
  else if (stamp && now-time>=48*3600000) warning='本版时刻表已超过两天，请到 12306 核对实际开行情况。';
  return {today,short,full,range,warning};
}

function renderSnapshot() {
  const {today,short,full,range,warning}=snapshotInfo(DATA.meta);
  const preview=editions && travelDate && scheduleFor(travelDate)!==scheduleFor(today);
  const offline=!!window.__NIGHT_DATA__;
  $('#snapDate').textContent=short?(offline?'快照 ':'更新于 ')+short:'更新时间未知';
  $('#snapTime').textContent=full?'数据生成于 '+full+'（北京时间）':'未记录生成时间';
  $('#snapSample').textContent=range?'开行星期采样 '+range+'，用于推算每周哪几天开车。':'未记录开行采样日期。';
  $('#pairWeek').textContent=range?'按 '+range+' 的样本推算':'按计划时刻推算';
  $('#snapWarning').hidden=preview || !warning;
  $('#snapWarning').textContent=warning;
  return today;
}
function bindReference() {
  let day=renderSnapshot();
  const refresh=()=>{
    if (day===railDate()) {
      if ($('#snapWarning').textContent!==snapshotInfo(DATA.meta).warning) renderSnapshot();
      return;
    }
    if (editions && !travelDate && scheduleFor(day)!==scheduleFor(railDate())) {
      location.reload();
      return;
    }
    day=renderSnapshot();
    window.dispatchEvent(new Event('rail-day-change'));
  };
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,60000);
  for (const b of document.querySelectorAll('[data-guide]')) {
    b.addEventListener('click',()=>openGuide(b.dataset.guide));
  }
  const dialog=$('#prefixGuide');
  dialog.addEventListener('click',e=>{
    if (e.target!==dialog) return;
    const r=dialog.getBoundingClientRect();
    if (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) dialog.close();
  });
}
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
  sort: 'smart',
  policy: 'all',
};

let DATA = null;
let trainMap = null;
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
  for (const [city,codes] of Object.entries(CITY)) {
    PLACE.set(city,{codes:new Set(codes), city, kind:'city', name:city});
  }
  for (const [code,[name,city]] of Object.entries(ST)) {
    if (!name) continue;
    const exact = {codes:new Set([code]), city:city||name, kind:'station', name:name+'站'};
    PLACE.set(name+'站',exact);
    if (!PLACE.has(name)) PLACE.set(name,exact);
  }
}

const STATION_SEP = /[、,，+]/;
function stationPlaceOf(x) {
  const p = PLACE.get(x);
  if (p && p.kind === 'station') return p;
  const q = PLACE.get(x.endsWith('站') ? x : x + '站');
  return q && q.kind === 'station' ? q : null;
}

function resolvePlace(text) {
  const raw=String(text||'').replace(/[\s\u3000]+/g,'');
  if (!raw) return null;
  // 多站：「北京南、北京西」→ 同城多站的集合；必须都属于同一城市
  if (STATION_SEP.test(raw)) {
    const parts = raw.split(STATION_SEP).filter(Boolean);
    if (parts.length >= 2) {
      const ps = parts.map(stationPlaceOf);
      if (ps.every(Boolean) && ps.every((p) => p.city === ps[0].city)) {
        const codes = new Set();
        ps.forEach((p) => p.codes.forEach((c) => codes.add(c)));
        return { codes, city: ps[0].city, kind: 'stations', name: raw };
      }
      return null;
    }
  }
  if (raw.endsWith('站')) return PLACE.get(raw) || null;
  // “南平市”可查全市，“南平市站”仍是原始站名加站字。
  if (raw.endsWith('市') && PLACE.get(raw.slice(0,-1))?.kind==='city') return PLACE.get(raw.slice(0,-1));
  return PLACE.get(raw) || null;
}

function scopeHint(id,input,p) {
  const hint=document.getElementById(id);
  if (!hint) return;
  hint.textContent = !input ? '' : !p ? '请从候选中选择完整名称'
    : p.kind==='city' ? p.city+'全市 · '+p.codes.size+' 站'
    : p.kind==='stations' ? p.city+' · 已选 '+p.codes.size+' 站'
    : '仅 '+p.name;
  hint.dataset.kind=p?.kind || '';
  hint.title = p && p.kind === 'stations' ? [...p.codes].map((c) => ST[c]?.[0] || '').filter(Boolean).sort((a,b)=>a.localeCompare(b,'zh')).join('、') : '';
}

/* ---------- 城市 / 车站两级选择面板 ---------- */
const PICK = { side: null, level: 'city', city: null, checked: new Set(), q: '' };
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pickEl = (side) => ({
  input: $(side === 'from' ? '#fromCity' : '#toCity'),
  panel: $(side === 'from' ? '#fromPanel' : '#toPanel'),
  btn: document.querySelector('[data-pick="' + side + '"]'),
});

function closePlacePicker(side) {
  const s = side || PICK.side;
  if (!s) return;
  const { panel, btn } = pickEl(s);
  if (panel) panel.hidden = true;
  if (btn) btn.setAttribute('aria-expanded', 'false');
  if (PICK.side === s) PICK.side = null;
}

function openPlacePicker(side) {
  const { panel, btn } = pickEl(side);
  if (!panel || !DATA) return;
  if (PICK.side === side && !panel.hidden) { closePlacePicker(side); return; }
  closePlacePicker();
  PICK.side = side;
  PICK.level = 'city';
  PICK.city = null;
  PICK.q = '';
  PICK.checked = new Set();
  panel.hidden = false;
  if (btn) btn.setAttribute('aria-expanded', 'true');
  renderPlacePanel();
  const q = panel.querySelector('.pp-q');
  if (q) q.focus();
}

function renderPlacePanel() {
  const { panel } = pickEl(PICK.side);
  if (!panel) return;
  const q = PICK.q.trim().toLowerCase();
  let html = '';
  if (PICK.level === 'city') {
    const cities = Object.keys(CITY)
      .filter((c) => !q || c.toLowerCase().includes(q))
      .sort((a, b) => a.localeCompare(b, 'zh'));
    html += '<div class="pp-head"><input class="pp-q" type="search" placeholder="搜城市或车站" autocomplete="off" value="' + escHtml(PICK.q) + '" aria-label="搜索城市或车站" /><button class="pp-close" type="button" data-pp-close>关闭</button></div>';
    html += '<div class="pp-tip">点城市＝该市所有车站；点「选站」可勾选具体车站，支持多选。</div>';
    if (cities.length) {
      html += cities.map((c) => '<div class="pp-cityrow"><button class="pp-city" type="button" data-city="' + escHtml(c) + '"><b>' + escHtml(c) + '</b><small>' + CITY[c].length + ' 站</small></button><button class="pp-stbtn" type="button" data-cityst="' + escHtml(c) + '">选站</button></div>').join('');
    }
    const hits = q ? Object.entries(ST).filter(([, [n]]) => n.toLowerCase().includes(q)).slice(0, 30) : [];
    if (hits.length) {
      html += '<div class="pp-sec">车站</div>' + hits.map(([c, [n, city]]) => '<button class="pp-sthit" type="button" data-station="' + escHtml(c) + '"><span>' + escHtml(n) + '</span><small>' + escHtml(city || '') + '</small></button>').join('');
    }
    if (!cities.length && !hits.length) html += '<div class="pp-empty">没有匹配的城市或车站</div>';
  } else {
    const codes = CITY[PICK.city] || [];
    const names = codes.slice().sort((a, b) => ST[a][0].localeCompare(ST[b][0], 'zh'));
    const filtered = q ? names.filter((c) => ST[c][0].toLowerCase().includes(q)) : names;
    html += '<div class="pp-head"><button class="pp-back" type="button" data-pp-back>← 城市</button><b class="pp-title">' + escHtml(PICK.city) + ' · ' + codes.length + ' 站</b><button class="pp-close" type="button" data-pp-close>关闭</button></div>';
    html += '<div class="pp-acts"><input class="pp-q" type="search" placeholder="搜这个城市里的车站" autocomplete="off" value="' + escHtml(PICK.q) + '" aria-label="搜索车站" /><button class="pp-act" type="button" data-pp-all>全选</button><button class="pp-act" type="button" data-pp-none>清空</button></div>';
    html += '<div class="pp-list">' + filtered.map((c) => '<label class="pp-st"><input type="checkbox" value="' + escHtml(c) + '"' + (PICK.checked.has(c) ? ' checked' : '') + ' /><span>' + escHtml(ST[c][0]) + '</span></label>').join('') + '</div>';
    if (!filtered.length) html += '<div class="pp-empty">这个城市里没有匹配的车站</div>';
    html += '<div class="pp-foot"><span class="pp-n">已选 ' + PICK.checked.size + ' 站</span><button class="pp-ok" type="button" data-pp-ok' + (PICK.checked.size ? '' : ' disabled') + '>确定</button></div>';
  }
  panel.innerHTML = html;
}

function applyPlaceValue(side, value) {
  const { input } = pickEl(side);
  if (!input) return;
  input.value = value;
  closePlacePicker(side);
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function confirmStationPick(side) {
  const all = CITY[PICK.city] || [];
  const codes = all.filter((c) => PICK.checked.has(c));
  if (!codes.length) return;
  let value;
  if (codes.length === all.length) value = PICK.city;
  else if (codes.length === 1) {
    const n = ST[codes[0]][0];
    const p = PLACE.get(n);
    value = p && p.kind === 'station' && p.codes.has(codes[0]) ? n : n + '站';
  } else {
    value = codes.map((c) => ST[c][0]).sort((a, b) => a.localeCompare(b, 'zh')).join('、');
  }
  applyPlaceValue(side, value);
}

function bindPlacePicker() {
  ['from', 'to'].forEach((side) => {
    const { panel, btn, input } = pickEl(side);
    if (!panel || !btn || !input) return;
    btn.addEventListener('click', () => openPlacePicker(side));
    input.addEventListener('input', () => { if (PICK.side === side) closePlacePicker(side); });
    panel.addEventListener('click', (e) => {
      if (e.target.closest('[data-pp-close]')) { closePlacePicker(side); return; }
      if (e.target.closest('[data-pp-back]')) { PICK.level = 'city'; PICK.q = ''; renderPlacePanel(); return; }
      const cityBtn = e.target.closest('[data-city]');
      if (cityBtn) { applyPlaceValue(side, cityBtn.dataset.city); return; }
      const stBtn = e.target.closest('[data-cityst]');
      if (stBtn) {
        PICK.city = stBtn.dataset.cityst;
        PICK.level = 'station';
        PICK.q = '';
        PICK.checked = new Set();
        const cur = resolvePlace(input.value);
        if (cur && cur.city === PICK.city && cur.kind !== 'city') cur.codes.forEach((c) => PICK.checked.add(c));
        renderPlacePanel();
        return;
      }
      const hit = e.target.closest('[data-station]');
      if (hit) {
        const c = hit.dataset.station;
        const n = ST[c][0];
        const p = PLACE.get(n);
        applyPlaceValue(side, p && p.kind === 'station' && p.codes.has(c) ? n : n + '站');
        return;
      }
      if (e.target.closest('[data-pp-all]')) { (CITY[PICK.city] || []).forEach((c) => PICK.checked.add(c)); renderPlacePanel(); return; }
      if (e.target.closest('[data-pp-none]')) { PICK.checked.clear(); renderPlacePanel(); return; }
      if (e.target.closest('[data-pp-ok]')) { confirmStationPick(side); return; }
    });
    panel.addEventListener('change', (e) => {
      const cb = e.target.closest('input[type="checkbox"]');
      if (!cb) return;
      if (cb.checked) PICK.checked.add(cb.value); else PICK.checked.delete(cb.value);
      const n = panel.querySelector('.pp-n');
      if (n) n.textContent = '已选 ' + PICK.checked.size + ' 站';
      const ok = panel.querySelector('[data-pp-ok]');
      if (ok) ok.disabled = !PICK.checked.size;
    });
    panel.addEventListener('input', (e) => {
      const q = e.target.closest('.pp-q');
      if (!q) return;
      PICK.q = q.value;
      const pos = q.selectionStart;
      renderPlacePanel();
      const nq = panel.querySelector('.pp-q');
      if (nq) { nq.focus(); try { nq.setSelectionRange(pos, pos); } catch (err) { /* 忽略 */ } }
    });
  });
  document.addEventListener('click', (e) => {
    if (!PICK.side) return;
    // 面板重渲染后，被点的按钮已脱离文档，此时不算「点到外面」
    if (!e.target.isConnected) return;
    if (!e.target.closest('.place-field')) closePlacePicker();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && PICK.side) closePlacePicker();
  });
}

/* ---------- 换乘（只中转一次） ---------- */
// 换乘缓冲：站级基础值之外，按「敢不敢追」再加减几分钟
const XFER_BUF = { cautious: 15, normal: 0, rush: -5 };
const XFER_NAME = { cautious: '保守', normal: '标准', rush: '赶时间' };
const MAX_WAIT = window.RS.MAX_WAIT;  // 等车超过 6 小时就不列了

/** 站级换乘表 + 当前缓冲档位；表来自 data/app.json 的 xfer */
function xferOpt() {
  const x = (DATA && DATA.xfer) || { baseSame: 12, baseDiff: 60, same: {}, diff: {} };
  return { ...x, policy:state.policy, buf: XFER_BUF[state.buf] || 0 };
}
/** 从 A 站到 B 站（同站则 A===B）至少留的分钟数 */
function minGapAt(arrCode, depCode) {
  const f = window.RS && window.RS.gapFor;
  return f ? f(xferOpt(), arrCode, depCode, 12, 60) : arrCode === depCode ? 12 : 60;
}

// 先按真实上车站、出行日和发车窗筛选，再做任何去重。
function* departures(place) {
  for (const packed of CIX[place.city] || []) {
    const ti = packed >> 8, si = packed & 255;
    const t = DATA.trains[ti], [code,,d] = t.s[si];
    if (d == null || !place.codes.has(code) || !state.types.has(t.t)) continue;
    const dep = lm(d);
    if (!inRange(dep, ...state.dep) || !window.RS.runsOn(t, si, dep, state.day)) continue;
    yield {ti, si, t, dep, offset: dep - d};
  }
}

function findDirect(fromPlace, toPlace) {
  const out = [], seen = new Set();
  for (const {ti, si:i, t, dep, offset} of departures(fromPlace)) {
    if (seen.has(t.n || ti)) continue;
    for (let j=i+1; j<t.s.length; j++) {
      const [code, a] = t.s[j];
      if (!toPlace.codes.has(code) || a == null || !inRange(lm(a), ...state.arr)) continue;
      const arr = a + offset;
      if (arr <= dep) continue;
      out.push({t, i, j, dep, arr, dur:arr-dep});
      seen.add(t.n || ti);
      break;
    }
  }
  return out;
}

function findTransfers(fromPlace, toPlace) {
  const next = new Map(), best = new Map();
  const xfer = xferOpt();
  const {gapFor, runsOn, canTransfer, costOfHop} = window.RS;
  const allow=code=>canTransfer(code,fromPlace.codes,toPlace.codes);
  // 反向建第二程索引。目标城市内可能有多个符合到达窗的停站。
  for (const packed of CIX[toPlace.city] || []) {
    const ti = packed >> 8, j = packed & 255;
    const t = DATA.trains[ti], [toCode, a] = t.s[j];
    if (!state.types.has(t.t) || !toPlace.codes.has(toCode) || a == null || !inRange(lm(a), ...state.arr)) continue;
    for (let k=0; k<j; k++) {
      const [code,,d] = t.s[k], city = ST[code]?.[1];
      if (d == null || a <= d || !city || !allow(code)) continue;
      if (!next.has(city)) next.set(city, []);
      next.get(city).push({ti, k, j, code, toCode, clock:lm(d), dur:a-d});
    }
  }
  for (const events of next.values()) events.sort((a,b)=>a.clock-b.clock);

  for (const {ti, si, t:t1, dep:dep1, offset} of departures(fromPlace)) {
    for (let k=si+1; k<t1.s.length; k++) {
      const [arrCode,a] = t1.s[k];
      if (a == null || a+offset<=dep1) continue;
      // 可在抵达目的地之前换快车，抵达后不再绕路。
      if (toPlace.codes.has(arrCode)) break;
      if (!allow(arrCode)) continue;
      const city = ST[arrCode]?.[1], events = next.get(city);
      if (!events) continue;
      const arr = a + offset, clock = lm(arr);
      const lg = {ti, si, k, city, arrCode, arr, dep1};
      let lo=0, hi=events.length;
      while (lo<hi) {
        const mid=(lo+hi)>>1;
        if (events[mid].clock<clock) lo=mid+1; else hi=mid;
      }
      // 按钟面环形扫描，过零点后仍按旅客的绝对分钟计算开行日。
      for (let i=lo; i<lo+events.length; i++) {
        const e = events[i % events.length];
        const wait = e.clock - clock + (i >= events.length ? 1440 : 0);
        if (wait > MAX_WAIT) break;
        if (window.RS.sameTrain(t1,DATA.trains[e.ti])) continue;
        const need = gapFor(xfer,arrCode,e.code,12,60);
        if (wait < need) continue;
        const t2 = DATA.trains[e.ti], dep2 = arr + wait;
        if (!runsOn(t2,e.k,dep2,state.day)) continue;
        const total = dep2 + e.dur - dep1, key = ti * DATA.trains.length + e.ti;
        const old = best.get(key);
        const cross = arrCode!==e.code, slack = wait-need;
        if (old && (old.total<total || (old.total===total &&
          (old.cross<cross || (old.cross===cross && old.slack>=slack))))) continue;
        const cost = total + costOfHop(xfer,arrCode,e.code,arr,dep2,slack);
        best.set(key,{t1,lg,t2,k2:e.k,j:e.j,wait,total,city,toCode:e.toCode,cross,slack,cost});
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
  for (const arr of byCity.values()) arr.sort((x, y) => x.total-y.total || x.cross-y.cross || y.slack-x.slack);
  const hubs = [...byCity.entries()].sort((x, y) => x[1][0].total - y[1][0].total);

  // 先保留全局最快和综合推荐靠前的接法，再补足中转城市的多样性。
  const selected = new Set();
  if (hubs.length) selected.add(hubs[0][1][0]);
  const ranked = all.slice().sort((x,y)=>x.cost-y.cost || x.total-y.total);
  for (const p of ranked.slice(0,5)) selected.add(p);
  for (const [,arr] of hubs) {
    if (selected.size>=14) break;
    selected.add(arr[0]);
  }
  for (const p of ranked) {
    if (selected.size>=14) break;
    selected.add(p);
  }
  const picked=[...selected].sort((a,b)=>a.total-b.total);

  return {
    list: picked,
    // 每组车次只算已通过过滤的最快接法。
    // 首页按用时和中转地精选，全部组合可按中转城市展开。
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

// 每个页面只让一张图进入搜索核和 Worker，切图时保留地点、时间窗和筛选参数。
let editions=null, travelDate='', boundary='', alternateMap=null;
function scheduleFor(date) {
  return !editions || date>=boundary ? 'current':'previous';
}
function showMapNotice() {
  const today=railDate();
  if (boundary!=='2026-12-28' || today<'2026-12-28' || today>'2026-12-29') return;
  const dialog=$('#mapNotice'), key='compass:notice:'+boundary;
  if (!dialog.showModal || dialog.open || document.querySelector('dialog[open]')) return;
  try { if (localStorage.getItem(key)===today) return; } catch {}
  const preview=$('#previewMap');
  const range=snapshotInfo(editions.current.meta).range;
  $('#noticeRange').textContent=range?'新图采样 '+range+'。':'';
  preview.onclick=()=>{
    dialog.close();
    const input=$('#travelDate');
    input.focus();
    try { input.showPicker?.(); } catch {}
  };
  dialog.showModal();
  try { localStorage.setItem(key,today); } catch {}
}

function changeDate(date) {
  const u=new URL(location.href);
  if (date) u.searchParams.set('date',date); else u.searchParams.delete('date');
  u.searchParams.delete('day');
  u.searchParams.delete('train');
  location.assign(u.href);
}
// 每个星期几取离出行日期最近的可用样本，缺日不能导致后面的日期错位。
function applySamples(active,date) {
  if (!active.samples) return;
  const {dates,masks}=active.samples;
  active.meta.window={from:dates[0],to:dates.at(-1)};
  active.meta.sampleDates=dates;
  if (!dates.includes(date)) return;
  const nearest=new Map();
  const distance=d=>Math.abs(Date.parse(d)-Date.parse(date));
  dates.forEach((d,i)=>{
    const wd=new Date(d).getUTCDay()||7;
    if (!nearest.has(wd) || distance(d)<distance(dates[nearest.get(wd)])) nearest.set(wd,i);
  });
  if (nearest.size!==7) return;
  active.trains=active.trains.filter(t=>{
    const mask=masks[t.n];
    if (mask===0) return true; // 未观测到底稿车，沿用原有星期推算
    if (mask===undefined) { delete t.m; return true; }
    const days=[...nearest.keys()].filter(wd=>mask & (1<<nearest.get(wd)));
    if (!days.length) return false;
    if (days.length===7) delete t.m;
    else t.m=days.sort((a,b)=>a-b);
    return true;
  });
}
function observedNote(meta,date,now=Date.now()) {
  const ms=Date.parse(meta.observed?.[date]);
  if (!Number.isFinite(ms)) return '';
  const stamp=new Date(ms+8*3600000).toISOString();
  const label=compactDate(stamp.slice(0,10),railDate(now))+' '+stamp.slice(11,16);
  return ' · 该日车次清单采于 '+label+'（北京时间）'+(now-ms>=48*3600000?'，已超过两天，请核对 12306':'');
}
function selectEdition(pack) {
  if (!pack.previous) return pack;
  const {previous,...current}=pack;
  editions={previous,current};
  boundary=current.meta.effectiveFrom;
  const requested=new URLSearchParams(location.search).get('date');
  if (/^\d{4}-\d\d-\d\d$/.test(requested) && Number.isFinite(Date.parse(requested)) &&
      new Date(requested).toISOString().slice(0,10)===requested) travelDate=requested;
  const edition=scheduleFor(travelDate || railDate());
  const active=editions[edition];
  applySamples(active,travelDate);
  $('#edition').hidden=false;
  const input=$('#travelDate');
  input.value=travelDate;
  input.onchange=()=>changeDate(input.value);
  $('#todayMap').onclick=()=>changeDate('');
  const w=active.meta.window;
  const estimated=travelDate && (travelDate<w.from || travelDate>w.to);
  const missing=travelDate && active.samples && !active.samples.dates.includes(travelDate);
  $('#editionNote').textContent=(edition==='previous'?'12 月 27 日及以前 · 旧图':'12 月 28 日起 · 新图')+
    (estimated?' · 超出样本，按星期推算':missing?' · 当天暂无样本，按星期推算':travelDate?' · 按上车星期筛选':' · 未选日期，显示本图各星期的车次')+
    (travelDate && !estimated && !missing?observedNote(active.meta,travelDate):'')+
    '。跨调图日的夜车和换乘请核对 12306。';
  return active;
}

// 提醒按北京时间到期，与用户选择的出行日期无关。
function bindSpringNotice() {
  const notice=$('#springNotice');
  const end=Date.parse('2027-02-24T00:00:00+08:00');
  let timer;
  function refresh() {
    clearTimeout(timer);
    const left=end-Date.now();
    notice.hidden=left<=0;
    if (left>0) timer=setTimeout(refresh,Math.min(left,86400000));
  }
  refresh();
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('pageshow',refresh);
}

async function boot() {
  bindSpringNotice();
  let d = window.__NIGHT_DATA__;
  if (!d) {
    const snap = document.querySelector('#snapDate');
    if (snap) snap.textContent = '读取中';
    d = await loadAppData();
  }
  d=selectEdition(d);
  DATA = d;
  trainMap = null;
  ST = d.stations;
  CITY = d.cities;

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

  bindReference();
  $('#trainCount').textContent = d.meta.trainCount || d.trains.length;
  $('#cityCount').textContent = Object.keys(d.cities).length;

  const dl = $('#cityList');
  const names=[...new Set([...PLACE.values()].map(p=>p.name))];
  names.sort((a,b)=>a.localeCompare(b,'zh'));
  const opts=document.createDocumentFragment();
  for (const name of names) {
    const p=PLACE.get(name);
    const opt=document.createElement('option');
    opt.value=name;
    opt.label=p.kind==='city' ? '全市 · '+p.codes.size+' 站' : p.city+' · 单站';
    opts.appendChild(opt);
  }
  dl.replaceChildren(opts);

  enhanceA11y();
  watchA11y();
  applyTheme();
  bindEvents();
  bindPlacePicker();
  bindTabs();
  bindToTop();
  bindTrainDialog();
  const tq = $('#trainQuery');
  if (tq) tq.disabled = false;
  readURL();
  if(travelDate){
    state.day=new Date(travelDate).getUTCDay()||7;
    document.querySelectorAll('#dayChips .chip').forEach(c=>setChip(c,Number(c.dataset.d)===state.day));
  }
  window.dispatchEvent(new CustomEvent('data-ready', { detail: d }));
  search();
  // 深链接：?train=D94 直接打开这趟车的经停表，省去打字与时序问题
  const wantTrain = new URLSearchParams(location.search).get('train');
  if (wantTrain) openTrain(wantTrain);
  else showMapNotice();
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
    if (travelDate) {
      const date=new Date(travelDate), wd=date.getUTCDay()||7;
      const next=Number(b.dataset.d);
      if (next===wd) return;
      changeDate(next?new Date(date.getTime()+(next-wd)*86400000).toISOString().slice(0,10):'');
      return;
    }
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
    .map((t) => `<button class="chip on" type="button" data-t="${t}" aria-pressed="true" title="${prefixName(t)}"><b>${t}</b>${PREFIX[t] ? `<span>${PREFIX[t][0]}</span>` : ''}</button>`)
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
  const count=$('#cityCount');
  if (DATA) count.textContent=tab==='city' && count.dataset.radar ? count.dataset.radar : Object.keys(DATA.cities).length;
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
  if (tab === 'pair' && state.from && state.to) search();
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
  setTab(new URLSearchParams(location.search).get('tab') || 'pair');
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

  ['#fromCity', '#toCity'].forEach((s) => {
    $(s).addEventListener('input', debounce(sync, 220));
    $(s).addEventListener('change', sync);
  });
  ['#depFrom', '#depTo', '#arrFrom', '#arrTo'].forEach((s) =>
    $(s).addEventListener('change', sync)
  );

  $('#sort').addEventListener('change', () => {
    state.sort = $('#sort').value;
    state._cap=60;
    if (state._items) paintItems();
    writeURL();
  });

  $('#xPolicy').addEventListener('change', () => {
    state.policy=$('#xPolicy').value;
    sync();
  });

  $('#examples').addEventListener('click', e => {
    const route = e.target.closest('[data-route]')?.dataset.route;
    if (!route) return;
    const [from,to,tr] = route.split(',');
    $('#fromCity').value = from;
    $('#toCity').value = to;
    $('#depFrom').value = $('#arrFrom').value = '00:00';
    $('#depTo').value = $('#arrTo').value = '23:59';
    $('#sort').value = 'smart';
    state.policy=$('#xPolicy').value='all';
    state.buf='normal';
    document.querySelectorAll('#xgChips .chip').forEach(c=>setChip(c,c.dataset.xg==='normal'));
    if (route==='杭州东,上海站,1') {
      $('#depFrom').value=$('#depTo').value='06:08';
      $('#arrFrom').value=$('#arrTo').value='07:37';
    }
    if (route==='长沙站,张家界西,1') {
      $('#depFrom').value=$('#depTo').value='16:09';
      $('#arrFrom').value=$('#arrTo').value='20:04';
    }
    state.hub = '';
    state.day = travelDate ? new Date(travelDate).getUTCDay()||7 : 0;
    state.trSel = new Set(tr.split('+'));
    document.querySelectorAll('#dayChips .chip').forEach(c=>setChip(c,Number(c.dataset.d)===state.day));
    document.querySelectorAll('#typeChips .chip').forEach(c=>{ state.types.add(c.dataset.t); setChip(c,true); });
    syncTrChips();
    sync();
    $('#sumN').scrollIntoView({block:'center'});
  });

  $('#swapBtn').addEventListener('click', () => {
    const a = $('#fromCity').value;
    $('#fromCity').value = $('#toCity').value;
    $('#toCity').value = a;
    sync();
  });

  // 换乘城市 chip 是随结果重绘的，用事件委托
  $('#list').addEventListener('click', (e) => {
    if (e.target.closest('[data-more]')) { state._cap += 60; paintItems(); return; }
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
  // 即使新查询不再要求深搜，也要使旧 Worker 回调失效。
  ++deepSeq;
  deepPending = false;
  workerPending.clear();
  state._items = null;
  state._cap = 60;
  state._paint = null;
  const list = $('#list');
  const PA = resolvePlace(state.from);
  const PB = resolvePlace(state.to);
  const A = PA ? PA.codes : new Set();
  const B = PB ? PB.codes : new Set();

  scopeHint('fromHint',state.from,PA);
  scopeHint('toHint',state.to,PB);
  $('#sumTip').textContent='';
  if (!PA || !PB || (A.size===B.size && [...A].every(c=>B.has(c)))) {
    state.hub='';
    writeURL();
  }
  if (!state.from || !state.to) {
    $('#sumN').textContent = 0;
    $('#sumT').textContent = '请输入始发地和目的地';
    $('#sumTip').textContent = '';
    list.innerHTML = `<div class="empty"><span class="big">🧭</span>
      填写始发地和目的地，或点上面的示例试查。<br />
      输入「上海」搜全市，输入「上海站」只搜本站。</div>`;
    return;
  }
  if (PA && PB && PA.codes.size === PB.codes.size && [...PA.codes].every((c) => PB.codes.has(c))) {
    $('#sumN').textContent = 0;
    $('#sumT').textContent = '始发地与目的地相同';
    $('#sumTip').textContent = '';
    list.innerHTML = `<div class="empty"><span class="big">🤔</span>出发和到达的范围相同，请选择不同的车站或城市。</div>`;
    return;
  }
  if (!A.size || !B.size) {
    $('#sumN').textContent = 0;
    $('#sumT').textContent = '没找到这个地名';
    list.innerHTML = `<div class="empty"><span class="big">📍</span>
      没有匹配到完整的城市或车站名称。<br />
      城市名和车站名都能查，比如「苏州」「上海虹桥」「金山卫」。</div>`;
    return;
  }

  const sel = state.trSel;
  const wantDirect = sel.has('0'), want1 = sel.has('1');
  const want2 = sel.has('2'), want3 = sel.has('3'), wantDeep = want2 || want3;
  const out = wantDirect ? findDirect(PA, PB) : [];
  const key = JSON.stringify([PA.name,PB.name,state.dep,state.arr,state.day,state.buf,state.policy,[...state.types]]);
  if (want1 && state._singleKey !== key) {
    state._single = findTransfers(PA, PB);
    state._singleKey = key;
  }
  const trRes = want1 ? state._single : {list:[], hubs:[], byCity:new Map()};
  if (!trRes.byCity.has(state.hub)) state.hub = '';
  const tr = trRes.list;

  const base = `${state.from} → ${state.to}`;
  const dayTag = state.day ? ` · 周${'一二三四五六日'[state.day - 1]}` : '';
  // 汇总数字与列表条数保持一致（列表里就是这么多条）。
  // 换 1 次的去重组合总数放在上面的说明行里，不混进汇总。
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
  if (state.hub) fastest = trRes.byCity.get(state.hub)[0].total;
  writeURL();
  paintSum(fastest, { t2: want2, t3: want3 });

  const parts = [];

  // 换 1 次的城市筛选（只在勾了「换 1 次」时有意义）
  let hubFilterCity = '';
  if (want1 && trRes.hubs.length) {
    const hubs = trRes.hubs;
    hubFilterCity = state.hub && hubs.some((h) => h.city === state.hub) ? state.hub : '';
    const more = trRes.total > tr.length ? `，按中转城市精选 ${tr.length} 种` : '';
    parts.push(
      `<div class="sec">换 1 次可经由 ${hubs.length} 个城市中转 · 共 ${trRes.total} 种组合${more}<span class="sectip">可按城市筛选</span></div>`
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
      这两个地点、这段时间窗里，没有你勾选的这几类车次。<br />
      ${state.policy==='all' ? '试试放宽时间窗，或者把「换 2 次」也勾上。' : '已启用换站限制，可以调整「异站换乘」或放宽时间窗。'}</div>`;
    return;
  }

  parts.push(`<div id="listHead" class="list"></div>`);
  list.innerHTML = parts.join('');
  deepPending = !!wantDeep;
  paintItems();
  if (wantDeep) kickDeep(PA, PB, want2, want3, paintSum);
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
  for (const it of items) it.cost=it.k===0 ? it.dur : it.k===1 ? it.p.cost : it.j.cost;
  if (state.sort==='smart') items.sort((a,b)=>a.cost-b.cost || a.k-b.k || a.dur-b.dur || a.dep-b.dep);
  else if (state.sort === 'tr') items.sort((a, b) => a.k - b.k || a.dur - b.dur);
  else if (state.sort === 'dur') items.sort((a, b) => a.dur - b.dur || a.k - b.k);
  else if (state.sort === 'arr') items.sort((a, b) => a.arr - b.arr || a.k - b.k);
  else items.sort((a, b) => a.dep - b.dep || a.k - b.k);

  // 选中中转城市时，汇总行改成「仅经 X 中转」，数字用筛选后的条数
  state._visible = items;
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

  const CAP = state._cap || 60;
  const head = document.getElementById('listHead');
  if (!head) return;
  head.innerHTML = items.length
    ? items
        .slice(0, CAP)
        .map((it) => renderTrip(it))
        .join('') + (items.length > CAP ? `<button class="chip more" type="button" data-more>继续显示（剩 ${items.length - CAP} 条）</button>` : '')
    : deepPending
      ? `<div class="empty computing"><span class="big">⏳</span>正在算换 2 / 3 次的方案，直达和换 1 次的结果已经出来了。</div>`
      : `<div class="empty"><span class="big">🛤️</span>这两个地点、这段时间窗里，没有你勾选的这几类车次。</div>`;
}

function renderTrip(it) {
  const st = (code) => (ST[code] ? ST[code][0] : code);
  const endName=code=>st(code)+(ST[code]?.[0]===ST[code]?.[1]?'站':'');
  let legs;
  let extra = '';

  if (it.k === 0) {
    const o = it.o;
    const s = o.t.s;
    legs = [
      { train: o.t, si:o.i, k:o.j, boardCode: s[o.i][0], alightCode: s[o.j][0], depAbs: o.dep, arrAbs: o.arr },
    ];
    extra = `经停 ${s.length} 站 · 全程 ${st(s[0][0])} → ${st(s[s.length - 1][0])}`;
  } else if (it.k === 1) {
    const p = it.p;
    const dep = p.lg.dep1;
    const arr = dep + p.total;
    const arr1 = p.lg.arr;
    legs = [
      { train: p.t1, si:p.lg.si, k:p.lg.k, boardCode: p.t1.s[p.lg.si][0], alightCode: p.t1.s[p.lg.k][0], depAbs: dep, arrAbs: arr1 },
      { train: p.t2, si:p.k2, k:p.j, boardCode: p.t2.s[p.k2][0], alightCode: p.toCode, depAbs: arr1 + p.wait, arrAbs: arr },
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
    const src=window.RS.sourceFor(DATA.xfer,g.alightCode,legs[i+1].boardCode);
    const capped = src === 'model' && !!(DATA.xfer && DATA.xfer.modelCap && need >= DATA.xfer.modelCap);
    hops.push({
      src,
      capped,
      name: (cross ? '换站 · ' : '') + st(g.alightCode) + (cross ? ' ⇢ ' + st(legs[i + 1].boardCode) : ''),
      time: hm(g.arrAbs) + ' → ' + hm(legs[i+1].depAbs) + (Math.floor(legs[i+1].depAbs/1440)>Math.floor(g.arrAbs/1440) ? ' 次日' : ''),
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
  const foot = cities.length ? `经 ${cities.join(' · ')}` : extra;
  // 每一段「箭头上是方向，箭头下车次号」，换乘站作为胶囊夹在两段之间
  let flow = `<span class="endpoint"><b>${hm(dep % 1440)}</b><span class="sn">${endName(legs[0].boardCode)}</span></span>`;
  legs.forEach((g, i) => {
    const code = window.RS.boardingCode(g.train,g.si);
    const names = window.RS.trainCodes(g.train).join('/');
    const codeHTML = code.split('/').join('/<wbr>');
    flow += `<span class="leg" title="${names}"><i>→</i><em data-train="${g.train.bc?.[g.si] || g.train.c}">${codeHTML}</em></span>`;
    if (i < hops.length) {
      const h = hops[i];
      // 余量 = 实际等待 − 该站最少接续时间；≤5 分标「紧」，让人自己判断追不追
      const slack =
        h.slack >= 0
          ? `<i class="slack${h.slack <= 5 ? ' tight' : ''}">${h.slack ? '余 ' + h.slack + ' 分' : '刚好'}</i>`
          : '';
      const source={manual:'站对设定',model:'距离估算'}[h.src];
      // 按距离估算的结果若触到 120 分上限，余量只是「估算」；实际可能更久
      const margin = h.capped ? '<i class="slack'+(h.slack<=5?' tight':'')+'">估算余 '+h.slack+' 分</i>' : slack;
      const detail = source ? '<small class="gap-info">'+source+(h.capped?' · 120 分封顶，实际可能更久':'')+'</small>' : '';
      flow += `<span class="hop"><span class="stop-pair">${h.name}</span><em class="connection">${h.time}</em><em>等 ${durText(h.wait)} · 预留 ${h.need} 分</em>${margin}${detail}</span>`;
    }
  });
  flow += `<span class="endpoint"><b>${hm(arr % 1440)}${arrDay ? `<small>+${arrDay}</small>` : ''}</b><span class="sn">${endName(legs[legs.length - 1].alightCode)}</span></span>`;

  const isTop=state.sort==='smart' && !deepPending && state._visible?.[0]===it;
  const known=hops;
  const cappedSome=known.some(h=>h.capped);
  const reason=it.k===0 ? '直达，无需换车' :
    (hops.every(h=>h.src==='same')?'全程同站换乘':'含异站换乘')
    + (known.length ? ' · 最小'+(cappedSome?'估算':'')+'余量 '+Math.min(...known.map(h=>h.slack))+' 分' : '');
  const tight=known.some(h=>h.slack<=5);
  const banner=isTop && tight ? '<div class="rank-note uncertain">接续偏紧 · '+reason+'</div>'
    : isTop ? '<div class="rank-note"><strong>综合优先</strong>'+reason+'</div>':'';

  return `<article class="trip2 lv${it.k}${isTop&&!tight?' first-choice':''}">
    <div class="badge">${label}</div>
    <div class="body">
      ${banner}<div class="times">${flow}</div>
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
  const returnRounds=[...state.trSel].filter(v=>v==='2'||v==='3').map(v=>Number(v)+1);
  const r = DATA._router.search(PA.codes, PB.codes, {
    depWin: state.dep, arrWin: state.arr, types: state.types.size ? state.types : null,
    day: state.day, xfer: xferOpt(), returnRounds, rounds: state.trSel.has('3') ? 4 : 3,
  });
  return {list:r.journeys};
}

let deepSeq = 0;
let deepPending = false; // 换 2/3 次是否正在计算（决定空状态怎么显示）
let deepWorker = null;
let workerReq = 0;
const workerPending = new Map();

/** 初始化网页版或离线版 Worker，若不可用则回退到页面计算 */
const DEEP_WORKER_ENABLED = true; // 深度计算放 Worker，主线程不冻结
function getDeepWorker() {
  if (!DEEP_WORKER_ENABLED) return null;
  if (location.protocol === 'file:' && !window.__ROUTER_WORKER__) return null;
  if (deepWorker) return deepWorker;
  try {
    if (window.__ROUTER_WORKER__) {
      const url = URL.createObjectURL(new Blob([window.__ROUTER_WORKER__], {type:'text/javascript'}));
      try { deepWorker = new Worker(url); } finally { URL.revokeObjectURL(url); }
    } else {
      deepWorker = new Worker('worker-deep.js?v=2026122807');
    }
    const instance=deepWorker;
    const failed = (reason) => {
      if (instance!==deepWorker) return;
      window.__deepErr=String(reason);
      instance.terminate();
      deepWorker=null;
      const callbacks=[...workerPending.values()];
      workerPending.clear();
      for (const cb of callbacks) cb(null);
    };
    deepWorker.onmessage = (e) => {
      const m = e.data || {};
      if (instance!==deepWorker) return;
      if (m.type==='init-error') return failed(m.message);
      if (m.type !== 'result' && m.type !== 'error') return;
      if (m.type === 'error') window.__deepErr = m.message;
      const cb = workerPending.get(m.id);
      if (!cb) return;
      workerPending.delete(m.id);
      cb(m.type === 'result' ? { journeys: m.journeys, ladder: m.ladder } : null);
    };
    deepWorker.onerror=e=>failed(e.message);
    deepWorker.onmessageerror=()=>failed('无法读取后台结果');
    deepWorker.postMessage({type:'init',data:{trains:DATA.trains, stations:ST, xfer:DATA.xfer}});
  } catch (e) {
    deepWorker?.terminate();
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
    const bi = g.si ?? s.findIndex((x) => x[0] === g.boardCode);
    const ai = g.k ?? s.findIndex((x) => x[0] === g.alightCode);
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
  for (const it of state._visible) if (it.dur < best) best = it.dur;
  if (paintSum) paintSum(best, { t2: false, t3: false }, n2, n3);
  if (tip && tip.textContent === '正在算换 2 / 3 次…') tip.textContent = prevTip;
}

function kickDeep(PA, PB, want2, want3, paintSum) {
  const seq = deepSeq;
  const key = JSON.stringify([PA.name,PB.name,state.dep,state.arr,state.day,state.buf,state.policy,[...state.types],want2,want3]);
  if (state._multiKey === key) {
    applyMulti(state._multi,seq,want2,want3,paintSum);
    return;
  }
  // 先给可见反馈，再让出两帧确保它真的画出来，最后才跑重活
  const tip = document.getElementById('sumTip');
  const prevTip = tip ? tip.textContent : '';
  if (tip) tip.textContent = '正在算换 2 / 3 次…';
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
    if (seq !== deepSeq) return;
    const finish = (multi) => {
      if (!multi || seq !== deepSeq) return;
      state._multiKey = key;
      state._multi = multi;
      applyMulti(multi, seq, want2, want3, paintSum, tip, prevTip);
    };
    const fallback=()=>{
      if (seq!==deepSeq) return;
      try {
        const value=multiTransfer(PA,PB);
        if (value) return finish(value);
      } catch (e) { window.__deepErr=String(e); }
      deepPending=false;
      paintItems();
      paintSum(Infinity,{t2:false,t3:false},0,0);
      if (tip) tip.textContent='多次换乘计算失败，请调整条件重试';
    };
    const w = getDeepWorker();
    if (w) {
      const id = ++workerReq;
      const maxLegs = want3 ? 4 : 3;
      const returnRounds = [want2 && 3,want3 && 4].filter(Boolean);
      workerPending.set(id, (res) => {
        if (seq !== deepSeq) return;
        if (!res) return fallback();
        finish({
          list: res.journeys,
          ladder: res.ladder,
        });
      });
      setTimeout(() => {
        if (seq !== deepSeq || !workerPending.has(id)) return;
        workerPending.delete(id);
        w.terminate();
        if (deepWorker===w) deepWorker=null;
        fallback();
      }, 12000);
      w.postMessage({
        type: 'search', id, a: PA.codes, b: PB.codes,
        opt: {
          depWin: state.dep, arrWin: state.arr,
          types: state.types.size ? Array.from(state.types) : null,
          day: state.day, buf:XFER_BUF[state.buf], policy:state.policy, returnRounds, rounds:maxLegs,
        },
      });
      return;
    }
    fallback();
  }, 16)));
}



/* ---------- 车次详情 ---------- */
function trainIndexOf() {
  if (!trainMap) {
    trainMap = new Map();
    for (const t of DATA.trains) {
      for (const c of window.RS.trainCodes(t)) trainMap.set(c.toUpperCase(), t);
    }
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

function openTrain(raw,version) {
  const key = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!key) return false;
  const keys = key.replaceAll('／','/').split('/');
  const modal = $('#trainModal');
  const matches=map=>{
    const train=map.get(keys[0]);
    return train && keys.every(c=>c && map.get(c)===train)?train:null;
  };
  const options=[];
  const active=matches(trainIndexOf());
  if (active) options.push([DATA,active]);
  if (editions) {
    const other=DATA===editions.current?editions.previous:editions.current;
    if (!alternateMap) {
      alternateMap=new Map();
      for (const x of other.trains) for (const c of window.RS.trainCodes(x)) alternateMap.set(c,x);
    }
    const alt=matches(alternateMap);
    if (alt) options.push([other,alt]);
  }
  if (!options.length) return false;
  const [source,t]=options.find(([d])=>d===version)||options[0];
  const name=(d,code)=>d.stations[code]?.[0]||code;
  const box=$('#routeVersions');
  box.hidden=!editions;
  box.replaceChildren();
  if (editions) {
    if (!active) box.append('当前运行图未收录，以下为另一版本。');
    for (const [d,x] of options) {
      const button=document.createElement('button');
      button.type='button';
      button.setAttribute('aria-pressed',String(source===d));
      button.textContent=(d===editions.previous?'至 2026/12/27':'自 2026/12/28')+'　'+name(d,x.s[0][0])+' → '+name(d,x.s.at(-1)[0]);
      button.onclick=()=>openTrain(key,d);
      box.append(button);
    }
  }
  $('#tmTitle').textContent = window.RS.trainCodes(t).join(' / ');
  const note = $('#tmCodes');
  note.hidden = !t.a?.length;
  note.textContent = !t.a?.length ? '' : t.bc?.every(Boolean)
    ? '途中变号，无需换车。站名下方为上车车次。'
    : '同一趟车有多个号码。未标明的区段请以 12306 车票为准。';
  const prefix=keys[0].match(/^[A-Z]/)?.[0] || t.t;
  $('#tmType').textContent = (prefixName(prefix)||'车次字头')+' ›';
  $('#tmType').dataset.guide=prefix;
  const first = t.s[0];
  const last = t.s[t.s.length - 1];
  $('#tmRoute').textContent =
    `${name(source,first[0])} → ${name(source,last[0])} · 全程 ${durText(last[1] - first[2])} · 经停 ${t.s.length} 站`;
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
        <span class="s">${name(source,code)}${t.bc?.[i] ? `<small class="stop-code">${t.bc[i]}</small>` : ''}</span>
        <span class="t">${showArr}</span>
        <span class="t">${showDep}${stay ? ' ' + stay : ''}</span>
      </li>`;
    })
    .join('');
  modal.hidden = false;
  $('#tmStops').scrollTop = 0;
  if (!version) lastFocus = document.activeElement;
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
    if ($('#tipBook').open || $('#prefixGuide').open || $('#mapNotice').open) return;
    if (e.key === 'Escape') closeTrain();
    else trapTab(e);
  });
  // 键盘：Enter / 空格 触发可点元素
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('.rcard summary,.tip-toggle')) return;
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
      if (Object.hasOwn(PREFIX,raw.toUpperCase())) {
        if (tip) tip.hidden=true;
        openGuide(raw.toUpperCase());
        return;
      }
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
          : `未收录「${raw.toUpperCase().slice(0,12)}」，可输入字母查改号`;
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
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(); } });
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
  const p = new URLSearchParams(location.search);
  for (const key of ['from','to','d0','d1','a0','a1','day','hub','sort','tr','xfer','buf']) p.delete(key);
  if (state.from) p.set('from', state.from);
  if (state.to) p.set('to', state.to);
  if (state.dep[0] > 0) p.set('d0', hm(state.dep[0]));
  if (state.dep[1] < 1439) p.set('d1', hm(state.dep[1]));
  if (state.arr[0] > 0) p.set('a0', hm(state.arr[0]));
  if (state.arr[1] < 1439) p.set('a1', hm(state.arr[1]));
  p.set('tab', $('#view-pair').hidden ? 'city' : 'pair');
  if (state.buf !== 'normal') p.set('buf',state.buf);
  if (state.day) p.set('day', state.day);
  if (state.sort !== 'smart') p.set('sort',state.sort);
  if (state.policy !== 'all') p.set('xfer',state.policy);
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
  if (p.get('sort') && ['smart','dep', 'arr', 'dur', 'tr'].includes(p.get('sort'))) {
    state.sort = p.get('sort');
    $('#sort').value = state.sort;
  }
  if (['all','checked','same'].includes(p.get('xfer'))) {
    state.policy=$('#xPolicy').value=p.get('xfer');
  }
  if (Object.hasOwn(XFER_BUF,p.get('buf'))) {
    state.buf = p.get('buf');
    document.querySelectorAll('#xgChips .chip').forEach(c=>setChip(c,c.dataset.xg===state.buf));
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
