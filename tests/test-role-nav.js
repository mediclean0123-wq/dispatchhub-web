'use strict';

/**
 * role-nav.js の純関数テスト。
 * - shouldShowRoleNav_：ADMIN のときだけ true
 * - detectCurrentPage_：URL から現在ページを判定（board/pc-admin は「管理」扱い）
 * - buildRoleNavLinks_：config と現在ページから「ラベル・URL・選択状態」を組む
 */

const assert = require('assert');
const { detectCurrentPage_, buildRoleNavLinks_, shouldShowRoleNav_ } = require('../role-nav.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

const CFG = {
  LIFF_ID:         'L-ADMIN',
  CLEANER_LIFF_ID: 'L-CLEAN',
  DRIVER_LIFF_ID:  'L-DRIVE'
};

// オペレーターのリンクも含む config（OPERATOR_LIFF_ID あり）
const CFG_OP = {
  LIFF_ID:          'L-ADMIN',
  OPERATOR_LIFF_ID: 'L-OPER',
  CLEANER_LIFF_ID:  'L-CLEAN',
  DRIVER_LIFF_ID:   'L-DRIVE'
};

console.log('\nshouldShowRoleNav_');

test('ADMIN なら true', function () {
  assert.strictEqual(shouldShowRoleNav_({ ok: true, role: 'ADMIN' }), true);
});
test('CLEANER なら false', function () {
  assert.strictEqual(shouldShowRoleNav_({ ok: true, role: 'CLEANER' }), false);
});
test('role 無し・ok=false・null なら false', function () {
  assert.strictEqual(shouldShowRoleNav_({ ok: true }), false);
  assert.strictEqual(shouldShowRoleNav_({ ok: false, role: 'ADMIN' }), false);
  assert.strictEqual(shouldShowRoleNav_(null), false);
});

console.log('\ndetectCurrentPage_');

test('各ページを URL から判定', function () {
  assert.strictEqual(detectCurrentPage_('/driver.html'), 'driver');
  assert.strictEqual(detectCurrentPage_('/operator.html'), 'operator');
  assert.strictEqual(detectCurrentPage_('/cleaner.html'), 'cleaner');
  assert.strictEqual(detectCurrentPage_('/pc-admin.html'), 'pc-admin');
  assert.strictEqual(detectCurrentPage_('/board.html'), 'board');
  assert.strictEqual(detectCurrentPage_('/'), '');
});

console.log('\nbuildRoleNavLinks_');

test('ADMIN 用に3リンク（管理・ドライバー・清掃員）を URL 付きで組む', function () {
  var links = buildRoleNavLinks_(CFG, 'cleaner');
  assert.strictEqual(links.length, 3);
  assert.deepStrictEqual(links.map(function (l) { return l.key; }), ['admin', 'driver', 'cleaner']);
  assert.strictEqual(links[0].url, 'https://liff.line.me/L-ADMIN');
  assert.strictEqual(links[1].url, 'https://liff.line.me/L-DRIVE');
  assert.strictEqual(links[2].url, 'https://liff.line.me/L-CLEAN');
});

test('清掃員ページでは清掃員だけが選択状態', function () {
  var links = buildRoleNavLinks_(CFG, 'cleaner');
  assert.deepStrictEqual(links.map(function (l) { return l.active; }), [false, false, true]);
});

test('ドライバーページではドライバーだけが選択状態', function () {
  var links = buildRoleNavLinks_(CFG, 'driver');
  assert.deepStrictEqual(links.map(function (l) { return l.active; }), [false, true, false]);
});

test('board / pc-admin はどちらも「管理」が選択状態', function () {
  assert.strictEqual(buildRoleNavLinks_(CFG, 'board')[0].active, true);
  assert.strictEqual(buildRoleNavLinks_(CFG, 'pc-admin')[0].active, true);
});

test('DRIVER_LIFF_ID が空なら「ドライバー」ボタンは出さない（管理・清掃員の2つ）', function () {
  var links = buildRoleNavLinks_({ LIFF_ID: 'L-ADMIN', CLEANER_LIFF_ID: 'L-CLEAN', DRIVER_LIFF_ID: '' }, 'cleaner');
  assert.strictEqual(links.length, 2);
  assert.deepStrictEqual(links.map(function (l) { return l.key; }), ['admin', 'cleaner']);
});

test('OPERATOR_LIFF_ID があれば「オペレーター」を管理の次に URL 付きで足す', function () {
  var links = buildRoleNavLinks_(CFG_OP, 'cleaner');
  assert.strictEqual(links.length, 4);
  assert.deepStrictEqual(links.map(function (l) { return l.key; }), ['admin', 'operator', 'driver', 'cleaner']);
  assert.strictEqual(links[1].label, 'オペレーター');
  assert.strictEqual(links[1].url, 'https://liff.line.me/L-OPER');
});

test('オペレーター画面ではオペレーターだけが選択状態', function () {
  var links = buildRoleNavLinks_(CFG_OP, 'operator');
  assert.deepStrictEqual(links.map(function (l) { return l.active; }), [false, true, false, false]);
});

test('OPERATOR_LIFF_ID が空なら「オペレーター」ボタンは出さない（従来の3つ）', function () {
  var links = buildRoleNavLinks_(CFG, 'cleaner');   // CFG には OPERATOR_LIFF_ID が無い
  assert.deepStrictEqual(links.map(function (l) { return l.key; }), ['admin', 'driver', 'cleaner']);
});

console.log('\n' + passed + ' passed');
