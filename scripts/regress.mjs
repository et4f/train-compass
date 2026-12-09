// 回归基线：驱动无头 Edge 跑若干城市对，读出方案数与最快耗时
// 用法：
//   node scripts/regress.mjs            # 与基线对比
//   node scripts/regress.mjs --save     # 写入/覆盖基线
// 前置：本地服务已启动（node server.mjs 8812）
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = process.env.PORT || 8812;
const BASE = `http://127.0.0.1:${PORT}`;
const CASES = [
  ['上海', '拉萨', 'tr=2'],
  ['北京', '乌鲁木齐', 'tr=2'],
  ['西安', '昆明', 'tr=2,3'],
  ['上海', '邯郸', 'tr=0,1,2,3'],
  ['哈尔滨', '昆明', 'tr=1,2'],
  ['乌鲁木齐', '厦门', 'tr=1,2'],
];
const WAIT = 9000; // 等深算完成

const probe = (src) => `<!doctype html><meta charset="utf-8">
<style>body{margin:0}iframe{border:0;display:block}</style>
<iframe id="f" style="width:1240px;height:900px" src="${src}"></iframe>
<pre id="o">PENDING</pre>
<script>
const f = document.getElementById('f');
f.onload = () => setTimeout(() => {
  const d = f.contentDocument;
  const cards = [...d.querySelectorAll('.trip2')];
  const durs = cards.map(c => c.querySelector('.dur')?.textContent.trim() || '');
  const parse = (s) => { const m = s.match(/(\\d+)\\s*小时(?:\\s*(\\d+)\\s*分)?/); return m ? (+m[1] * 60 + (+m[2] || 0)) : null; };
  const mins = durs.map(parse).filter((x) => x != null);
  const out = {
    sum: d.querySelector('#sumN')?.textContent || '',
    sumText: (d.querySelector('#sumT')?.textContent || '').replace(/\\s+/g, ' ').trim(),
    cards: cards.length,
    fastest: mins.length ? Math.min(...mins) : null
  };
  document.getElementById('o').textContent = 'JSON:' + JSON.stringify(out);
}, ${WAIT});
</script>`;

const dir = mkdtempSync(join(tmpdir(), 'regress-'));
const probeDir = process.cwd(); // 探针页必须和被测页面同源，放项目根目录
const results = {};

for (const [from, to, tr] of CASES) {
  const src = `index.html?tab=pair&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&${tr}&sort=dur`;
  const page = join(probeDir, '_probe_regress.html');
  writeFileSync(page, probe(src), 'utf8');
  const dom = execFileSync(EDGE, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    `--user-data-dir=${join(dir, 'ud')}`,
    '--window-size=1240,1000', '--hide-scrollbars',
    '--virtual-time-budget=45000', '--dump-dom',
    `${BASE}/_probe_regress.html`,
  ], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const i = dom.indexOf('JSON:');
  const j = dom.indexOf('</pre>', i);
  let parsed = null;
  if (i >= 0 && j > i) {
    try { parsed = JSON.parse(dom.slice(i + 5, j).replace(/&quot;/g, '"')); } catch (e) { parsed = null; }
  }
  const key = `${from}→${to} ${tr}`;
  results[key] = parsed || { error: 'no output' };
  console.log(key, JSON.stringify(results[key]));
}

const file = 'data/regress-baseline.json';
if (process.argv.includes('--save')) {
  writeFileSync(file, JSON.stringify(results, null, 2), 'utf8');
  console.log('\n基线已写入', file);
} else if (existsSync(file)) {
  const base = JSON.parse(readFileSync(file, 'utf8'));
  let bad = 0;
  for (const k of Object.keys(results)) {
    const a = base[k], b = results[k];
    if (!a) { console.log('新增', k); continue; }
    const diff = [];
    if (a.sum !== b.sum) diff.push(`sum ${a.sum}→${b.sum}`);
    if (a.cards !== b.cards) diff.push(`cards ${a.cards}→${b.cards}`);
    if (a.fastest !== b.fastest) diff.push(`fastest ${a.fastest}→${b.fastest}`);
    if (diff.length) { console.log('变化', k, diff.join(', ')); bad++; }
  }
  console.log(bad ? `\n${bad} 组与基线不同` : '\n全部与基线一致');
}
