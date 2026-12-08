/* 车次罗盘 · 「看一座城」（原夜宿火车）
   选一座城市，看一晚上的火车能把你带到哪儿；也可以反过来看谁能睡到这儿。
   与车次罗盘共用 data/app.json，查询全在浏览器里完成。 */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const MIN_DUR = 4.5 * 60;

  // 2026 版《列车车次编排规定》
  const TYPE_NAME = {
    X: '高速', G: '高速', T: '高速', K: '高速',
    D: '动集', C: '城际', S: '市郊',
    Z: '普速', N: '普速', V: '普速', Y: '旅游', L: '临时',
  };
  const HOT = ['北京', '上海', '广州', '成都', '西安', '乌鲁木齐', '哈尔滨', '昆明'];

  const R = {
    data: null,
    city: '',
    mode: 'from',
    dep: [18 * 60, 23 * 60 + 59],
    arr: [5 * 60, 10 * 60],
    types: new Set(),
    maxDur: 16,
    day: 0,
    sort: 'score',
    picked: '',
  };

  const MAP_W = 1600;
  const MAP_H = 1200;
  // 自然资源部标准地图（GS(2016)1614）为双标准纬线等角圆锥投影，参数按图上经纬网拟合
  const LCC = { lat1: 30, lat2: 55, lon0: 108, scale: 1.7505e-4, tx: 807.3, ty: 1225.1 };
  const EARTH_R = 6378137;
  const D2R = Math.PI / 180;
  const lccConst = (() => {
    const p1 = LCC.lat1 * D2R;
    const p2 = LCC.lat2 * D2R;
    const n = Math.log(Math.cos(p1) / Math.cos(p2)) /
      Math.log(Math.tan(Math.PI / 4 + p2 / 2) / Math.tan(Math.PI / 4 + p1 / 2));
    const F = (Math.cos(p1) * Math.pow(Math.tan(Math.PI / 4 + p1 / 2), n)) / n;
    return { n, F };
  })();

  const project = (lon, lat) => {
    const { n, F } = lccConst;
    const rho = F / Math.pow(Math.tan(Math.PI / 4 + (lat * D2R) / 2), n);
    const th = n * (lon - LCC.lon0) * D2R;
    const X = EARTH_R * rho * Math.sin(th);
    const Y = EARTH_R * (F - rho * Math.cos(th));
    return [LCC.scale * X + LCC.tx, -LCC.scale * Y + LCC.ty];
  };

  const hhmm = (m) => {
    const t = ((m % 1440) + 1440) % 1440;
    return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
  };
  const durText = (m) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
  const toMin = (v) => {
    if (!v || !/^\d{1,2}:\d{2}/.test(v)) return null;
    const [h, m] = v.split(':').map(Number);
    return h * 60 + m;
  };
  const inWin = (t, a, b) => (a <= b ? t >= a && t <= b : t >= a || t <= b);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------------- 夜宿指数 ---------------- */
  function scoreOf(depMod, arrMod, dur) {
    let s1;
    if (depMod >= 19 * 60) s1 = 100;
    else if (depMod >= 18 * 60) s1 = 84;
    else if (depMod >= 17 * 60) s1 = 66;
    else if (depMod <= 60) s1 = 62;
    else s1 = 42;

    let s2;
    if (arrMod >= 6 * 60 && arrMod <= 8 * 60 + 30) s2 = 100;
    else if (arrMod > 8 * 60 + 30 && arrMod <= 10 * 60) s2 = 82;
    else if (arrMod >= 5 * 60 && arrMod < 6 * 60) s2 = 74;
    else if (arrMod > 10 * 60 && arrMod <= 11 * 60 + 30) s2 = 58;
    else s2 = 40;

    let s3;
    if (dur >= 7.5 * 60 && dur <= 12.5 * 60) s3 = 100;
    else if (dur >= 6.5 * 60 && dur < 7.5 * 60) s3 = 84;
    else if (dur > 12.5 * 60 && dur <= 15 * 60) s3 = 80;
    else if (dur > 15 * 60) s3 = 56;
    else s3 = 46;

    return Math.round(s1 * 0.34 + s2 * 0.4 + s3 * 0.26);
  }

  const labelOf = (s) => (s >= 90 ? '黄金夜宿' : s >= 78 ? '舒适' : s >= 64 ? '可行' : '将就');

  /* ---------------- 查询 ---------------- */
  function search() {
    const city = R.city;
    const fromMode = R.mode === 'from';
    const sumN = $('#rSumN');
    const sumT = $('#rSumT');
    if (!city || !R.data || !R.data.cities[city]) {
      sumN.textContent = '0';
      sumT.textContent = city ? '没找到这个城市' : '个城市 · 先选一个城市';
      $('#rList').innerHTML = '';
      drawMap([]);
      return;
    }

    const hubCodes = new Set(R.data.cities[city]);
    const st = R.data.stations;
    const byCity = new Map();
    const T = R.data.trains;

    for (let ti = 0; ti < T.length; ti++) {
      const t = T[ti];
      if (!R.types.has(t.t)) continue;
      if (Array.isArray(t.d) && !t.d.includes(R.day)) continue;
      const stops = t.s;
      for (let i = 0; i < stops.length; i++) {
        const inI = hubCodes.has(stops[i][0]);
        if (!inI && fromMode) continue;
        for (let j = i + 1; j < stops.length; j++) {
          const inJ = hubCodes.has(stops[j][0]);
          if (inI === inJ) continue;
          if (fromMode ? !inI : !inJ) continue;
          const di = stops[i][2];
          const aj = stops[j][1];
          if (di == null || aj == null) continue;

          const dur = aj - di;
          if (dur < MIN_DUR || dur > R.maxDur * 60) continue;
          const depDay = Math.floor(di / 1440);
          const arrDay = Math.floor(aj / 1440);
          if (depDay >= arrDay) continue;
          const depMod = di % 1440;
          const arrMod = aj % 1440;
          if (!inWin(depMod, R.dep[0], R.dep[1])) continue;
          if (!inWin(arrMod, R.arr[0], R.arr[1])) continue;

          const otherCode = fromMode ? stops[j][0] : stops[i][0];
          const otherCity = st[otherCode] && st[otherCode][1];
          if (!otherCity || otherCity === city) continue;

          const rec = {
            city: otherCity,
            fromSt: st[stops[i][0]][0],
            toSt: st[stops[j][0]][0],
            code: t.c,
            type: t.t,
            dep: depMod,
            arr: arrMod,
            dur,
            score: scoreOf(depMod, arrMod, dur),
          };
          const cur = byCity.get(otherCity);
          if (!cur) byCity.set(otherCity, [rec]);
          else if (!cur.some((x) => x.code === rec.code)) cur.push(rec);
        }
      }
    }

    const groups = [...byCity.entries()].map(([c, trains]) => {
      trains.sort((a, b) => b.score - a.score || a.dur - b.dur);
      return { city: c, trains, best: trains[0] };
    });

    const cmp = {
      score: (a, b) => b.best.score - a.best.score || a.best.dur - b.best.dur,
      dur: (a, b) => a.best.dur - b.best.dur || b.best.score - a.best.score,
      dep: (a, b) => a.best.dep - b.best.dep || b.best.score - a.best.score,
      city: (a, b) => a.city.localeCompare(b.city, 'zh-Hans-CN'),
    }[R.sort];
    groups.sort(cmp);

    renderList(groups, fromMode);
    drawMap(groups, fromMode);

    refreshBar(R.city, '出发地');
  }

  /* ---------------- 列表 ---------------- */
  function renderList(groups, fromMode) {
    const total = groups.reduce((n, g) => n + g.trains.length, 0);
    $('#rSumN').textContent = groups.length;
    $('#rSumT').textContent = `个城市 · ${total} 趟车 · ${fromMode ? '从' : '到'} ${R.city}`;

    const box = $('#rList');
    if (!groups.length) {
      box.innerHTML = `<div class="empty"><span class="big">🌙</span>这个时段没有能睡一晚的车。<br>把发车或抵达时段放宽一点试试。</div>`;
      return;
    }

    box.innerHTML = groups
      .slice(0, 60)
      .map((g) => {
        const rows = g.trains
          .slice(0, 4)
          .map(
            (t) => `<div class="rtrain" data-train="${esc(t.code)}" title="点开看经停">
              <span class="rc-code">${esc(t.code)}</span>
              <span class="rc-time">${hhmm(t.dep)}</span>
              <span class="rc-arrow">→</span>
              <span class="rc-time">${hhmm(t.arr)}</span>
              <span class="rc-meta">${durText(t.dur)} · ${esc(TYPE_NAME[t.type] || t.type)}</span>
            </div>`
          )
          .join('');
        return `<div class="rcard" data-city="${esc(g.city)}">
          <div class="rc-top">
            <span class="rc-city">${esc(g.city)}</span>
            <span class="rc-n">${g.trains.length} 趟</span>
            <span class="rc-wx" data-wx="${esc(g.city)}" hidden></span>
          </div>
          <div class="rc-sub">${esc(g.best.fromSt)} → ${esc(g.best.toSt)} · 最快 ${durText(g.best.dur)}</div>
          <div class="rc-score">${g.best.score}<small>${labelOf(g.best.score)}</small></div>
          <div class="rc-trains" style="grid-column:1/-1">${rows}</div>
        </div>`;
      })
      .join('');
  }

  /* ---------------- 地图 ---------------- */
  const el = (tag, attrs) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  };

  const cityPoint = (name) => {
    const g = R.data && R.data.geo && R.data.geo[name];
    return g ? project(g[0], g[1]) : null;
  };

  function ensureBase(svg) {
    if (svg.dataset.ready) return;
    svg.appendChild(
      el('image', {
        href: 'assets/china-standard-map.png',
        x: 0, y: 0, width: MAP_W, height: MAP_H,
        preserveAspectRatio: 'none',
      })
    );
    svg.dataset.ready = '1';
  }

  function drawMap(groups, fromMode) {
    const svg = $('#rMap');
    if (!svg || !R.data) return;
    ensureBase(svg);
    const hub = R.city;
    const dp = cityPoint(hub);
    svg.querySelectorAll('.dyn').forEach((n) => n.remove());

    const g = el('g', { class: 'dyn' });
    svg.appendChild(g);

    if (!dp) {
      $('#rMapHint').textContent = hub ? '该城市暂缺地图坐标' : '连线：出发城市 → 目的地';
      return;
    }

    const routes = el('g');
    const dots = el('g');
    let n = 0;
    for (const gr of groups) {
      const p = cityPoint(gr.city);
      if (!p) continue;
      const dx = dp[0] - p[0];
      const dy = dp[1] - p[1];
      const len = Math.hypot(dx, dy) || 1;
      const off = Math.min(110, len * 0.26);
      let nx = -dy / len;
      let ny = dx / len;
      if (ny > 0) { nx = -nx; ny = -ny; }
      const cx = (p[0] + dp[0]) / 2 + nx * off;
      const cy = (p[1] + dp[1]) / 2 + ny * off;
      const path = el('path', {
        class: 'route',
        d: `M${p[0].toFixed(1)} ${p[1].toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${dp[0].toFixed(1)} ${dp[1].toFixed(1)}`,
        'stroke-width': Math.max(3, Math.min(9, 9 - len / 260)).toFixed(2),
        'data-city': gr.city,
      });
      path.appendChild(el('title', {})).textContent =
        (fromMode ? `${hub} → ${gr.city}` : `${gr.city} → ${hub}`) + `（${gr.trains.length} 趟）`;
      routes.appendChild(path);
      dots.appendChild(el('circle', { class: 'dot', cx: p[0], cy: p[1], r: 9, 'data-city': gr.city }));
      n++;
    }
    g.appendChild(routes);
    g.appendChild(dots);

    g.appendChild(el('circle', { class: 'dest-halo', cx: dp[0], cy: dp[1], r: 30 }));
    g.appendChild(el('circle', { class: 'dest-core', cx: dp[0], cy: dp[1], r: 13 }));
    const tx = el('text', {
      class: 'dest-txt',
      x: dp[0] + (dp[0] > 1100 ? -20 : 20),
      y: dp[1] + 14,
      'text-anchor': dp[0] > 1100 ? 'end' : 'start',
    });
    tx.textContent = hub;
    g.appendChild(tx);

    const taken = [];
    groups
      .slice(0, 12)
      .forEach(({ city: cname }) => {
        const p = cityPoint(cname);
        if (!p) return;
        const cx = p[0] + (p[0] > dp[0] ? -12 : 12);
        const cy = p[1] - 12;
        if (taken.some(([x, y]) => Math.hypot(x - cx, y - cy) < 50)) return;
        taken.push([cx, cy]);
        const t = el('text', { class: 'lbltxt', x: cx, y: cy, 'text-anchor': p[0] > dp[0] ? 'end' : 'start' });
        t.textContent = cname;
        g.appendChild(t);
      });

    $('#rMapHint').textContent = fromMode ? `${n} 个城市 · 从 ${hub} 出发` : `${n} 个城市 · 连线指向 ${hub}`;
  }

  function highlight(city) {
    const svg = $('#rMap');
    if (!svg) return;
    svg.querySelectorAll('.route').forEach((p) => p.classList.toggle('hot', !!city && p.dataset.city === city));
    svg.querySelectorAll('.dot').forEach((p) => p.classList.toggle('hot', !!city && p.dataset.city === city));
  }

  const WX = { key: 'compass-wx', ttl: 30 * 60 * 1000 };

  const WX_ZH = [
    [/thunder|storm/i, '雷阵雨'],
    [/heavy rain|torrential/i, '大雨'],
    [/moderate rain/i, '中雨'],
    [/light rain|patchy rain|drizzle|shower/i, '小雨'],
    [/snow|sleet|blizzard/i, '雪'],
    [/fog|mist|haze/i, '雾霾'],
    [/overcast/i, '阴'],
    [/cloud/i, '多云'],
    [/sunny|clear/i, '晴'],
    [/wind/i, '大风'],
  ];
  const wxZh = (en) => {
    for (const [re, zh] of WX_ZH) if (re.test(en || '')) return zh;
    return en || '';
  };

  async function getWx(city) {
    // 离线单文件版在页脚声明「不联网」，这里就不再请求天气
    if (document.body.classList.contains('offline')) return null;
    const geo = R.data && R.data.geo && R.data.geo[city];
    if (!geo) return null;
    const ck = `${WX.key}:${city}`;
    try {
      const o = JSON.parse(sessionStorage.getItem(ck) || 'null');
      if (o && Date.now() - o.t < WX.ttl) return o.d;
    } catch (e) {}
    try {
      const r = await fetch(
        `https://wttr.in/${geo[1].toFixed(3)},${geo[0].toFixed(3)}?format=j1&lang=zh-cn`,
        { signal: AbortSignal.timeout(9000) }
      );
      if (!r.ok) throw 0;
      const data = await r.json();
      try {
        sessionStorage.setItem(ck, JSON.stringify({ t: Date.now(), d: data }));
      } catch (e) {}
      return data;
    } catch (e) {
      return null;
    }
  }

  const wxInfo = (data) => {
    const cur = data && data.current_condition && data.current_condition[0];
    if (!cur) return null;
    const rawDesc =
      (cur.lang_zh && cur.lang_zh[0] && cur.lang_zh[0].value) ||
      (cur.weatherDesc && cur.weatherDesc[0].value) ||
      '';
    const desc = /[\u4e00-\u9fa5]/.test(rawDesc) ? rawDesc : wxZh(rawDesc);
    const t = Number(cur.temp_C);
    const ic = t >= 25 ? '☀️' : t <= 5 ? '❄️' : '⛅';
    return { t, desc, ic };
  };

  let barSeq = 0;
  async function refreshBar(city, role) {
    const bar = $('#wxbar');
    if (!bar || !city) return;
    const seq = ++barSeq;
    bar.hidden = false;
    bar.innerHTML = `<span class="wx-ic">🛰️</span>${esc(city)} · ${role} · 正在取天气`;
    const w = wxInfo(await getWx(city));
    if (seq !== barSeq) return;
    bar.innerHTML = w
      ? `<span class="wx-ic">${w.ic}</span>${esc(city)} · ${role} · <b>${esc(w.t)}°</b> ${esc(w.desc)}`
      : `<span class="wx-ic">🌫️</span>${esc(city)} · ${role} · 天气暂时取不到`;
  }

  async function paintCardWx(card) {
    const city = card.dataset.city;
    const slot = card.querySelector('.rc-wx');
    if (!slot) return;
    slot.hidden = false;
    slot.textContent = '取天气…';
    const w = wxInfo(await getWx(city));
    slot.textContent = w ? `${w.ic} ${w.t}° ${w.desc}` : '天气取不到';
  }
  /* ---------------- 城市输入与建议 ---------------- */
  function showSuggest(q) {
    const box = $('#rSuggest');
    const names = Object.keys((R.data && R.data.cities) || {});
    const hits = q ? names.filter((n) => n.includes(q)).slice(0, 8) : names.slice(0, 0);
    if (!hits.length) {
      box.hidden = true;
      return;
    }
    box.innerHTML = hits.map((n) => `<li data-c="${esc(n)}">${esc(n)}<span class="s-d">${R.data.cities[n].length} 站</span></li>`).join('');
    box.hidden = false;
  }

  function setCity(name) {
    R.city = name;
    R.picked = '';
    $('#rCity').value = name;
    $('#rSuggest').hidden = true;
    try {
      const u = new URL(location.href);
      u.searchParams.set('rcity', name);
      history.replaceState(null, '', u);
    } catch (e) {}
    search();
  }

  function resolveCity(v) {
    const names = Object.keys((R.data && R.data.cities) || {});
    if (!v) return '';
    const t = String(v).trim().replace(/[市站]$/, '');
    if (names.includes(t)) return t;
    const hit = names.find((n) => n.startsWith(t));
    return hit || '';
  }

  /* ---------------- 初始化 ---------------- */
  function buildDayOptions() {
    const sel = $('#rDay');
    const meta = R.data && R.data.meta;
    const base = meta && meta.baseDate ? Date.parse(`${meta.baseDate.slice(0, 4)}-${meta.baseDate.slice(4, 6)}-${meta.baseDate.slice(6, 8)}T00:00:00+08:00`) : Date.now();
    const WD = ['日', '一', '二', '三', '四', '五', '六'];
    // 「今天」按真实当天算，不能拿数据起始日冒充
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    const opts = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(base + i * 86400000);
      const md = `${d.getMonth() + 1}/${d.getDate()}`;
      const w = WD[d.getDay()];
      const dow = d.getDay() === 0 ? 7 : d.getDay();
      const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      const mark = key === todayKey ? '今天 · ' : '';
      opts.push(`<option value="${dow}">${mark}${md} 周${w}</option>`);
    }
    sel.innerHTML = opts.join('');
    sel.value = String(R.day || 1);
  }

  function bind() {
    const names = Object.keys((R.data && R.data.cities) || {});
    const GROUPS = [
      ['高速', ['X', 'G', 'T', 'K']],
      ['动集', ['D']],
      ['城际', ['C']],
      ['市郊', ['S']],
      ['普速', ['Z', 'N', 'V']],
      ['旅游', ['Y']],
    ];
    const present = new Set(R.data.trains.map((t) => t.t));
    const groups = GROUPS.map(([name, codes]) => [name, codes.filter((c) => present.has(c))]).filter(([, cs]) => cs.length);
    R.types = new Set([...present]);
    $('#rTypes').innerHTML = groups
      .map(([name, cs]) => `<button class="chip on" type="button" data-g="${cs.join(',')}" title="${cs.join(' / ')}">${name}</button>`)
      .join('');

    $('#rHot').innerHTML = HOT.filter((c) => names.includes(c))
      .map((c) => `<button class="chip" type="button" data-hot="${c}">${c}</button>`)
      .join('');

    $('#rTypes').addEventListener('click', (e) => {
      const b = e.target.closest('[data-g]');
      if (!b) return;
      const cs = b.dataset.g.split(',');
      const on = cs.every((c) => R.types.has(c));
      cs.forEach((c) => (on ? R.types.delete(c) : R.types.add(c)));
      b.classList.toggle('on', !on);
      if (!R.types.size) cs.forEach((c) => R.types.add(c));
      search();
    });

    $('#rHot').addEventListener('click', (e) => {
      const b = e.target.closest('[data-hot]');
      if (b) setCity(b.dataset.hot);
    });

    $('#cityMode').addEventListener('click', (e) => {
      const b = e.target.closest('[data-m]');
      if (!b) return;
      R.mode = b.dataset.m;
      $('#cityMode').querySelectorAll('.seg').forEach((s) => s.classList.toggle('on', s === b));
      R.picked = '';
      search();
    });

    const inp = $('#rCity');
    inp.addEventListener('input', () => showSuggest(inp.value.trim()));
    inp.addEventListener('focus', () => showSuggest(inp.value.trim()));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const c = resolveCity(inp.value);
        if (c) setCity(c);
      }
    });
    $('#rSuggest').addEventListener('click', (e) => {
      const li = e.target.closest('li[data-c]');
      if (li) setCity(li.dataset.c);
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#rCity') && !e.target.closest('#rSuggest')) $('#rSuggest').hidden = true;
    });

    $('#rDay').addEventListener('change', (e) => {
      R.day = Number(e.target.value);
      search();
    });
    $('#rMaxDur').addEventListener('change', (e) => {
      R.maxDur = Number(e.target.value);
      search();
    });
    for (const [id, key, idx] of [
      ['rDepFrom', 'dep', 0],
      ['rDepTo', 'dep', 1],
      ['rArrFrom', 'arr', 0],
      ['rArrTo', 'arr', 1],
    ]) {
      $(`#${id}`).addEventListener('change', (e) => {
        const v = toMin(e.target.value);
        if (v == null) return;
        R[key][idx] = v;
        search();
      });
    }
    $('#rSort').addEventListener('change', (e) => {
      R.sort = e.target.value;
      search();
    });

    $('#rList').addEventListener('click', (e) => {
      const card = e.target.closest('.rcard');
      if (!card) return;
      R.picked = card.dataset.city;
      $('#rList').querySelectorAll('.rcard').forEach((c) => c.classList.toggle('hot', c === card));
      highlight(card.dataset.city);
      paintCardWx(card);
    });
  }

  function init(d) {
    R.data = d;
    buildDayOptions();
    bind();

    const q = new URLSearchParams(location.search).get('rcity');
    const start = q ? resolveCity(q) : '上海';
    if (start) setCity(start);
  }

  window.addEventListener('data-ready', (e) => {
    try {
      init(e.detail);
    } catch (err) {
      console.error('[radar]', err);
    }
  });
})();
