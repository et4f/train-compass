/* 把整个应用压成单个 HTML 文件：样式、脚本、时刻表数据全部内联，双击即可用 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const html = read('index.html');
const css = read('style.css');
const js = read('app.js');
const radar = read('radar.js');
const search = read('search.js');
// 单文件版在 Blob Worker 里执行同一份搜索核。浏览器禁用 Worker 时由页面直接计算。
const worker = search + '\n' + read('worker-deep.js').replace(/^importScripts\([^)]*\);/m,'');
const workerText = JSON.stringify(worker).replace(/</g,'\\u003c');
const data = read('data/app.json');

// 底图直接内联成 data URI，单文件版才不会缺图
const fontUris = {};
for (const w of ['oppo-400', 'oppo-700']) {
  fontUris[`assets/fonts/${w}.woff2`] =
    `data:font/woff2;base64,${fs.readFileSync(path.join(root, `assets/fonts/${w}.woff2`)).toString('base64')}`;
}
function inlineFonts(text) {
  let out = text;
  for (const [file, uri] of Object.entries(fontUris)) out = out.split(file).join(uri);
  return out;
}
const mapPng = fs.readFileSync(path.join(root, 'assets/china-standard-map.png')).toString('base64');
const mapUri = `data:image/png;base64,${mapPng}`;

// 内联进 <script> 时，只要不出现 </script 就安全
const safeJson = data.replace(/<\//g, '<\\/');

let out = html
  .replace('每天更新一次，为运行图计划时刻','离线快照仅供参考，未覆盖日期的开行请查 12306')
  .replace('12306 公开时刻表 · 每日更新','12306 公开时刻表 · 离线快照')
  .replace('<b>声明</b>与 12306 无关联', '<b>声明</b>这是离线单文件版，时刻表已打包在文件里，不联网、不更新。与 12306 无关联')
  .replace('</head>', '<style>' + inlineFonts(css) + '</style>\n</head>')
  .replace('<body>', '<body class="offline">')
  .replace(/<script src="search\.js(\?[^"]*)?"><\/script>/, () => `<script>\n${search}\nwindow.__ROUTER_WORKER__ = ${workerText};\n</script>`)
  .replace(/<script src="radar\.js(\?[^"]*)?"><\/script>/, `<script>\n${radar.split('assets/china-standard-map.png').join(mapUri)}\n</script>`)
  .replace(/<script src="app\.js(\?[^"]*)?"><\/script>/, () => `<script>window.__NIGHT_DATA__ = ${safeJson};</script>\n<script>\n${js}\n</script>`);

// 去掉原本的外链样式与脚本引用
out = out.replace(/<link rel="stylesheet" href="style\.css(\?[^"]*)?" \/>/, '');

const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });
const outFile = path.join(distDir, '车次罗盘.html');
fs.writeFileSync(outFile, out);

// 顺手打一个 zip，聊天软件传大文件更省事（只放一个文件，不压缩目录结构）
function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const name = Buffer.from('车次罗盘.html', 'utf8');
const raw = fs.readFileSync(outFile);
const deflated = zlib.deflateRawSync(raw, { level: 9 });
const crc = crc32(raw);

const local = Buffer.alloc(30);
local.writeUInt32LE(0x04034b50, 0);
local.writeUInt16LE(20, 4);      // version
local.writeUInt16LE(0x0800, 6);  // UTF-8 文件名
local.writeUInt16LE(8, 8);       // deflate
local.writeUInt16LE(0, 10);      // time
local.writeUInt16LE(0x21, 12);   // date (1996-01-01，固定值保证可复现)
local.writeUInt32LE(crc, 14);
local.writeUInt32LE(deflated.length, 18);
local.writeUInt32LE(raw.length, 22);
local.writeUInt16LE(name.length, 26);
local.writeUInt16LE(0, 28);

const central = Buffer.alloc(46);
const offset = 0;
central.writeUInt32LE(0x02014b50, 0);
central.writeUInt16LE(20, 4);
central.writeUInt16LE(20, 6);
central.writeUInt16LE(0x0800, 8);
central.writeUInt16LE(8, 10);
central.writeUInt16LE(0, 12);
central.writeUInt16LE(0x21, 14);
central.writeUInt32LE(crc, 16);
central.writeUInt32LE(deflated.length, 20);
central.writeUInt32LE(raw.length, 24);
central.writeUInt16LE(name.length, 28);
central.writeUInt16LE(0, 30);
central.writeUInt16LE(0, 32);
central.writeUInt16LE(0, 34);
central.writeUInt16LE(0, 36);
central.writeUInt32LE(0, 38);
central.writeUInt32LE(offset, 42);

const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(0, 4);
end.writeUInt16LE(0, 6);
end.writeUInt16LE(1, 8);
end.writeUInt16LE(1, 10);
end.writeUInt32LE(central.length + name.length, 12);
end.writeUInt32LE(local.length + name.length + deflated.length, 16);
end.writeUInt16LE(0, 20);

const zipFile = path.join(distDir, '车次罗盘.zip');
fs.writeFileSync(zipFile, Buffer.concat([local, name, deflated, central, name, end]));

const mb = (n) => (n / 1024 / 1024).toFixed(2) + ' MB';
console.log(`HTML ${mb(raw.length)}  →  ${outFile}`);
console.log(`ZIP  ${mb(fs.statSync(zipFile).size)}  →  ${zipFile}`);
