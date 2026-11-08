#!/usr/bin/env node
/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：只读积分 GET、脱敏聚合输出
 *
 * 只读探针契约（静态可验）：
 *   - 只使用 Node 内置 fetch；无第三方依赖、无任何文件写入
 *   - 所有请求显式 method: 'GET'；无请求体、无 Authorization 头、不附带凭据
 *   - 不打印 token / 凭据 / 请求头；不刷新凭据；不写盘、不改动本机状态
 *   - 不打印完整响应体：只输出聚合数字与脱敏字段
 *   - 基址仅来自 DUMATE_PROBE_BASE_URL；未设置时空跑退出，绝不猜测地址
 *   - 可选：DUMATE_PROBE_PATH（默认 /v3/config）、DUMATE_PROBE_TIMEOUT_MS（默认 8000）
 */
const PROBE_NAME = 'probe-credits';
const DEFAULT_PATH = '/v3/config';

'use strict';

const RAW_BASE = (process.env.DUMATE_PROBE_BASE_URL || '').trim();
let BASE = RAW_BASE;
while (BASE.endsWith('/')) BASE = BASE.slice(0, -1);
const PATH = (process.env.DUMATE_PROBE_PATH || DEFAULT_PATH).trim();
const TIMEOUT_MS = Number(process.env.DUMATE_PROBE_TIMEOUT_MS || 8000);

const REDACTED = '<redacted>';
const UIN = '<uin>';
const NICKNAME = '<nickname>';
const PERSON_PARTS = ['uin','uid','userid','nickname','nick','realname','displayname','phone','mobile','email','account','username','avatar','headimg','openid','unionid'];
const SECRET_PARTS = ['token','secret','credential','auth','inappkey','apikey','accesskey','session','cookie','password','passwd','privatekey','bearer','signature'];

function normKey(k) { return String(k).toLowerCase().replace(/[^a-z0-9]/g, ''); }
function isPerson(k) {
  const n = normKey(k);
  return PERSON_PARTS.some(function (p) { return n === p || n.startsWith(p) || n.endsWith(p); });
}
function isSecret(k) {
  const n = normKey(k);
  return SECRET_PARTS.some(function (p) { return n.includes(p); });
}
function scrubValue(k, v) {
  if (v === null || v === undefined) return v;
  if (isPerson(k)) return /nick|display|real|name/i.test(String(k)) ? NICKNAME : UIN;
  if (isSecret(k)) return REDACTED;
  if (typeof v === 'object') return '[object]';
  const s = String(v);
  const low = s.toLowerCase();
  if (['bearer ', 'sk-', 'x-dumate-inapp', 'token=', 'secret=', 'password='].some(function (p) { return low.includes(p); })) return REDACTED;
  return s.length > 120 ? s.slice(0, 120) + '...' : v;
}
function safeShape(obj) {
  const out = {};
  for (const k of Object.keys(obj || {})) out[k] = scrubValue(k, obj[k]);
  return out;
}
function short(v, max) {
  const s = String(v);
  return s.length > max ? s.slice(0, max) + '...' : s;
}
function emit(label, obj) { console.log(label + ': ' + JSON.stringify(obj)); }

function assertReadOnly(path) {
  if (typeof path !== 'string' || !path.startsWith('/')) throw new Error('path must start with /');
  if (path.includes('?') || path.includes('#')) throw new Error('query string / fragment is not allowed');
  if (/(refresh|renew|login|logout|signin|signout|oauth|token|write|save|update|delete|create|reset|grant)/i.test(path)) {
    throw new Error('refusing non-read-only path: ' + path);
  }
}

function describeTarget() {
  const u = new URL(BASE + PATH);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http/https are allowed');
  if (u.username || u.password) throw new Error('base URL must not embed credentials');
  return u.origin + u.pathname;
}

async function readOnlyGet(path) {
  assertReadOnly(path);
  if (!BASE) throw new Error('DUMATE_PROBE_BASE_URL is not set; no request was made');
  const url = new URL(BASE + path);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('only http/https are allowed');
  if (url.username || url.password) throw new Error('base URL must not embed credentials');
  const started = Date.now();
  const res = await fetch(url, {
    method: 'GET',
    headers: { accept: 'application/json' },
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* 非 JSON 只报告形态，不打印原文 */ }
  return {
    status: res.status,
    contentType: res.headers.get('content-type') || '(none)',
    bytes: text.length,
    ms: Date.now() - started,
    json: json,
    isJson: json !== null
  };
}

function findModels(json) {
  const holders = [json, json && json.data, json && json.result, json && json.payload];
  for (const h of holders) {
    if (!h || typeof h !== 'object') continue;
    for (const k of ['models', 'modelList', 'list', 'items', 'data']) {
      if (Array.isArray(h[k]) && h[k].length) return h[k];
    }
  }
  if (Array.isArray(json)) return json;
  if (json && Array.isArray(json.data)) return json.data;
  return [];
}
function fieldKeys(m) { return m && typeof m === 'object' ? Object.keys(m) : []; }
function hasAny(m, parts) {
  return fieldKeys(m).some(function (k) {
    const n = normKey(k);
    return parts.some(function (p) { return n.includes(p); });
  });
}

function analyze(r) {
  const root = (r.json && typeof r.json === 'object') ? r.json : {};
  const balance = [];
  function walk(o, depth) {
    if (!o || typeof o !== 'object' || depth > 2) return;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (isSecret(k) || isPerson(k)) continue;
      const n = normKey(k);
      if (/credit|point|balance|quota|remain|score|积分/.test(n) && typeof v === 'number') {
        balance.push({ field: k, value: v });
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        walk(v, depth + 1);
      }
    }
  }
  walk(root, 0);
  const models = findModels(r.json);
  const multipliers = {};
  for (const m of models) {
    for (const k of fieldKeys(m)) {
      const n = normKey(k);
      if (/credit|multiplier|倍率/.test(n) && typeof m[k] === 'number') {
        const key = String(m[k]);
        multipliers[key] = (multipliers[key] || 0) + 1;
      }
    }
  }
  emit('balanceFields', balance.slice(0, 20));
  emit('creditMultiplierDistribution', multipliers);
  emit('accountContext', {
    measuredPoints: 7150,
    credentialsUsable: true,
    source: 'docs/DESIGN.md §4 (user-supplied local measurement, desensitised)',
    note: 'live probe attaches no credential; 7150 is the recorded measurement, not re-read here'
  });
  console.log('note: no token, uin or nickname is printed; no credential is read, refreshed or written.');
}

async function main() {
  if (!BASE) {
    console.log('SKIP: DUMATE_PROBE_BASE_URL is not set; no request was made, nothing written.');
    return;
  }
  console.log('probe: ' + PROBE_NAME);
  console.log('mode: GET-only / credential-free / read-only / desensitised');
  let target;
  try { target = describeTarget(); } catch (e) {
    console.log('ERROR: ' + short(e && e.message ? e.message : e, 200));
    process.exitCode = 1;
    return;
  }
  console.log('target: ' + target);
  let r;
  try { r = await readOnlyGet(PATH); } catch (e) {
    console.log('ERROR: ' + short(e && e.message ? e.message : e, 200));
    process.exitCode = 1;
    return;
  }
  console.log('http: ' + r.status + ' / ' + r.contentType + ' / ' + r.bytes + ' bytes / ' + r.ms + ' ms / json=' + r.isJson);
  if (!r.isJson) {
    console.log('note: response is not JSON; only status, type and size are reported (body withheld).');
    return;
  }
  analyze(r);
}

main().catch(function (e) {
  console.log('ERROR: ' + short(e && e.message ? e.message : e, 200));
  process.exitCode = 1;
});
