'use strict';

/**
 * ドライバー画面の「日付送り」が移動タスク（driver-ops.js）にも効くことの回帰テスト。
 *   狙い：
 *     (1) driver.js の ◀▶／今日 で viewDate を動かすと、driver-ops.js も同じ日付で
 *         getMyDriverOps を呼び直す（明日に切り替えたら date が明日になる）。
 *     (2) 今日以外（明日・昨日）は閲覧専用：出発・到着ボタンと「倉庫に戻る」を出さず、
 *         画面上部に「閲覧のみ」を出す。
 *     (3) 今日に戻すと、従来どおりボタンが出る。
 *
 * driver.js／driver-ops.js は Node では module.exports で早期 return するため純関数しか
 * 見えない。test-driver-ops-boot.js と同じく vm で「ブラウザ相当のグローバル」を与えて
 * 糊付け（boot_・日付送り）を動かす。依存は追加しない。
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

// ── 日付（テスト側でも driver.js／driver-ops.js と同じ式で today を作る）────────
function ymd(d) {
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
function addDays(ymdStr, delta) {
  const p = String(ymdStr).split('-');
  const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  d.setDate(d.getDate() + delta);
  return ymd(d);
}
const TODAY = ymd(new Date());
const TOMORROW = addDays(TODAY, 1);

// ── ブラウザ相当のスタブ（click リスナーを捕まえられる版）──────────────────
function makeEl() {
  const listeners = {};
  return {
    innerHTML: '', hidden: true, textContent: '', style: {}, offsetWidth: 0,
    addEventListener: function (type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    _fire: function (type, ev) { (listeners[type] || []).forEach(function (fn) { fn(ev || { target: {} }); }); },
    appendChild: function () {}, querySelector: function () { return null; },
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
    body: makeEl(), documentElement: makeEl(),
    addEventListener: function () {}, querySelector: function () { return null; }
  };
}
function makeLiff() {
  return {
    initCalls: 0,
    init: function () { this.initCalls++; return Promise.resolve(); },
    login: function () {}, isLoggedIn: function () { return true; },
    getIDToken: function () { return 'TOK'; }
  };
}
// getMyDriverOps は「進められる動き」を1件返す（＝今日はボタンが出る状態）。
// 応答の date はリクエストの date をそのまま返す（normalizeBoard_ の date 確認用）。
function makeFetch() {
  const fn = function (url, options) {
    const body = JSON.parse(options.body);
    fn.calls.push(body);
    let resp;
    if (body.action === 'getMyVehicle') {
      resp = { ok: true, date: body.date, staffName: 'X', slots: [] };
    } else if (body.action === 'getMyDriverOps') {
      resp = {
        ok: true, date: body.date, driver: 'あなた',
        cars: [{ vehicleId: 'v1', vehicleName: '白いワゴン', stops: [] }],
        movements: [{
          taskKey: 'm1', kind: '物件へ移動', propertyCode: 'A1',
          instruction: 'A1へ移動', status: '指示済み', updatedAt: '2026-12-11T00:00:00Z'
        }]
      };
    } else {
      resp = { ok: true };
    }
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(resp); } });
  };
  fn.calls = [];
  return fn;
}

function runScripts(scripts, cfg) {
  const timers = [];
  const liff = makeLiff();
  const fetchFn = makeFetch();
  const win = {
    DISPATCH_CONFIG: cfg, Linkify: Linkify, fetch: fetchFn,
    location: { pathname: '/driver.html' },
    history: { replaceState: function () {} }
  };
  const doc = makeDoc();
  const sandbox = {
    window: win, document: doc, liff: liff, fetch: fetchFn,
    setTimeout: function (fn) { timers.push(fn); return timers.length; },
    clearTimeout: function () {}, setInterval: function () { return 1; }, clearInterval: function () {},
    console: { log: function () {}, error: function () {}, warn: function () {} }
  };
  const ctx = vm.createContext(sandbox);
  scripts.forEach(function (src, i) { vm.runInContext(src, ctx, { filename: 'script-' + i + '.js' }); });
  return { win: win, doc: doc, fetch: fetchFn, timers: timers };
}

async function drain(env) {
  for (let i = 0; i < 1000 && env.timers.length; i++) {
    const fn = env.timers.shift(); fn();
    await Promise.resolve(); await Promise.resolve();
  }
  for (let k = 0; k < 10; k++) await Promise.resolve();
}

function opsHtml(env) { return env.doc.getElementById('driver-ops-root').innerHTML; }
function lastDriverOpsDate(env) {
  const calls = env.fetch.calls.filter(function (b) { return b.action === 'getMyDriverOps'; });
  return calls.length ? calls[calls.length - 1].date : null;
}
function clickNav(env, id) { env.doc.getElementById(id)._fire('click'); }

const CFG_BASE = {
  DRIVER_OPS_UI: true, DRIVER_LIFF_ID: '2012021038-TEST',
  GAS_API_URL: 'https://example.test/exec'
};

// ── テスト ─────────────────────────────────────────────────────────

console.log('\n日付送りが移動タスク（driver-ops.js）にも効く');

test('初期は今日：getMyDriverOps の date が今日・出発/到着ボタンが出る・「閲覧のみ」は出ない', async function () {
  const env = runScripts([DRV_SRC, OPS_SRC], CFG_BASE);
  await drain(env);
  assert.strictEqual(lastDriverOpsDate(env), TODAY, '初期の getMyDriverOps が今日で呼ばれていない');
  const html = opsHtml(env);
  assert.ok(html.indexOf('id="ops-move"') >= 0, '今日なのに「出発」ボタンが無い');
  assert.ok(html.indexOf('id="ops-arrive"') >= 0, '今日なのに「到着」ボタンが無い');
  assert.ok(html.indexOf('閲覧のみ') < 0, '今日なのに「閲覧のみ」が出ている');
});

test('明日へ：getMyDriverOps の date が明日になる', async function () {
  const env = runScripts([DRV_SRC, OPS_SRC], CFG_BASE);
  await drain(env);
  clickNav(env, 'nav-next');
  await drain(env);
  assert.strictEqual(lastDriverOpsDate(env), TOMORROW, '明日に切り替えても getMyDriverOps が明日で呼ばれていない');
});

test('明日は閲覧専用：ボタン（出発・到着）と「倉庫に戻る」を出さず「閲覧のみ」を出す', async function () {
  const env = runScripts([DRV_SRC, OPS_SRC], CFG_BASE);
  await drain(env);
  clickNav(env, 'nav-next');
  await drain(env);
  const html = opsHtml(env);
  assert.ok(html.indexOf('閲覧のみ') >= 0, '明日なのに「閲覧のみ」が出ていない');
  assert.ok(html.indexOf('id="ops-move"') < 0, '明日なのに「出発」ボタンが出ている');
  assert.ok(html.indexOf('id="ops-arrive"') < 0, '明日なのに「到着」ボタンが出ている');
  assert.ok(html.indexOf('ops-return-open') < 0, '明日なのに「倉庫に戻る」が出ている');
});

test('今日に戻す：getMyDriverOps が今日で呼ばれ、ボタンが再び出て「閲覧のみ」が消える', async function () {
  const env = runScripts([DRV_SRC, OPS_SRC], CFG_BASE);
  await drain(env);
  clickNav(env, 'nav-next');     // 明日
  await drain(env);
  clickNav(env, 'nav-today');    // 今日に戻す
  await drain(env);
  assert.strictEqual(lastDriverOpsDate(env), TODAY, '今日に戻しても getMyDriverOps が今日で呼ばれていない');
  const html = opsHtml(env);
  assert.ok(html.indexOf('id="ops-move"') >= 0, '今日に戻したのに「出発」ボタンが出ない');
  assert.ok(html.indexOf('id="ops-arrive"') >= 0, '今日に戻したのに「到着」ボタンが出ない');
  assert.ok(html.indexOf('閲覧のみ') < 0, '今日に戻したのに「閲覧のみ」が残っている');
});

(async function () {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log('  ✓ ' + t.name); }
    catch (e) { console.error('  ✗ ' + t.name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed');
})();
