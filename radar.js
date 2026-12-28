/* 车次罗盘 · 「看一座城」（原夜宿火车）
   选一座城市，看一晚上的火车能把你带到哪儿；也可以反过来看谁能睡到这儿。
   与车次罗盘共用 data/app.json，查询全在浏览器里完成。 */
(() => {
  'use strict';

  // 城市浏览与换乘分开建索引。仅修正有证据的站码与站名组合。
  function radarData(data) {
    const stations = {}, cities = {}, aliases = new Map();
    // 12306 station_name_new_v10122 的城市字段。万年是原正式站码，其余为补建站码。
    const fromRail = {
      邯郸: '新坡 临水 新市区 彭城 义井 和村',
      淮北: '淮北西 双堆集',
      宿州: '宿州西',
      蚌埠: '固镇南',
      马鞍山: '含山 郑蒲港 马鞍山南',
      亳州: '利辛 蒙城',
      阜阳: '颍泉北',
      上饶: '万年',
      沧州: '黄骅港 黄骅东 黄骅南 沧州东 泊头东 交河 泊头西',
      衡水: '武邑 阜城南',
      阿拉善: '巴润别立 巴彦浩特',
      济南: '遥墙机场 济阳 商河',
      滨州: '惠民',
      玉林: '容县南',
      梧州: '岑溪东',
    };
    // 12306 未列出的站，用经停线路、站址与行政区划交叉核实。
    const reviewed = {
      呼伦贝尔: '哈达阳 哈力图 朝阳村',
      齐齐哈尔: '恒地营 古城 光明',
      牡丹江: '虎山',
      鸡西: '密山西',
      通辽: '门达 欧里',
      丹东: '石城 铁佛寺 边沟 佟家 庙阳 天桥',
      本溪: '雅河',
      白山: '露水河 砬子河 泉阳 道清 老营 江源',
      承德: '永和',
      长治: '南峧 东阳关',
      呼和浩特: '民族',
      包头: '美岱召 公积坂 东兴',
      巴彦淖尔: '白彦花 明安',
      锡林郭勒: '乌兰花 白银哈尔 巴彦郭勒 德日斯图',
      天水: '元龙',
      怀化: '锦和',
      乐山: '沙湾 轸溪 刘沟 代湾 杨漩 共和 峨边 柏村 金口河 关村坝',
      甘洛: '尼日 苏雄 凉红 埃岱',
      西昌: '铁西 下普雄 拉白',
      攀枝花: '弯坵 米易 枣子林 桐子林',
      毕节: '花土坡 迤那 李子沟',
      彭水: '高谷',
      酉阳: '鱼泉 泔溪',
      秀山: '龙池 梅江',
      遵义: '木竹河 三元坝 蒙渡 太白 九龙塘 大河坝 新场 元田坝 桐梓 红花园 娄山关 汇塘河 松坝 高炉子',
      自贡: '大山铺',
      宜宾: '孔滩 王场 敬梓场 一步滩 横江',
      彝良: '田梁子',
      荣昌: '安富镇 广顺场',
      永川: '双石桥',
      江津: '茨坝 朱杨溪 平等 白沙 金刚沱 油溪 古家沱',
      凯里: '羊坪 青溪 蕉溪 加劳 桐木寨',
      石嘴山: '西大滩',
      海西州: '柯柯',
      格尔木: '达布逊 察尔汗',
      绥化: '姜家',
      保定: '寨西店',
      西安: '新丰镇',
      佳木斯: '双龙山',
      黑河: '弯道',
      兴安: '二龙屯',
      大关: '小关溪 岔河',
    };
    const byName = new Map();
    for (const group of [fromRail,reviewed]) {
      for (const [city,names] of Object.entries(group)) {
        for (const name of names.split(' ')) byName.set(name,city);
      }
    }
    for (const [code,[name,original]] of Object.entries(data.stations)) {
      const known = code==='U:'+name || (code==='WWG' && name==='万年');
      const city = (known && byName.get(name)) || original;
      stations[code] = [name,city];
      (cities[city] ||= []).push(code);
      if (city!==original) {
        if (!aliases.has(original)) aliases.set(original,new Set());
        aliases.get(original).add(city);
      }
    }
    // 原来独立列出的区县仍可搜索；有多种去向时不代选。
    const redirects = new Map();
    for (const [old,targets] of aliases) {
      if (!cities[old] && targets.size===1) redirects.set(old,[...targets][0]);
    }
    const geo = {石柱县:data.geo?.石柱,海西州:[97.3708,37.3747],海北州:[100.9011,36.9594],...data.geo};
    return {...data,stations,cities,geo,redirects};
  }

  if (typeof window==='undefined' && typeof module!=='undefined') {
    module.exports=radarData;
    return;
  }

  const $ = (s) => document.querySelector(s);
  const SVGNS = 'http://www.w3.org/2000/svg';
  const MIN_DUR = 4.5 * 60;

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
    daySel: new Set(), // 选中的日期偏移（0=今天…6=第六天；空 = 不限）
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

  /* 开行星期判定
   *
   *   t.m  这趟车的开行星期数组（1=周一 … 7=周日），缺省或空 = 每天开。
   *   wd   用户选中的星期（1-7），0 = 不限。
   *   off  上车站相对本趟车「始发日」往后推的天数（跨零点才有）。
   *
   * 选中的星期说的是「上车那天」，而 t.m 描述的是「始发那天」，
   * 跨零点时两者差 off 天，要先折算回去才比得对。
   *
   * （历史数据里的 t.d 是相对基准日的日期偏移，且抓取不完整时恒为 [0]，
   *   用它筛会把整批车误删，所以这里只认 t.m。）
   */
  const runsOn = (t, wd, off) => {
    if (!wd) return true;
    if (!Array.isArray(t.m) || !t.m.length) return true;
    const w = (((wd - 1 - (off || 0)) % 7) + 7) % 7 + 1;
    return t.m.includes(w);
  };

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
    const missed = new Map(); // 这天不开、但其他日子开的车（只用于提示）
    // 选中的日期换成本趟车的「上车日星期」；空选 = 不限
    const wdSel = travelDate ? [new Date(travelDate).getUTCDay()||7] : [...R.daySel].map(i=>dayInfo(i).dow);
    const T = R.data.trains;

    for (let ti = 0; ti < T.length; ti++) {
      const t = T[ti];
      if (!R.types.has(t.t)) continue;
      const stops = t.s;
      for (let i = 0; i < stops.length; i++) {
        const inI = hubCodes.has(stops[i][0]);
        if (!inI && fromMode) continue;
        const di = stops[i][2];
        if (di == null) continue;
        const runsToday = wdSel.length
          ? wdSel.some((wd) => runsOn(t, wd, Math.floor(di / 1440)))
          : true;
        for (let j = i + 1; j < stops.length; j++) {
          const inJ = hubCodes.has(stops[j][0]);
          if (inI === inJ) continue;
          if (fromMode ? !inI : !inJ) continue;
          const aj = stops[j][1];
          if (aj == null) continue;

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

          if (!runsToday) {
            // 这天不开行：记下来给提示用，别让用户以为把这趟车查漏了
            if (!missed.has(t.c)) missed.set(t.c, t);
            continue;
          }

          const rec = {
            city: otherCity,
            fromSt: st[stops[i][0]][0],
            toSt: st[stops[j][0]][0],
            code: t.bc?.[i] || t.c,
            label: window.RS.boardingCode(t,i),
            trainNo: t.n || t.c,
            type: t.t,
            fromCode: stops[i][0],
            toCode: stops[j][0],
            dep: depMod,
            arr: arrMod,
            dur,
            score: scoreOf(depMod, arrMod, dur),
            // 非全周开行的车要把「星期几」带上，全选日期时才不会像凭空出现
            m: Array.isArray(t.m) && t.m.length && t.m.length < 7 ? t.m.slice() : null,
          };
          // 同一车次按内部编号计一趟，保留符合时间窗的其他区间。
          if (!byCity.has(otherCity)) byCity.set(otherCity, new Map());
          const services = byCity.get(otherCity);
          if (!services.has(rec.trainNo)) services.set(rec.trainNo, []);
          services.get(rec.trainNo).push(rec);
        }
      }
    }

    const groups = [...byCity.entries()].map(([c, services]) => {
      const trains = [...services.values()].map(([first,...others])=>({...first,others}));
      trains.sort((a, b) => b.score - a.score || a.dur - b.dur);
      const routes = trains.flatMap(t=>[t,...t.others]);
      const stations = [...new Set(routes.map(t=>fromMode?t.toSt:t.fromSt))].map(s=>s+'站').join('、');
      const fastest = Math.min(...routes.map(t=>t.dur));
      return { city: c, trains, best: trains[0], stations, fastest };
    });

    const cmp = {
      score: (a, b) => b.best.score - a.best.score || a.best.dur - b.best.dur,
      dur: (a, b) => a.fastest - b.fastest || b.best.score - a.best.score,
      dep: (a, b) => a.best.dep - b.best.dep || b.best.score - a.best.score,
      city: (a, b) => a.city.localeCompare(b.city, 'zh-Hans-CN'),
    }[R.sort];
    groups.sort(cmp);

    renderList(groups, fromMode, missed);
    drawMap(groups, fromMode);

    refreshBar(R.city, fromMode ? '出发地' : '目的地');
  }

  /* 这天不开的车：给一句解释，免得用户以为查漏了这趟车 */
  function weekdayHint(missed) {
    const WD = '一二三四五六日';
    const names = (m) => m.map((w) => WD[w - 1]).join('');
    const list = [...missed.values()];
    const show = list
      .slice(0, 3)
      .map((t) => `<b>${esc(window.RS.trainCodes(t).join('/'))}</b> 周${names(t.m)}`)
      .join(' · ');
    const more = list.length > 3 ? ` 等 ${list.length} 趟` : '';
    return `<div class="rhint">另有 ${list.length} 趟车只在本周其他日子开：${show}${more}。换出行日期可见。</div>`;
  }

  /* ---------------- 列表 ---------------- */
  function trainRow(t) {
    return `<div class="rtrain" data-train="${esc(t.code)}" title="点开看经停">
      <span class="rc-code">${esc(t.label).split('/').join('/<wbr>')}</span>
      <span class="rc-stop"><span class="rc-time">${hhmm(t.dep)}</span><span class="rc-from">${esc(t.fromSt)}站</span></span>
      <span class="rc-arrow">→</span>
      <span class="rc-stop"><span class="rc-time">${hhmm(t.arr)}</span><span class="rc-to">${esc(t.toSt)}站</span></span>
      <span class="rc-meta">${durText(t.dur)} · ${esc(prefixName(t.type) || t.type)}${fareBit(t)}</span>
      ${t.m ? `<span class="rc-day" title="这趟车只在以下星期开行">每周${t.m.map((w) => '一二三四五六日'[w - 1]).join('')}</span>` : ''}
    </div>`;
  }

  function renderList(groups, fromMode, missed) {
    const total = groups.reduce((n, g) => n + g.trains.length, 0);
    const hint = missed && missed.size ? weekdayHint(missed) : '';
    $('#rSumN').textContent = groups.length;
    $('#rSumT').textContent = `个城市 · ${total} 趟车 · ${fromMode ? '从' : '到'} ${R.city}`;

    const box = $('#rList');
    if (!groups.length) {
      box.innerHTML = `<div class="empty"><span class="big">🌙</span>这个时段没有能睡一晚的车。<br>把发车或抵达时段放宽一点试试。</div>` + hint;
      return;
    }

    box.innerHTML = hint + groups
      .slice(0, 60)
      .map((g) => {
        const rows = g.trains.map(t=>trainRow(t)+(t.others.length
          ? `<details class="rc-more"><summary>${esc(t.label)} 另有 ${t.others.length} 组上下车站</summary>${t.others.map(trainRow).join('')}</details>`
          : ''));
        const extra = rows.length>4 ? `<details class="rc-more"><summary>其余 ${rows.length-4} 趟车</summary>${rows.slice(4).join('')}</details>` : '';
        return `<div class="rcard" data-city="${esc(g.city)}">
          <div class="rc-top">
            <span class="rc-city">${esc(g.city)}</span>
            <span class="rc-stations"><span>${fromMode?'到站':'出发站'}</span> ${esc(g.stations)}</span>
          </div>
          <div class="rc-sub"><span class="rc-n">${g.trains.length} 趟 · 最快 ${durText(g.fastest)}</span>
            <span class="rc-wx" data-wx="${esc(g.city)}" hidden></span>
          </div>
          <div class="rc-score">${g.best.score}<small>${labelOf(g.best.score)}</small></div>
          <div class="rc-trains">${rows.slice(0,4).join('')}${extra}</div>
        </div>`;
      })
      .join('');
  }

  /* 票价估算：复用 app.js 暴露的同一套里程与费率，保证两处数字一致 */
  function fareBit(t) {
    const f = window.__fareFor && window.__fareFor(t.code, t.fromCode, t.toCode);
    if (!f) return '';
    // 夜宿场景看的是卧铺：普速按硬卧（硬座 ×1.75）显示，动车本来就是二等座
    const sleeper = f.seat === '硬座';
    const seat = sleeper ? '硬卧' : f.seat;
    const price = sleeper ? Math.round((f.price * 1.75) / 0.5) * 0.5 : f.price;
    return `<span class="rc-fare" title="按折线里程 ${f.km} km 估算，误差约 ±30%">${seat} ≈¥${price}</span>`;
  }

  /* ---------------- 地图 ---------------- */
  const el = (tag, attrs) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  };

  /* 读 CSS 里的设计令牌，让 JS 拼出来的样式跟样式表走同一套 */
  const cssNum = (name, fallback) => {
    const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
    return Number.isFinite(v) ? v : fallback;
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
    // 连线宽度不按距离算（距离已经由线长表达了，重复编码反而吵），
    // 改成按「能坐几趟车」分级：车次多的城市连线更粗，范围由样式表令牌给定。
    const wMin = cssNum('--route-w-min', 2);
    const wMax = cssNum('--route-w-max', 7);
    const maxTrains = Math.max(1, ...groups.map((gr) => gr.trains.length));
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
      const ratio = gr.trains.length / maxTrains;
      const path = el('path', {
        class: 'route',
        d: `M${p[0].toFixed(1)} ${p[1].toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${dp[0].toFixed(1)} ${dp[1].toFixed(1)}`,
        'stroke-width': (wMin + (wMax - wMin) * ratio).toFixed(2),
        'data-city': gr.city,
      });
      path.appendChild(el('title', {})).textContent =
        (fromMode ? `${hub} → ${gr.city}` : `${gr.city} → ${hub}`) + `（${gr.trains.length} 趟）`;
      routes.appendChild(path);
      const hit = el('circle', {
        class: 'dot-hit', cx: p[0], cy: p[1], r: 22,
        'data-city': gr.city, tabindex: '0', role: 'button',
        'aria-label': `${gr.city}，${fromMode?'到站':'出发站'}${gr.stations}，${gr.trains.length} 趟车，点一下看详情`,
      });
      hit.appendChild(el('title', {})).textContent = `${gr.city} · ${gr.stations}（${gr.trains.length} 趟）`;
      const dot = el('circle', { class: 'dot', cx: p[0], cy: p[1], r: 9, 'data-city': gr.city, 'aria-hidden': 'true' });
      dots.appendChild(hit);
      dots.appendChild(dot);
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
    svg.querySelectorAll('.dot, .dot-hit').forEach((p) => p.classList.toggle('hot', !!city && p.dataset.city === city));
  }

  /* 选中一个城市：地图高亮 + 列表对应卡片高亮并滚过去 */
  function pickCity(city) {
    if (!city) return;
    R.picked = city;
    const list = $('#rList');
    let card = null;
    if (list) {
      list.querySelectorAll('.rcard').forEach((c) => {
        const on = c.dataset.city === city;
        c.classList.toggle('hot', on);
        if (on) card = c;
      });
    }
    highlight(city);
    if (card) {
      const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      card.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
      paintCardWx(card);
    }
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
    const hits = q ? names.filter(n=>n.includes(q)).slice(0,8) : [];
    const examples = new Map();
    const stationQuery=q.replace(/站$/,'');
    if (stationQuery.length>=2) {
      for (const [station,city] of Object.values(R.data.stations)) {
        if (!station.startsWith(stationQuery) || stationQuery===city) continue;
        if (!examples.has(city) || station===stationQuery) examples.set(city,station);
        if (!hits.includes(city) && hits.length<8) hits.push(city);
      }
    }
    const redirect = R.data.redirects.get(stationQuery);
    if (redirect && !hits.includes(redirect)) hits.unshift(redirect);
    if (!hits.length) {
      box.hidden = true;
      return;
    }
    box.innerHTML = hits.map(n=>{
      const example=examples.get(n);
      const detail=example ? esc(example)+'站 · 全市' : '';
      return `<li data-c="${esc(n)}">${esc(n)}<span class="s-d">${detail}${R.data.cities[n].length} 站</span></li>`;
    }).join('');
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
    const raw = String(v).trim().replace(/站$/, '');
    const t = raw.replace(/市$/, '');
    if (raw!==t) {
      const exact = Object.values(R.data.stations).find(([name])=>name===raw);
      if (exact) return exact[1];
    }
    if (names.includes(t)) return t;
    if (R.data.redirects.has(t)) return R.data.redirects.get(t);
    const station = Object.values(R.data.stations).find(([name])=>name===t);
    if (station) return station[1];
    const hit = names.find((n) => n.startsWith(t));
    return hit || '';
  }

  /* ---------------- 初始化 ---------------- */

  // 按北京时间从今天排七天。日期只决定上车星期，不代表逐日售票状态。
  function dayInfo(i) {
    const date=new Date(Date.parse(railDate())+i*86400000);
    return {md:(date.getUTCMonth()+1)+'/'+date.getUTCDate(),dow:date.getUTCDay()||7,
      key:date.toISOString().slice(0,10)};
  }
  function renderDayChips() {
    const box=$('#rDayChips');
    const win=R.data.meta.window;
    const all=!travelDate && !R.daySel.size;
    const parts=[`<button class="chip${all?' on':''}" type="button" data-di="all" aria-pressed="${all}">全部</button>`];
    const extra=[];
    let change=false;
    for (let i=0;i<7;i++) {
      const info=dayInfo(i);
      const on=travelDate?info.key===travelDate:R.daySel.has(i);
      const pre=['今天','明天','后天'][i] || '周'+'一二三四五六日'[info.dow-1];
      const outside=win?.from && win?.to && (info.key<win.from || info.key>win.to);
      if (outside && (all||on)) extra.push(info.md);
      if (!editions && info.key>='2026-12-28' && win?.to<'2026-12-28' && (all||on)) change=true;
      parts.push(`<button class="chip day${on?' on':''}${outside?' estimated':''}" type="button"
        data-di="${i}" data-wd="${info.dow}" aria-pressed="${on}"
        aria-label="${pre} ${info.md}${outside?'，超出采样范围，按星期推算':''}"><b>${pre}</b><i>${info.md}</i></button>`);
    }
    box.innerHTML=parts.join('');
    const note=$('#rDateNote');
    if (editions && (travelDate || scheduleFor(dayInfo(0).key)!==scheduleFor(dayInfo(6).key))) {
      note.classList.remove('estimate');
      note.textContent=(travelDate?'已选 '+travelDate+'。':'')+'跨 12 月 28 日会自动切换运行图。带 * 的日期在本图样本之外。';
      return;
    }
    note.classList.toggle('estimate',!!extra.length);
    note.textContent=extra.length
      ? (all?'带 * 的日期':extra.join('、'))+'超出采样范围，按星期推算。'+(change?'12 月 28 日起调图，新车次请查 12306。':'')
      : '按上车星期筛选，实际开行请以 12306 为准。';
  }
  function bind() {
    const names = Object.keys((R.data && R.data.cities) || {});
    const GROUPS = [
      ['高速', ['X', 'G']],
      ['T / K', ['T', 'K']],
      ['动车 D', ['D']],
      ['城际', ['C']],
      ['市郊', ['S']],
      ['普速', ['Z', 'N', 'V']],
      ['旅游', ['Y']],
    ];
    const present = new Set(R.data.trains.map((t) => t.t));
    const groups = GROUPS.map(([name, codes]) => [name, codes.filter((c) => present.has(c))]).filter(([, cs]) => cs.length);
    R.types = new Set([...present]);
    $('#rTypes').innerHTML = groups
      .map(([name, cs]) => `<button class="chip on" type="button" data-g="${cs.join(',')}" aria-pressed="true" title="${cs.join(' / ')}">${name}</button>`)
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
      if (!R.types.size) cs.forEach((c) => R.types.add(c));
      b.classList.toggle('on', !on);
      b.setAttribute('aria-pressed', on ? 'false' : 'true');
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
      $('#cityMode').querySelectorAll('.seg').forEach((s) => {
        const on = s === b;
        s.classList.toggle('on', on);
        s.setAttribute('aria-selected', on ? 'true' : 'false');
        s.tabIndex = on ? 0 : -1;
      });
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

    $('#rDayChips').addEventListener('click', (e) => {
      const b = e.target.closest('.chip');
      if (!b) return;
      const target=b.dataset.di==='all'?'':dayInfo(Number(b.dataset.di)).key;
      if (editions && (travelDate || (target && scheduleFor(target)!==scheduleFor(railDate())))) {
        changeDate(target===travelDate?'':target);
        return;
      }
      if (b.dataset.di === 'all') {
        R.daySel.clear();
      } else {
        const i = Number(b.dataset.di);
        if (R.daySel.has(i)) R.daySel.delete(i);
        else R.daySel.add(i);
      }
      renderDayChips();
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
      if (e.target.closest('summary')) return;
      const card = e.target.closest('.rcard');
      if (!card) return;
      pickCity(card.dataset.city);
    });

    // 地图上的城市点也是入口：点一下等价于点那张卡片
    const map = $('#rMap');
    if (map) {
      map.addEventListener('click', (e) => {
        const dot = e.target.closest('.dot, .dot-hit');
        if (!dot) return;
        pickCity(dot.dataset.city);
      });
      map.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const dot = e.target.closest('.dot-hit');
        if (!dot) return;
        e.preventDefault();
        pickCity(dot.dataset.city);
      });
    }
  }

  function init(d) {
    R.data = radarData(d);
    const count = $('#cityCount');
    count.dataset.radar = String(Object.keys(R.data.cities).length);
    if (!$('#view-city').hidden) count.textContent = count.dataset.radar;
    let shown=railDate();
    window.addEventListener('rail-day-change',()=>{
      const next=railDate();
      const delta=(Date.parse(next)-Date.parse(shown))/86400000;
      shown=next;
      R.daySel=new Set([...R.daySel].map(i=>i-delta).filter(i=>i>=0 && i<7));
      renderDayChips();
      search();
    });
    renderDayChips();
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
