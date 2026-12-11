/**
 * 把历史上的逐日开行清单并进 data/history/daily/<日期>.json
 *
 * 来源（两处旧存档）：
 *   1) ../夜宿火车/data/daymask.json     2026-11-26 ~ 2026-12-07，12 天
 *   2) data/week/<日期>.json            2026-12-03 ~ 2026-12-09，7 天
 * 合并策略：同一天取并集（任一侧见过都算开行）；保留最近 90 天。
 *
 * 用法：node scripts/migrate-history.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'data');
const OUT = path.join(DATA, 'history', 'daily');
const KEEP = 90;

const days = new Map(); // iso -> Set(trainNo)
const add = (iso, list) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Array.isArray(list)) return;
  let s = days.get(iso);
  if (!s) days.set(iso, (s = new Set()));
  for (const no of list) if (no) s.add(no);
};

try {
  const dm = JSON.parse(await fs.readFile(path.join(ROOT, '..', '夜宿火车', 'data', 'daymask.json'), 'utf8'));
  for (const [iso, list] of Object.entries(dm)) add(iso, list);
  console.log(`夜宿火车 daymask：${Object.keys(dm).length} 天`);
} catch (e) {
  console.warn('夜宿火车 daymask 读不到：' + e.message);
}

try {
  for (const f of await fs.readdir(path.join(DATA, 'week'))) {
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) continue;
    add(f.slice(0, 10), JSON.parse(await fs.readFile(path.join(DATA, 'week', f), 'utf8')));
  }
  console.log('data/week：已并入');
} catch (e) {
  console.warn('data/week 读不到：' + e.message);
}

const isos = [...days.keys()].sort();
const keep = isos.slice(-KEEP);
await fs.mkdir(OUT, { recursive: true });
for (const iso of keep) {
  const list = [...days.get(iso)].sort();
  await fs.writeFile(path.join(OUT, iso + '.json'), JSON.stringify(list));
}
// 清掉超过保留期的
for (const f of await fs.readdir(OUT).catch(() => [])) {
  if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(f)) continue;
  if (!keep.includes(f.slice(0, 10))) await fs.unlink(path.join(OUT, f));
}

const per = keep.map((iso) => days.get(iso).size);
console.log(`写入 ${keep.length} 天：${keep[0]} ~ ${keep[keep.length - 1]}，日均 ${Math.round(per.reduce((a, b) => a + b, 0) / per.length)} 趟`);
