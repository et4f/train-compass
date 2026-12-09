/**
 * 用 GitHub Git Data API 推送（github.com:443 连不上时的备用通道，api.github.com 仍可达）
 *
 * 用法：
 *   node scripts/_api-push.mjs main <message> <file1> [file2 ...]
 *   node scripts/_api-push.mjs pages <message> <dir>
 *
 * main  ：以远端 main 的 tree 为 base，只更新给定文件
 * pages ：用 <dir> 整个目录建一棵新树（孤儿提交），force 更新 gh-pages
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const TOKEN = fs
  .readFileSync(process.env.TOKEN_FILE || path.join(ROOT, '..', '夜宿火车', '.token.txt'), 'utf8')
  .trim();
const API = 'https://api.github.com';
const REPO = 'et4f/train-compass';
const MODE = process.argv[2];
const BRANCH = MODE === 'main' ? 'main' : 'gh-pages';
const MESSAGE = process.argv[3] || 'update';

async function api(pathname, opts = {}) {
  const r = await fetch(API + pathname, {
    ...opts,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'train-compass',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  const text = await r.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  if (!r.ok) throw new Error(`${pathname} -> ${r.status} ${data.message || ''}`);
  return data;
}

async function blob(file) {
  const content = fs.readFileSync(file).toString('base64');
  const b = await api(`/repos/${REPO}/git/blobs`, {
    method: 'POST',
    body: JSON.stringify({ content, encoding: 'base64' }),
  });
  return b.sha;
}

function walk(dir, base = '') {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    if (fs.statSync(abs).isDirectory()) out.push(...walk(abs, rel));
    else out.push({ abs, rel });
  }
  return out;
}

async function pushMain(files) {
  const head = await api(`/repos/${REPO}/git/ref/heads/${BRANCH}`);
  const parent = await api(`/repos/${REPO}/git/commits/${head.object.sha}`);
  console.log('父提交:', parent.sha.slice(0, 7));

  const tree = [];
  for (const f of files) {
    const abs = path.join(ROOT, f);
    const rel = f.replace(/\\/g, '/');
    if (!fs.existsSync(abs)) {
      tree.push({ path: rel, mode: '100644', type: 'blob', sha: null });
      console.log('删除', rel);
      continue;
    }
    tree.push({ path: rel, mode: '100644', type: 'blob', sha: await blob(abs) });
    console.log('上传', rel);
  }

  const newTree = await api(`/repos/${REPO}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({ base_tree: parent.tree.sha, tree }),
  });
  const commit = await api(`/repos/${REPO}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({ message: MESSAGE, tree: newTree.sha, parents: [parent.sha] }),
  });
  await api(`/repos/${REPO}/git/refs/heads/${BRANCH}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: commit.sha }),
  });
  console.log('main →', commit.sha.slice(0, 7));
}

async function pushPages(dir) {
  const entries = walk(dir);
  const tree = [];
  let done = 0;
  for (const e of entries) {
    tree.push({ path: e.rel, mode: '100644', type: 'blob', sha: await blob(e.abs) });
    if (++done % 4 === 0) console.log(`  …${done}/${entries.length}`);
  }
  const newTree = await api(`/repos/${REPO}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({ tree }),
  });
  const commit = await api(`/repos/${REPO}/git/commits`, {
    method: 'POST',
    body: JSON.stringify({ message: MESSAGE, tree: newTree.sha, parents: [] }),
  });
  try {
    await api(`/repos/${REPO}/git/refs/heads/${BRANCH}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha, force: true }),
    });
  } catch {
    await api(`/repos/${REPO}/git/refs`, {
      method: 'POST',
      body: JSON.stringify({ ref: `refs/heads/${BRANCH}`, sha: commit.sha }),
    });
  }
  console.log(`gh-pages → ${commit.sha.slice(0, 7)}（${entries.length} 个文件）`);
}

if (MODE === 'main') await pushMain(process.argv.slice(4));
else await pushPages(process.argv[4] || '.pub');
