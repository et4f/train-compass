// 发布用：把 data/app.json 压成 data/app.json.gz
// 线上首屏慢在 2.8 MB 的 JSON 传输；gzip 后约 1/3，浏览器原生 DecompressionStream 解压。
// 产物不入库（.gitignore 里挡着），发布时由本脚本和 workflow 现场生成。
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const SRC = 'data/app.json';
const raw = readFileSync(SRC);
const gz = gzipSync(raw, { level: 9 });
writeFileSync(SRC + '.gz', gz);

const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log(`gzip ${kb(raw.length)} → ${kb(gz.length)}（省 ${((1 - gz.length / raw.length) * 100).toFixed(0)}%）→ ${SRC}.gz`);
