import { spawn } from 'node:child_process';
import fs from 'node:fs';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const port = 9334;
const url = process.argv[2];
const text = process.argv[3] || 'd94';
const tag = process.argv[4] || 'a';
const proc = spawn(EDGE, ['--headless=new','--disable-gpu','--no-sandbox','--no-first-run',
  `--remote-debugging-port=${port}`,`--user-data-dir=${process.env.TEMP}\\cdp_${Date.now()}`,
  '--window-size=1240,860', url], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let list;
for (let i = 0; i < 40; i++) {
  try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); if (list.find(t => t.type === 'page' && t.webSocketDebuggerUrl)) break; } catch {}
  await sleep(250);
}
const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const waits = new Map();
const send = (m, p = {}) => new Promise((res) => { const i = ++id; waits.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && waits.has(m.id)) { waits.get(m.id)(m.result); waits.delete(m.id); } };
await new Promise(r => (ws.onopen = r));
await send('Page.enable'); await send('Runtime.enable');
await sleep(4500);
await send('Runtime.evaluate', { expression: `document.getElementById('trainQuery').focus()` });
await send('Input.insertText', { text });
await sleep(150);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
await sleep(900);
const state = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const m = document.getElementById('trainModal'); const t = document.getElementById('tqTip'); const p = document.querySelector('.tm-panel'); const r = p && p.getBoundingClientRect(); return { modalHidden: m && m.hidden, tipHidden: t && t.hidden, tip: t && t.textContent, rect: r && [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], title: (document.getElementById('tmTitle')||{}).textContent, stops: document.querySelectorAll('#tmStops li').length }; })()` });
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(process.env.TEMP + `\\cdp_${tag}.png`, Buffer.from(shot.data, 'base64'));
console.log('STATE', JSON.stringify(state.result.value));
ws.close(); proc.kill();
