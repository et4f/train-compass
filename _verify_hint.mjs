import { spawn } from 'node:child_process';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9352;
const url = 'http://127.0.0.1:8814/index.html?tab=city&rcity=' + encodeURIComponent('天津');
const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${process.env.TEMP}\\v332c_${Date.now()}`,
  '--window-size=1080,1312', '--hide-scrollbars', url], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let list; for (let i = 0; i < 40; i++) { try { list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); if (list.find(t => t.type === 'page' && t.webSocketDebuggerUrl)) break; } catch {} await sleep(250); }
const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
const ws = new WebSocket(page.webSocketDebuggerUrl); let id = 0; const waits = new Map();
const send = (m, p = {}) => new Promise((res) => { const i = ++id; waits.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && waits.has(m.id)) { waits.get(m.id)(m.result); waits.delete(m.id); } };
await new Promise(r => (ws.onopen = r));
await send('Page.enable'); await send('Runtime.enable');
const ev = async (e) => (await send('Runtime.evaluate', { returnByValue: true, expression: e, awaitPromise: true })).result.value;
for (let i = 0; i < 40; i++) { if ((await ev("document.querySelectorAll('#rList .rcard').length")) > 3) break; await sleep(400); }
const opts = await ev("[...document.querySelectorAll('#rDay option')].map(o=>o.textContent)");
const out = [];
for (const idx of ['0', '1', '4', '5', '6']) {
  await ev(`(()=>{const s=document.querySelector('#rDay');s.value='${idx}';s.dispatchEvent(new Event('change'))})()`);
  await sleep(1000);
  out.push(await ev(`JSON.stringify((()=>{
    const hint=document.querySelector('#rList .rhint');
    const cards=[...document.querySelectorAll('#rList .rcard')].map(c=>c.dataset.city);
    const zz=[...document.querySelectorAll('#rList .rcard')].find(c=>c.dataset.city==='郑州');
    return { day: document.querySelector('#rDay').value, hint: hint?hint.textContent.trim():null,
      zzTrains: zz?[...zz.querySelectorAll('.rtrain')].map(r=>r.dataset.train):null, cards: cards.length };
  })())`));
}
console.log('options:', JSON.stringify(opts));
out.forEach(o => console.log(o));
ws.close(); proc.kill();
