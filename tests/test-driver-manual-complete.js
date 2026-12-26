'use strict';

/**
 * ドライバー画面のイレギュラー用「手動完了」（driver-ops.js のブラウザ糊付け＋純関数）。
 *   1) 確認 → はい → その移動が完了になり、次の移動タスクが「いまの指示」に進む。
 *   2) 確認でキャンセルしたら、何も変わらない（driverCompleteTask を呼ばない・状態そのまま）。
 *   3) 「いまの指示」の未完了タスクの行だけ、バッジが「→完了」ボタン（押せる見た目）になる。
 *   4) 今日以外（閲覧のみ）はボタンを出さない。
 *   （他人のタスクを操作できないことは GAS 側テスト test-driver-manual-complete.js で担保）
 *
 * 純関数は require、糊付けは test-driver-warehouse-return-dom.js と同じく vm でブラウザ相当に実行する。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const Ops = require('./_webroot').webRequire('driver-ops.js');
const Linkify = require('./_webroot').webRequire('linkify.js');
const OPS_SRC = fs.readFileSync(require('./_webroot').webPath('driver-ops.js'), 'utf8');

let passed = 0;
const pending = [];
function test(name, fn) { pending.push({ name, fn }); }

// ── 純関数 ───────────────────────────────────────────────────────
console.log('\n純関数：完了リクエストの組み立て・次タスクへの進行');

function sync(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

sync('buildCompleteRequest_：driverCompleteTask・taskKey・expectedUpdatedAt・idToken を載せる', function () {
  const r = Ops.buildCompleteRequest_({ date: '2026-12-12', taskKey: 'move:2026-12-12:MV-1', expectedUpdatedAt: 'T-M1' }, 'TOK');
  assert.strictEqual(r.action, 'driverCompleteTask');
  assert.strictEqual(r.taskKey, 'move:2026-12-12:MV-1');
  assert.strictEqual(r.expectedUpdatedAt, 'T-M1');
  assert.strictEqual(r.idToken, 'TOK');
});

sync('完了にした移動の次の未完了タスクが「いまの指示」に進む（normalizeBoard_）', function () {
  const mv = (taskKey, status) => ({ taskKey, kind: '物件へ移動', instruction: 'x', propertyCode: 'A', status, updatedAt: taskKey + '-u' });
  const before = { date: '2026-12-12', driver: '', cars: [{ vehicleId: 'V01', slot: 'ALL', stops: [], movements: [] }],
    movements: [mv('move:2026-12-12:MV-1', '指示済み'), mv('move:2026-12-12:MV-2', '指示済み')] };
  const v1 = Ops.normalizeBoard_(before);
  assert.strictEqual(v1.instruction.taskKey, 'move:2026-12-12:MV-1', '最初は MV-1 が「いまの指示」');
  // MV-1 を完了にした後の板（手動完了で status→完了）。
  const after = { date: '2026-12-12', driver: '', cars: [{ vehicleId: 'V01', slot: 'ALL', stops: [], movements: [] }],
    movements: [mv('move:2026-12-12:MV-1', '完了'), mv('move:2026-12-12:MV-2', '指示済み')] };
  const v2 = Ops.normalizeBoard_(after);
  assert.strictEqual(v2.instruction.taskKey, 'move:2026-12-12:MV-2', '完了後は次の MV-2 が「いまの指示」');
});

// ── ブラウザ相当のスタブ ─────────────────────────────────────────
function makeEl() {
  const h = {};
  const el = {
    innerHTML: '', hidden: true, textContent: '', value: '', style: {}, offsetWidth: 0, _h: h,
    addEventListener: function (ev, fn) { (h[ev] = h[ev] || []).push(fn); },
    removeEventListener: function () {}, appendChild: function () {},
    classList: { add: function () {}, remove: function () {} },
    getAttribute: function () { return null; },
    fire: function (ev, e) { (h[ev] || []).slice().forEach(function (fn) { fn(e || { target: el }); }); }
  };
  return el;
}
function makeDoc() {
  const byId = {};
  return {
    readyState: 'complete',
    getElementById: function (id) { return byId[id] || (byId[id] = makeEl()); },
    createElement: function () { return makeEl(); },
    head: { appendChild: function () {} },
    body: makeEl(), documentElement: makeEl(),
    addEventListener: function () {}, querySelector: function () { return null; }
  };
}
function makeLiff(token) {
  return { init: function () { return Promise.resolve(); }, login: function () {},
    isLoggedIn: function () { return true; }, getIDToken: function () { return token; } };
}
function makeFetch(board) {
  const fn = function (url, options) {
    const body = JSON.parse(options.body);
    fn.calls.push(body);
    let resp = { ok: true };
    if (body.action === 'getMyDriverOps') resp = board;
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(resp); } });
  };
  fn.calls = [];
  return fn;
}
function runOps(cfg, liff, board) {
  const timers = [];
  const win = { DISPATCH_CONFIG: cfg, Linkify: Linkify };
  const fetchFn = makeFetch(board);
  win.fetch = fetchFn;
  const doc = makeDoc();
  const root = doc.getElementById('driver-ops-root');
  const selEls = {};
  root.querySelector = function (sel) { return selEls[sel] || (selEls[sel] = makeEl()); };
  const sandbox = {
    window: win, document: doc, liff: liff, fetch: fetchFn,
    setTimeout: function (fn) { timers.push(fn); return timers.length; },
    clearTimeout: function () {}, setInterval: function () { return 1; }, clearInterval: function () {},
    console: { log: function () {}, error: function () {}, warn: function () {} }
  };
  vm.runInContext(OPS_SRC, vm.createContext(sandbox), { filename: 'driver-ops.js' });
  return { root: root, doc: doc, fetch: fetchFn, timers: timers, win: win };
}
async function drain(env) {
  for (let i = 0; i < 1000 && env.timers.length; i++) { env.timers.shift()(); await Promise.resolve(); await Promise.resolve(); }
  for (let k = 0; k < 10; k++) await Promise.resolve();
}
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }

const TODAY = (function () { const d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); })();
const CFG_REAL = { DRIVER_OPS_UI: true, DRIVER_LIFF_ID: '2012021038-TEST', GAS_API_URL: 'https://example.test/exec' };
function boardWith(status) {
  return { ok: true, date: TODAY, driver: 'ドラ太',
    cars: [{ vehicleId: 'V01', slot: 'ALL', vehicleName: '車A', stops: [], movements: [] }],
    movements: [{ taskKey: 'move:' + TODAY + ':MV-1', kind: '物件へ移動', instruction: '「A」へ移動',
                  propertyCode: 'A', status: status, updatedAt: 'T-M1' }],
    linenTasks: [] };
}

console.log('\nブラウザ糊付け：バッジ→確認→完了／キャンセル');

test('「いまの指示」の未完了タスクの行が「→完了」ボタンになる（押せる見た目）', async function () {
  const env = runOps(CFG_REAL, makeLiff('TOK'), boardWith('指示済み'));
  await drain(env);
  const html = env.root.innerHTML;
  assert.ok(html.indexOf('ops-complete-badge') >= 0, '手動完了のバッジボタンが無い');
  assert.ok(/→完了/.test(html), '「→完了」の矢印表示が無い');
  assert.ok(html.indexOf('u-btn--field') >= 0, '48px の現場ボタン（u-btn--field）を使っていない');
});

test('バッジを押すと確認（この移動を完了にしますか？）が出る', async function () {
  const env = runOps(CFG_REAL, makeLiff('TOK'), boardWith('指示済み'));
  await drain(env);
  env.doc.getElementById('ops-complete-badge').fire('click');
  await settle();
  const html = env.root.innerHTML;
  assert.ok(html.indexOf('この移動を完了にしますか？') >= 0, '確認メッセージが出ない');
  assert.ok(html.indexOf('ops-mc-yes') >= 0 && html.indexOf('ops-mc-no') >= 0, 'はい／キャンセルが無い');
});

test('キャンセルしたら driverCompleteTask を呼ばず、何も変わらない', async function () {
  const env = runOps(CFG_REAL, makeLiff('TOK'), boardWith('指示済み'));
  await drain(env);
  env.doc.getElementById('ops-complete-badge').fire('click');
  await settle();
  env.doc.getElementById('ops-mc-no').fire('click');
  await settle();
  assert.ok(!env.fetch.calls.some(function (b) { return b.action === 'driverCompleteTask'; }), 'キャンセルなのに完了を送っている');
  assert.ok(env.root.innerHTML.indexOf('この移動を完了にしますか？') < 0, '確認が閉じていない');
});

test('はいを押すと driverCompleteTask を正しい taskKey・expectedUpdatedAt で送る', async function () {
  const env = runOps(CFG_REAL, makeLiff('TOK'), boardWith('指示済み'));
  await drain(env);
  env.doc.getElementById('ops-complete-badge').fire('click');
  await settle();
  env.doc.getElementById('ops-mc-yes').fire('click');
  await settle();
  const call = env.fetch.calls.filter(function (b) { return b.action === 'driverCompleteTask'; })[0];
  assert.ok(call, 'driverCompleteTask を送っていない');
  assert.strictEqual(call.taskKey, 'move:' + TODAY + ':MV-1');
  assert.strictEqual(call.expectedUpdatedAt, 'T-M1');
});

test('移動中のタスク（到着を押し忘れ）も同じボタンで完了にできる', async function () {
  const env = runOps(CFG_REAL, makeLiff('TOK'), boardWith('移動中'));
  await drain(env);
  assert.ok(env.root.innerHTML.indexOf('ops-complete-badge') >= 0, '移動中でもバッジボタンが出る');
  env.doc.getElementById('ops-complete-badge').fire('click');
  await settle();
  env.doc.getElementById('ops-mc-yes').fire('click');
  await settle();
  assert.ok(env.fetch.calls.some(function (b) { return b.action === 'driverCompleteTask'; }), '移動中から完了を送れていない');
});

test('今日以外（閲覧のみ）はバッジボタンを出さない', async function () {
  const env = runOps(CFG_REAL, makeLiff('TOK'), boardWith('指示済み'));
  await drain(env);
  env.win.DriverOps.setViewDate('2099-01-01');   // driver.js の日付送り相当（別日）
  await drain(env);
  const html = env.root.innerHTML;
  assert.ok(html.indexOf('閲覧のみ') >= 0, '別日なのに「閲覧のみ」が出ていない');
  assert.ok(html.indexOf('ops-complete-badge') < 0, '別日なのに手動完了ボタンが出ている');
});

(async function () {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log('  ✓ ' + t.name); }
    catch (e) { console.error('  ✗ ' + t.name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed');
})();
