'use strict';

/**
 * pc-sales.js の renderStopBox_（止まった請求先の赤枠）の純粋関数テスト。
 * データは全てダミー（実在の請求先・物件・金額は使わない）。
 */

const assert = require('assert');
const path   = require('path');
const { renderStopBox_ } = require(path.join(__dirname, '../pc-sales.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}

console.log('pc-sales.js（止まった請求先 renderStopBox_）');

test('空配列なら何も出さない', () => {
  assert.strictEqual(renderStopBox_([], '2026-12'), '');
  assert.strictEqual(renderStopBox_(null, '2026-12'), '');
});

test('1件以上あれば赤枠を出し、請求先・理由・物件・件数を載せる', () => {
  const html = renderStopBox_([
    { yearMonth: '2026-12', billingName: 'ダミー請求先A', reason: '入金未確認', property: 'ダミー物件1', count: 3 }
  ], '2026-12');
  assert.ok(/class="bil-stop"/.test(html), '赤枠クラス bil-stop が付く');
  assert.ok(html.indexOf('請求書が作られていません') >= 0, '文言が入る');
  assert.ok(html.indexOf('ダミー請求先A') >= 0, '請求先名');
  assert.ok(html.indexOf('入金未確認') >= 0, '理由');
  assert.ok(html.indexOf('ダミー物件1') >= 0, '物件');
  assert.ok(html.indexOf('>3<') >= 0, '件数');
});

test('yearMonth で表示中の月だけに絞る', () => {
  const stops = [
    { yearMonth: '2026-11', billingName: 'ダミー請求先A', reason: '保留', property: 'ダミー物件1', count: 1 },
    { yearMonth: '2026-12', billingName: 'ダミー請求先B', reason: '保留', property: 'ダミー物件2', count: 2 }
  ];
  const dec = renderStopBox_(stops, '2026-12');
  assert.ok(dec.indexOf('ダミー請求先B') >= 0);
  assert.ok(dec.indexOf('ダミー請求先A') < 0, '別の月は出さない');

  // 月を渡さなければ全件
  const all = renderStopBox_(stops, '');
  assert.ok(all.indexOf('ダミー請求先A') >= 0 && all.indexOf('ダミー請求先B') >= 0);
});

test('請求先名が空の行は出さない', () => {
  const html = renderStopBox_([{ yearMonth: '2026-12', billingName: '', reason: 'x', property: 'y', count: 1 }], '2026-12');
  assert.strictEqual(html, '');
});

test('HTML はエスケープされる（< が素通りしない）', () => {
  const html = renderStopBox_([
    { yearMonth: '2026-12', billingName: '<b>危険</b>', reason: 'a&b', property: 'p', count: 1 }
  ], '2026-12');
  assert.ok(html.indexOf('<b>危険</b>') < 0, '生の <b> が入らない');
  assert.ok(html.indexOf('&lt;b&gt;') >= 0, 'エスケープ済み');
  assert.ok(html.indexOf('a&amp;b') >= 0);
});

console.log('  —— ' + passed + ' passed');
