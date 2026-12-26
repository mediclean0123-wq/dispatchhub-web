'use strict';

/**
 * driver-ops.js のブラウザ糊付け（boot_）の回帰テスト。
 *   狙い：
 *     (1) driver-ops.js は liff.init を呼ばない（＝ページ全体で init が2回にならない）。
 *     (2) idToken をポーリングして待ち、取れたら描画（render_）まで進む。
 *     (3) 上限（POLL_MAX）まで取れなければ、真っ白ではなく案内メッセージを出す。
 *
 * driver-ops.js は Node では module.exports で早期 return するため純関数しか見えない。
 * そこで vm で「ブラウザ相当のグローバル（window/document/liff/タイマー）」を与え、
 * module を与えずに実行して糊付け（boot_）を動かす。依存追加はしない。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const Linkify = require('./_webroot').webRequire('linkify.js');
const OPS_SRC = fs.readFileSync(require('./_webroot').webPath('driver-ops.js'), 'utf8');
const DRV_SRC = fs.readFileSync(require('./_webroot').webPath('driver.js'), 'utf8');

let passed = 0;
const pending = [];
function test(name, fn) { pending.push({ name, fn }); }

// ── ブラウザ相当のスタブ ───────────────────────────────────────────

function makeEl() {
  return {
    innerHTML: '', hidden: true, textContent: '', style: {}, offsetWidth: 0,
    addEventListener: function () {}, appendChild: function () {},
    querySelector: function () { return null; },
    classList: { add: function () {}, remove: function () {} }
  };
}
function makeDoc() {
  const els = {};
  return {
    readyState: 'complete',
    getElementById: function (id) { return (els[id] || (els[id] = makeEl())); },
    createElement: function () { return makeEl(); },
    head: { appendChild: function () {} },
    body: makeEl(),
    documentElement: makeEl(),
    addEventListener: function () {},
    querySelector: function () { return null; }
  };
}
// tokenFor(callIndex) → idToken 文字列 or null（呼ばれるたびに callIndex が増える）
function makeLiff(tokenFor) {
  return {
    initCalls: 0, loginCalls: 0, getCalls: 0,
    init: function () { this.initCalls++; return Promise.resolve(); },
    login: function () { this.loginCalls++; },
    isLoggedIn: function () { return true; },
    getIDToken: function () { const t = tokenFor(this.getCalls); this.getCalls++; return t; }
  };
}
function makeFetch() {
  const fn = function (url, options) {
    const body = JSON.parse(options.body);
    fn.calls.push(body);
    let resp;
    if (body.action === 'getMyVehicle') resp = { ok: true, date: '2026-12-09', staffName: 'X', slots: [] };
    else if (body.action === 'getMyDriverOps') resp = { ok: true, date: '2026-12-09', driver: '', cars: [], linenTasks: [] };
    else resp = { ok: true };
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(resp); } });
  };
  fn.calls = [];
  return fn;
}

// vm コンテキストを作って scripts を順に実行する。
function runScripts(scripts, cfg, liff) {
  const timers = [];
  const win = { DISPATCH_CONFIG: cfg, Linkify: Linkify };
  const fetchFn = makeFetch();
  win.fetch = fetchFn;
  const doc = makeDoc();
  const sandbox = {
    window: win, document: doc, liff: liff, fetch: fetchFn,
    setTimeout: function (fn) { timers.push(fn); return timers.length; },
    clearTimeout: function () {}, setInterval: function () { return 1; }, clearInterval: function () {},
    console: { log: function () {}, error: function () {}, warn: function () {} }
  };
  const ctx = vm.createContext(sandbox);
  scripts.forEach(function (src, i) {
    vm.runInContext(src, ctx, { filename: 'script-' + i + '.js' });
  });
  const root = doc.getElementById('driver-ops-root');
  return { root: root, liff: liff, fetch: fetchFn, timers: timers, doc: doc };
}

// 貯まったタイマー（擬似 setTimeout）を順に実行しつつ、Promise を settle させる。
async function drain(env) {
  for (let i = 0; i < 1000 && env.timers.length; i++) {
    const fn = env.timers.shift();
    fn();
    await Promise.resolve(); await Promise.resolve();
  }
  for (let k = 0; k < 10; k++) await Promise.resolve();
}

const CFG_BASE = {
  DRIVER_OPS_UI: true, DRIVER_LIFF_ID: '2012021038-TEST',
  GAS_API_URL: 'https://example.test/exec'
};

// ── テスト ─────────────────────────────────────────────────────────

console.log('\ndriver-ops.js は liff.init を呼ばない（二重 init を起こさない）');

test('(1) ポーリング成功時も liff.init は0回・liff.login も0回', async function () {
  const liff = makeLiff(function (i) { return i < 2 ? null : 'TOK'; });
  const env = runScripts([OPS_SRC], Object.assign({ DRIVER_OPS_MOCK: true }, CFG_BASE), liff);
  await drain(env);
  assert.strictEqual(liff.initCalls, 0, 'driver-ops.js が liff.init を呼んでいる');
  assert.strictEqual(liff.loginCalls, 0, 'driver-ops.js が liff.login を呼んでいる');
});

test('(1b) ページ全体（driver.js＋driver-ops.js）で liff.init はちょうど1回', async function () {
  const liff = makeLiff(function () { return 'TOK'; });
  // driver.js → driver-ops.js の順（driver.html と同じ）。
  const env = runScripts([DRV_SRC, OPS_SRC], CFG_BASE, liff);
  await drain(env);
  assert.strictEqual(liff.initCalls, 1, 'init が1回でない（driver.js の1回だけのはず）');
  // 両画面がそれぞれの API を叩いている（idToken を使えている）。
  const actions = env.fetch.calls.map(function (b) { return b.action; });
  assert.ok(actions.indexOf('getMyVehicle') >= 0, 'driver.js の getMyVehicle が呼ばれていない');
  assert.ok(actions.indexOf('getMyDriverOps') >= 0, 'driver-ops.js の getMyDriverOps が呼ばれていない');
});

console.log('\nポーリングで idToken を待ち、取れたら描画まで進む');

test('(2) idToken が遅れて取れても、ポーリングして render_ まで進む', async function () {
  const liff = makeLiff(function (i) { return i < 2 ? null : 'TOK'; });
  const env = runScripts([OPS_SRC], Object.assign({ DRIVER_OPS_MOCK: true }, CFG_BASE), liff);
  await drain(env);
  assert.strictEqual(liff.getCalls, 3, 'getIDToken が3回（null×2 → TOK）で呼ばれていない: ' + liff.getCalls);
  assert.strictEqual(env.root.hidden, false, '描画後も root が hidden のまま');
  assert.ok(env.root.innerHTML.indexOf('いまの指示') >= 0, '指示カードが描画されていない');
  assert.ok(env.root.innerHTML.indexOf('リネン搬入') >= 0, 'モックの指示内容が出ていない');
});

console.log('\n上限まで取れなければ案内を出す（真っ白にしない）');

test('(3) idToken が取れないまま上限に達したら、枠＋案内メッセージを出す', async function () {
  const liff = makeLiff(function () { return null; });   // ずっと null
  const env = runScripts([OPS_SRC], CFG_BASE, liff);     // 実APIでも良い（到達しない）
  await drain(env);
  assert.strictEqual(liff.initCalls, 0);
  // POLL_MAX=40 → getIDToken は 41 回（tries 0..40）で打ち切り。
  assert.strictEqual(liff.getCalls, 41, '打ち切り回数が POLL_MAX+1(41) でない: ' + liff.getCalls);
  assert.strictEqual(env.root.hidden, false, '案内表示後も root が hidden のまま');
  assert.ok(env.root.innerHTML.indexOf('ログインの確認に時間') >= 0, '案内メッセージが出ていない');
  assert.strictEqual(env.fetch.calls.length, 0, '上限時に API を叩いてしまっている');
});

(async function () {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log('  ✓ ' + t.name); }
    catch (e) { console.error('  ✗ ' + t.name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed');
})();
