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
const debugPort = 9300 + (process.pid % 300);
const browser = spawn(
  EDGE,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    `--user-data-dir=${ud}`,
    `--remote-debugging-port=${debugPort}`,
    '--window-size=1240,1000',
    '--hide-scrollbars',
    'about:blank',
  ],
  { stdio: 'ignore' }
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

  for (const [from, to, tr] of CASES) {
    const url = `${BASE}/index.html?tab=pair&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&${tr}&sort=dur`;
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
if (process.argv.includes('--save')) {
  writeFileSync(file, JSON.stringify(results, null, 2), 'utf8');
  console.log('\n基线已写入', file);
} else if (existsSync(file)) {
  const base = JSON.parse(readFileSync(file, 'utf8'));
  let bad = 0;
  for (const k of Object.keys(results)) {
    const a = base[k];
    const b = results[k];
    if (!a) {
      console.log('新增', k);
      continue;
    }
    const diff = [];
    if (a.sum !== b.sum) diff.push(`sum ${a.sum}→${b.sum}`);
    if (a.cards !== b.cards) diff.push(`cards ${a.cards}→${b.cards}`);
    if (a.fastest !== b.fastest) diff.push(`fastest ${a.fastest}→${b.fastest}`);
    if (diff.length) {
      console.log('变化', k, diff.join(', '));
      bad++;
    }
  }
  console.log(bad ? `\n${bad} 组与基线不同` : '\n全部与基线一致');
}
