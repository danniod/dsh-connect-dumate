// 从 git tag 历史生成 CHANGELOG 条目（仅追加，不覆盖已有条目）。
// 用法：node scripts/update-changelog.mjs <version>   例：node scripts/update-changelog.mjs 0.3.3
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('用法：node scripts/update-changelog.mjs <version>（需为语义化版本，不带 v 前缀）');
  process.exit(1);
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

const tag = "v" + version;
try { git(['rev-parse', '-q', '--verify', 'refs/tags/' + tag]); }
catch { console.log('tag ' + tag + ' 不存在，跳过'); process.exit(0); }

const header = '# Changelog\n\n本文件由 .github/workflows/release.yml 在推送 tag 时自动生成。\n格式遵循 Keep a Changelog，版本号遵循 Semantic Versioning。\n\n';
let md = existsSync('CHANGELOG.md') ? readFileSync('CHANGELOG.md', 'utf8') : header;
if (md.includes('## [' + version + ']')) {
  console.log('CHANGELOG.md 已含版本 ' + version + '，跳过');
  process.exit(0);
}

const prev = (() => { try { return git(['describe', '--tags', '--abbrev=0', tag + '^']); } catch { return null; } })();
const range = prev ? prev + '..' + tag : tag;
const date = git(['log', '-1', '--format=%cs', tag]);

const lines = git(['log', '--no-merges', '--pretty=format:%s', range]).split('\n').filter(Boolean);
const groups = { 'Features': [], 'Fixes': [], 'Docs': [], 'Other': [] };
for (const line of lines) {
  const lower = line.toLowerCase();
  if (lower.startsWith('feat')) groups.Features.push(line);
  else if (lower.startsWith('fix')) groups.Fixes.push(line);
  else if (lower.startsWith('docs')) groups.Docs.push(line);
  else groups.Other.push(line);
}

let entry = '## [' + version + '] - ' + date + '\n\n';
for (const [name, items] of Object.entries(groups)) {
  if (!items.length) continue;
  entry += '### ' + name + '\n\n';
  for (const item of items) entry += '- ' + item + '\n';
  entry += '\n';
}

if (md.startsWith(header)) {
  md = header + '\n' + entry + md.slice(header.length);
} else {
  const firstHeading = md.indexOf('\n## ');
  const insertAt = firstHeading === -1 ? md.length : firstHeading + 1;
  md = md.slice(0, insertAt) + '\n' + entry + md.slice(insertAt);
}
writeFileSync('CHANGELOG.md', md);
console.log('CHANGELOG.md 已写入版本 ' + version + '（' + lines.length + ' 条提交）');
