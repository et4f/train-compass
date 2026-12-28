// 回归基线：驱动无头 Edge 跑若干城市对，读出方案数与最快耗时
//
// 用法：
//   node scripts/regress.mjs            # 与基线对比
//   node scripts/regress.mjs --save     # 写入/覆盖基线
//   node scripts/regress.mjs --worker   # 强制走 Worker 路径（对比内联路径）
//
// 前置：本地服务已启动（node server.mjs 8812）
//
// 为什么用 CDP 轮询而不是 --virtual-time-budget：
//   --virtual-time-budget 会快进页面内的定时器，而 Web Worker 的计算跑在真实线程上。
//   两者不同步，虚拟时间会提前 dump DOM，探针读到的还是「换 2 次 …」。
//   所以这里改成用 Chrome DevTools Protocol 按真实时间轮询页面状态。
import { spawn, execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE =
  process.env.EDGE ||
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = process.env.PORT || 8812;
const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}`; // 传 BASE_URL 可直接验线上
const CASES = [
  ['上海', '拉萨', 'tr=2'],
  ['北京', '乌鲁木齐', 'tr=2'],
  ['西安', '昆明', 'tr=2,3'],
  ['上海', '邯郸', 'tr=0,1,2,3'],
  ['哈尔滨', '昆明', 'tr=1,2'],
  ['乌鲁木齐', '厦门', 'tr=1,2'],
];
const TIMEOUT = 60000; // 真实时间上限（毫秒）
const FORCE_WORKER = process.argv.includes('--worker');

if (!existsSync(EDGE)) {
  console.error(`找不到浏览器：${EDGE}`);
  console.error('可用 EDGE 环境变量指定路径。');
  process.exit(2);
}

/* ---------------- CDP 客户端 ---------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  /** 在页面里求值，返回值 */
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: false,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || '页面求值异常');
    return r.result ? r.result.value : undefined;
  }
}

async function connect(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      /* 浏览器还没起来 */
    }
    await sleep(250);
  }
  throw new Error('CDP 未连上');
}

/* ---------------- 单例浏览器 ---------------- */

const ud = mkdtempSync(join(tmpdir(), 'regress-'));
const debugPort = 21600 + (process.pid % 900);
const browser = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    `--user-data-dir=${ud}`,
    `--remote-debugging-port=${debugPort}`,
    '--window-size=1240,1000',
    '--hide-scrollbars',
    'about:blank',
  ],
  { stdio: 'ignore', windowsHide: true }
);

/* ---------------- 主流程 ---------------- */

const results = {};

try {
  const wsUrl = await connect(debugPort);
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  if (process.argv.includes('--radar')) {
    const verify=async(label,expr)=>{if(!await cdp.eval(expr))throw Error(label);console.log('通过',label)};
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
    await cdp.send('Page.navigate',{url:(process.env.FILE||BASE+'/index.html')+'?tab=city&rcity=上海'});
    for(let i=0;i<160;i++){await sleep(350);if(await cdp.eval("!!document.querySelector('#rList .rcard')"))break;}
    await cdp.eval("document.querySelector('#mapNotice')?.close()");
    await cdp.eval("document.querySelector('#rCity').value='东兴';document.querySelector('#rCity').dispatchEvent(new Event('input'))");
    await verify('东兴同名站区分',"document.querySelector('#rSuggest [data-c=包头]').innerText.includes('东兴站') && document.querySelector('#rSuggest [data-c=防城港]').innerText.includes('东兴市站')");
    await cdp.eval("document.querySelector('#rCity').value='东乡站';document.querySelector('#rCity').dispatchEvent(new Event('input'))");
    await verify('东乡站归入抚州',"!!document.querySelector('#rSuggest [data-c=抚州]')");
    await cdp.eval("document.querySelector('#rHot [data-hot=上海]').click()");
    const card="document.querySelector('.rcard[data-city=抚州]')";
    console.log(await cdp.eval(card+"?.innerText"));
    await verify('城市标题显示实际到站',card+".querySelector('.rc-stations').textContent.includes('到站 东乡站')");
    await verify('上海松江到东乡',card+".querySelector('[data-train=V67] .rc-from').textContent==='上海松江站' && "+card+".querySelector('[data-train=V67] .rc-to').textContent==='东乡站'");
    await verify('东乡站专属彩蛋默认折叠',card+".querySelector('.tip-panel[hidden] [data-note=DXG]')!==null");
    await cdp.eval(card+".querySelector('.tip-toggle').click()");
    await verify('展开车站彩蛋不打开经停表',card+".querySelector('.tip-panel:not([hidden])').innerText.includes('东乡站') && document.querySelector('#trainModal').hidden && !document.querySelector('.rcard.hot')");
    await cdp.eval("document.querySelector('#tipBrowse').click()");
    await verify('图鉴按站码去重',"document.querySelector('#tipBook').open && new Set([...document.querySelectorAll('#tipIndex [data-note]')].map(e=>e.dataset.note)).size===100");
    await cdp.eval("document.querySelector('#tipQuery').value='兖州站';document.querySelector('#tipQuery').dispatchEvent(new Event('input'))");
    await verify('图鉴搜索与站史修订',"document.querySelector('#tipIndex').innerText.includes('1912年启用')");
    await cdp.eval("document.querySelector('#tipClose').click()");
    const checkRows="Array.from(document.querySelectorAll('.rtrain')).every(r=>r.querySelector('.rc-from')&&r.querySelector('.rc-to'))";
    await verify('逐趟站名与移动宽度',checkRows+" && document.documentElement.scrollWidth<=375");
    await cdp.eval(card+".scrollIntoView({block:'center',behavior:'instant'})");
    if(process.env.SHOTS){
      await sleep(350);
      const pic=await cdp.send('Page.captureScreenshot',{format:'png'});
      writeFileSync(join(process.env.SHOTS,'radar-test.png'),Buffer.from(pic.data,'base64'));
    }
    const nc="document.querySelector('.rcard[data-city=南昌]')";
    await verify('同一车次多个到站',nc+".querySelectorAll('[data-train=V67]').length===2 && "+nc+".querySelector('.rc-stations').textContent.includes('南昌站')");
    await cdp.eval(nc+".querySelector('details [data-train=V67]').closest('details').querySelector('summary').click()");
    await verify('同车区间可展开',nc+".querySelector('details[open] [data-train=V67] .rc-to').textContent==='南昌站'");
    await cdp.eval(card+".querySelector('.rc-to').click()");
    await verify('站名能打开经停表',"!document.querySelector('#trainModal').hidden && document.querySelector('#tmTitle').textContent.includes('V67')");
    await cdp.eval("closeTrain();document.querySelector('#cityMode [data-m=to]').click()");
    await verify('反查标明出发站',checkRows+" && document.querySelector('.rc-stations').textContent.includes('出发站') && document.querySelector('#wxbar').textContent.includes('目的地')");
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:1200,height:900,deviceScaleFactor:1,mobile:false});
    await verify('反向查询彩蛋匹配出发站',"[...document.querySelectorAll('#rList [data-note]')].every(n=>[...n.closest('.rcard').querySelectorAll('.rc-from')].some(s=>s.textContent===n.querySelector('h4').firstChild.textContent))");
    await verify('桌面布局',"document.documentElement.scrollWidth<=1200");
  }

  if (process.argv.includes('--cutover')) {
    const verify=async(label,expr)=>{if(!await cdp.eval(expr))throw Error(label);console.log('通过',label)};
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
    for(const [day,expected,other] of [['27','沈阳 → 赤峰','佛山 → 深圳'],['28','佛山 → 深圳','沈阳 → 赤峰']]){
      const url=(process.env.FILE || BASE + '/index.html')+'?tab=pair&date=2026-12-'+day+'&train=C1151&from=佛山&to=深圳';
      await cdp.send('Page.navigate',{url});
      await sleep(650);
      for(let i=0;i<70;i++){if(await cdp.eval("document.querySelector('#trainModal')?.hidden===false && location.search.includes('date=2026-12-"+day+"')"))break;await sleep(350)}
      console.log(await cdp.eval("document.querySelector('#tmRoute')?.textContent"),await cdp.eval("document.querySelector('#editionNote')?.textContent"));
      await verify('按日期加载'+day,"document.querySelector('#tmRoute').textContent.includes('"+expected+"') && document.querySelectorAll('#routeVersions button').length===2");
      await verify('星期'+day,'state.day==='+ (day==='27'?7:1));
      await cdp.eval("document.querySelector('#routeVersions button[aria-pressed=false]').click()");
      await verify('切换经停表',"document.querySelector('#tmRoute').textContent.includes('"+other+"')");
      await cdp.eval("closeTrain()");
      await verify('移动布局',"document.documentElement.scrollWidth<=375");
      if(day==='27')await verify('旧 D941',"openTrain('D941') && document.querySelector('#tmTitle').textContent.includes('D944')");
      else await verify('新图直达',"findDirect(resolvePlace('佛山'),resolvePlace('深圳')).some(o=>window.RS.trainCodes(o.t).includes('C1151'))");
    }
    await cdp.eval("document.querySelector('#tab-city').click();document.querySelector('#travelDate').value='2026-12-27';document.querySelector('#travelDate').dispatchEvent(new Event('change'))");
    await sleep(2000);
    await verify('日期控件换图',"DATA.meta.window.to==='2026-12-27' && !document.querySelector('#view-city').hidden && travelDate==='2026-12-27'");
  }
  for (const [from, to, tr] of (process.argv.includes('--cutover') || process.argv.includes('--radar') ? [] : CASES)) {
    const url = `${process.env.FILE || BASE + '/index.html'}?tab=pair&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&${tr}&sort=dur`;
    await cdp.send('Page.navigate', { url });

    const t0 = Date.now();
    let out = null;
    while (Date.now() - t0 < TIMEOUT) {
      await sleep(200);
      try {
        out = await cdp.eval(`(function () {
          const n = document.querySelector('#sumN');
          const t = document.querySelector('#sumT');
          if (!n || !t) return null;
          const sum = n.textContent.trim();
          const sumText = t.textContent.replace(/\\s+/g, ' ').trim();
          // 「正在算换 2 / 3 次…」会以省略号结尾，算完才有箭头
          if (!sum || sumText.includes('…') || !sumText.includes('→')) return null;
          const cards = [...document.querySelectorAll('.trip2')];
          const durs = cards.map((c) => (c.querySelector('.dur') || {}).textContent || '');
          const parse = (s) => {
            const m = s.match(/(\\d+)\\s*小时(?:\\s*(\\d+)\\s*分)?/);
            return m ? +m[1] * 60 + (+m[2] || 0) : null;
          };
          const mins = durs.map(parse).filter((x) => x != null);
          return JSON.stringify({
            worker: !!deepWorker,
            sum: sum,
            sumText: sumText,
            cards: cards.length,
            fastest: mins.length ? Math.min.apply(null, mins) : null
          });
        })()`);
      } catch (e) {
        out = null; // 导航切换中���这一帧取不到
      }
      if (out) break;
    }

    const key = `${from}→${to} ${tr}`;
    results[key] = out ? JSON.parse(out) : { error: 'timeout' };
    const ms = Date.now() - t0;
    console.log(
      key,
      JSON.stringify(results[key]),
      results[key].error ? '' : `(${ms}ms)`
    );
  }

  if (process.argv.includes('--smoke')) {
    const check=async (msg,expr)=>{
      const ok=await cdp.eval(expr);
      if (!ok) throw Error('检查失败 '+msg);
      console.log('通过',msg);
    };
    await cdp.eval("document.querySelector('#view-pair [data-guide]').click()");
    await check('字头说明', "document.querySelectorAll('#prefixGuide[open] .prefix-row').length===11");
    await cdp.eval("document.querySelector('#prefixGuide').close()");
    await cdp.eval("document.querySelector('#trainQuery').value='v';document.querySelector('#trainQuery').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
    await check('V 字头查询', "document.querySelector('#prefixGuide[open] .prefix-summary')?.textContent.includes('普速')");
    await cdp.eval("document.querySelector('#prefixGuide').close();document.querySelector('#trainQuery').value=''");
    const example=async i=>cdp.eval(`document.querySelectorAll('#examples button')[${i}].click()`);
    const change=(id,val)=>cdp.eval(`document.getElementById('${id}').value='${val}';document.getElementById('${id}').dispatchEvent(new Event('change'))`);
    await example(0);
    await check('上海站精确匹配与虹桥接续',`document.querySelector('#toHint').innerText.includes('仅 上海站') && document.querySelector('#sort').value==='smart' && state._visible.some(({p})=>p.t1.c==='G900' && p.t2.c==='G7358') &&
      state._visible.every(({p})=>p.t1.s[p.lg.si][0]==='HGH' && p.t1.s[p.lg.k][0]==='AOH' &&
        p.t2.s[p.k2][0]==='AOH' && p.t2.s[p.j][0]==='SHH' && !p.cross) &&
      new Set(state._visible.map(({p})=>p.t1.n+'/'+p.t2.n)).size===state._visible.length`);
    await example(1);
    await check('推荐优先选择余量充足的同站方案',`state._visible[0].p.t1.c==='C2611' && state._visible[0].dur===240 && state._visible.every((p,i,a)=>!i||p.cost>=a[i-1].cost)`);
    await change('sort','dur');
    await check('切换至用时最短',`state._visible[0].dur===233 && state._visible[0].p.cross`);
    await change('xPolicy','same');
    await check('同站过滤与分享参数',`state._visible.length>0 && state._visible.every(p=>!p.p.cross) && new URLSearchParams(location.search).get('xfer')==='same'`);
    await example(2);
    await check('同城换站按距离估算',`document.querySelector('.gap-info')?.innerText.includes('距离估算') && state._visible.length===1 && !document.querySelector('.gap-info.warn')`);
    await change('xPolicy','checked');
    await check('坐标齐全时 checked 不误杀',`state._visible.length===1`);
    await example(3);
    for(let i=0;i<60;i++) { await sleep(150); if(await cdp.eval('!deepPending')) break; }
    await check('多次换乘与按需返回',`state._visible.length===60 && state._multi.list.every(j=>j.legs.length===3) && !!deepWorker && state._visible.every((p,i,a)=>!i||p.cost>=a[i-1].cost)`);
    await cdp.send('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
    for (const i of [3,0,1,2]) {
      if (i!==3) await example(i);
      await sleep(250);
      await check('375px 宽度示例 '+i,`document.documentElement.scrollWidth<=375 && [...document.querySelectorAll('.trip2')].every(t=>t.scrollWidth<=t.clientWidth)`);
      if (process.env.SHOTS) {
        await cdp.eval("window.scrollTo({top:document.querySelector('#sumN').getBoundingClientRect().top+scrollY-28,behavior:'instant'})");
        await sleep(100);
        const pic=await cdp.send('Page.captureScreenshot',{format:'png'});
        writeFileSync(join(process.env.SHOTS,'demo'+i+'.png'),Buffer.from(pic.data,'base64'));
      }
    }
    await cdp.eval("state.to=''; search()");
    await check('早退同步',`!new URLSearchParams(location.search).has('to') && !document.querySelector('#sumTip').innerText`);
  }

  if (process.argv.includes('--smoke')) {
    // 验证 Worker 初始化异常时，页面是否立即回退到同一搜索核。
    await cdp.eval(`if(deepWorker)deepWorker.terminate();deepWorker=null;
      class InitErrorWorker {
        postMessage(m){if(m.type==='init')setTimeout(()=>this.onmessage({data:{type:'init-error',message:'测试初始化失败'}}),0)}
        terminate(){}
      }
      window.Worker=InitErrorWorker;
      state._multiKey=null;
      document.querySelectorAll('#examples button')[3].click();`);
    for (let i=0;i<25;i++) {await sleep(150); if(await cdp.eval('!deepPending'))break;}
    if (!await cdp.eval(`!deepPending && !deepWorker && !workerPending.size && state._visible?.length===60 && window.__deepErr==='测试初始化失败'`)) throw Error('初始化失败回退异常');
    console.log('通过 Worker 初始化失败立即回退');
  }



  ws.close();
} catch (e) {
  console.error('回归失败：', e.message);
  process.exitCode = 1;
} finally {
  try {
    browser.kill();
  } catch {
    /* 已退出 */
  }
}

/* ---------------- 与基线对比 ---------------- */

const file = 'data/regress-baseline.json';
if (process.exitCode) {
  console.error('测试未完成，未保存基线');
} else if (process.argv.includes('--radar')) {
  console.log('看一座城回归通过');
} else if (process.argv.includes('--cutover')) {
  console.log('调图回归通过');
} else if (process.argv.includes('--save')) {
  if (Object.keys(results).length !== CASES.length || Object.values(results).some(r=>r.error || !r.worker)) throw Error('查询不完整，拒绝保存');
  writeFileSync(file, JSON.stringify(results, null, 2), 'utf8');
  console.log('\n基线已写入', file);
} else if (existsSync(file)) {
  const base = JSON.parse(readFileSync(file, 'utf8'));
  let bad = results && Object.keys(results).length===CASES.length ? 0 : 1;
  for (const k of Object.keys(results)) {
    const a = base[k];
    const b = results[k];
    if (!a) {
      console.log('新增', k);
      continue;
    }
    const diff = [];
    if (b.error) diff.push(b.error);
    if (FORCE_WORKER && !b.worker) diff.push('Worker 未启动');
    if (a.sum !== b.sum) diff.push(`sum ${a.sum}→${b.sum}`);
    if (a.cards !== b.cards) diff.push(`cards ${a.cards}→${b.cards}`);
    if (a.fastest !== b.fastest) diff.push(`fastest ${a.fastest}→${b.fastest}`);
    if (diff.length) {
      console.log('变化', k, diff.join(', '));
      bad++;
    }
  }
  if (bad) process.exitCode = 1;
  console.log(bad ? `\n${bad} 组与基线不同` : '\n全部与基线一致');
}

