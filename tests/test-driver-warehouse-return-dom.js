'use strict';

/**
 * driver-ops.js の「倉庫に戻る」ボタンのブラウザ糊付け（render_／wire_）を vm で検証。
 *   (1) 運転者の車があれば、画面に「Return to warehouse / 倉庫に戻る」ボタンが出る。
 *   (2) 押すと理由5択・送信・キャンセルのパネルが開く。
 *   (3) 理由を選ばずに送信 → 画面に「理由を選んでください」（bad_reason）が出る。
 *   (4) 理由を選んで送信 → 成功。パネルが閉じ、タイムライン末尾に「倉庫に戻る」が反映される。
 *   (5) 運転者の車が無い（cars 空）ときはボタンを出さない。
 *
 * test-driver-ops-boot.js と同じく、module を与えず vm でブラウザ相当に実行する。
 * DOM スタブは addEventListener を記録し、要素の click を発火できるようにする（糊付けの結線を通す）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const Linkify = require('./_webroot').webRequire('linkify.js');
const OPS_SRC = fs.readFileSync(require('./_webroot').webPath('driver-ops.js'), 'utf8');

let passed = 0;
const pending = [];
function test(name, fn) { pending.push({ name, fn }); }

// ── ブラウザ相当のスタブ（ハンドラを記録して click を発火できる）──────────
function makeEl() {
  const h = {};
  const el = {
    innerHTML: '', hidden: true, textContent: '', value: '', style: {}, offsetWidth: 0,
    _h: h,
    addEventListener: function (ev, fn) { (h[ev] = h[ev] || []).push(fn); },
    removeEventListener: function () {},
    appendChild: function () {},
    classList: { add: function () {}, remove: function () {} },
    getAttribute: function () { return null; },
    fire: function (ev, e) { (h[ev] || []).slice().forEach(function (fn) { fn(e || { target: el }); }); }
  };
  return el;
}
function makeDoc() {
  const byId = {};
  const doc = {
    readyState: 'complete',
    getElementById: function (id) { return byId[id] || (byId[id] = makeEl()); },
    createElement: function () { return makeEl(); },
    head: { appendChild: function () {} },
    body: makeEl(), documentElement: makeEl(),
    addEventListener: function () {},
    querySelector: function () { return null; }
  };
  return doc;
}
function makeLiff(token) {
  return {
    initCalls: 0,
    init: function () { this.initCalls++; return Promise.resolve(); },
    login: function () {}, isLoggedIn: function () { return true; },
    getIDToken: function () { return token; }
  };
}
function makeFetch(carsResp) {
  const fn = function (url, options) {
    const body = JSON.parse(options.body);
    fn.calls.push(body);
    let resp = { ok: true };
    if (body.action === 'getMyDriverOps') resp = carsResp || { ok: true, date: 'D', driver: '', cars: [], linenTasks: [] };
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(resp); } });
  };
  fn.calls = [];
  return fn;
}

function runOps(cfg, liff, carsResp) {
  const timers = [];
  const win = { DISPATCH_CONFIG: cfg, Linkify: Linkify };
  const fetchFn = makeFetch(carsResp);
  win.fetch = fetchFn;
  const doc = makeDoc();
  const root = doc.getElementById('driver-ops-root');
  // パネル内の委譲（root.querySelector('.ops-return-panel')）を発火できるよう、セレクタ別に捕捉要素を返す。
  const selEls = {};
  root.querySelector = function (sel) { return selEls[sel] || (selEls[sel] = makeEl()); };
  root._sel = selEls;
  const sandbox = {
    window: win, document: doc, liff: liff, fetch: fetchFn,
    setTimeout: function (fn) { timers.push(fn); return timers.length; },
    clearTimeout: function () {}, setInterval: function () { return 1; }, clearInterval: function () {},
    console: { log: function () {}, error: function () {}, warn: function () {} }
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(OPS_SRC, ctx, { filename: 'driver-ops.js' });
  return { root: root, doc: doc, fetch: fetchFn, timers: timers };
}
async function drain(env) {
  for (let i = 0; i < 1000 && env.timers.length; i++) { env.timers.shift()(); await Promise.resolve(); await Promise.resolve(); }
  for (let k = 0; k < 10; k++) await Promise.resolve();
}
// okMsg を消す 3000ms タイマー等を走らせずに Promise だけ settle させる（成功直後の画面を見るため）。
async function settle() { for (let k = 0; k < 20; k++) await Promise.resolve(); }

const CFG_MOCK = { DRIVER_OPS_UI: true, DRIVER_OPS_MOCK: true, DRIVER_LIFF_ID: '2012021038-TEST', GAS_API_URL: 'https://example.test/exec' };
const CFG_REAL = { DRIVER_OPS_UI: true, DRIVER_LIFF_ID: '2012021038-TEST', GAS_API_URL: 'https://example.test/exec' };

console.log('\n「倉庫に戻る」ボタンの表示と開閉');
test('(1) 運転者の車があれば開くボタンが出る（既定は閉じている）', async function () {
  const env = runOps(CFG_MOCK, makeLiff('TOK'));
  await drain(env);
  assert.ok(env.root.innerHTML.indexOf('Return to warehouse / 倉庫に戻る') >= 0, '開くボタンが無い');
  assert.ok(env.root.innerHTML.indexOf('ops-return-open') >= 0, '開くボタンの id が無い');
  assert.ok(env.root.innerHTML.indexOf('Reason / 理由') < 0, '最初からパネルが開いている');
});

test('(2) 押すと理由5択・送信・キャンセルのパネルが開く', async function () {
  const env = runOps(CFG_MOCK, makeLiff('TOK'));
  await drain(env);
  env.doc.getElementById('ops-return-open').fire('click');
  await settle();
  const html = env.root.innerHTML;
  assert.ok(html.indexOf('Reason / 理由') >= 0, 'パネルが開いていない');
  assert.ok(html.indexOf('Trash is full / ごみがいっぱい') >= 0, '理由（1つ目）が無い');
  assert.ok(html.indexOf('Other / その他') >= 0, '理由（その他）が無い');
  assert.ok(html.indexOf('Send / 送信') >= 0, '送信ボタンが無い');
  assert.ok(html.indexOf('Cancel / キャンセル') >= 0, 'キャンセルが無い');
});

console.log('\n送信（エラー・成功を画面に出す）');
test('(3) 理由を選ばず送信 → 画面に「理由を選んでください」（bad_reason）', async function () {
  const env = runOps(CFG_MOCK, makeLiff('TOK'));
  await drain(env);
  env.doc.getElementById('ops-return-open').fire('click');
  await settle();
  env.doc.getElementById('ops-return-submit').fire('click');
  await settle();
  assert.ok(env.root.innerHTML.indexOf('理由を選んでください') >= 0, 'bad_reason の文言が出ていない');
  assert.ok(env.root.innerHTML.indexOf('Send / 送信') >= 0, 'パネルは開いたまま（送信ボタンが残る）');
});

test('(4) 理由を選んで送信 → 成功。パネルが閉じ、タイムラインに「倉庫に戻る」が出る', async function () {
  const env = runOps(CFG_MOCK, makeLiff('TOK'));
  await drain(env);
  env.doc.getElementById('ops-return-open').fire('click');
  await settle();
  // パネル内の委譲に data-reason を持つ要素の click を流す（理由を選ぶ）。
  const panel = env.root._sel['.ops-return-panel'];
  panel.fire('click', { target: { getAttribute: function (k) { return k === 'data-reason' ? 'ごみがいっぱい' : null; } } });
  await settle();
  env.doc.getElementById('ops-return-submit').fire('click');
  await settle();
  const html = env.root.innerHTML;
  assert.ok(html.indexOf('Added “Return to warehouse”') >= 0, '成功メッセージが出ていない');
  assert.ok(html.indexOf('Reason / 理由') < 0, '成功後もパネルが開いたまま');
  // 追記は getMyDriverOps 再取得でタイムラインに反映（v2：タイムラインは u-row＝u-row__main で確かめる）。
  assert.ok(html.indexOf('<span class="u-row__main">倉庫に戻る</span>') >= 0, 'タイムラインに「倉庫に戻る」が出ていない');
});

console.log('\n運転者でない日（cars 空）はボタンを出さない');
test('(5) cars 空（実 API）のときは開くボタンを出さない', async function () {
  const env = runOps(CFG_REAL, makeLiff('TOK'), { ok: true, date: 'D', driver: '', cars: [], linenTasks: [] });
  await drain(env);
  assert.ok(env.fetch.calls.some(function (b) { return b.action === 'getMyDriverOps'; }), 'getMyDriverOps を呼んでいない');
  assert.ok(env.root.innerHTML.indexOf('ops-return-open') < 0, '車が無いのにボタンが出ている');
});

(async function () {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log('  ✓ ' + t.name); }
    catch (e) { console.error('  ✗ ' + t.name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed');
})();
