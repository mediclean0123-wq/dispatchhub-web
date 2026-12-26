'use strict';

/**
 * cleaner.html 「次回の準備」の登録済み備品一覧・取り消しの純関数テスト。
 *
 * 対象：
 *  - buildPreparedList         : getPreparedSupplyRequests の requests を表示モデルに正規化
 *                                （順序保持・空行除外・cancelable/reason の付与）
 *  - supplyNonCancelableReason : 取り消せない行の理由コード（繰り越し済み・納品済み）
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('cleaner.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', m[1])(mod);
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── buildPreparedList ────────────────────────────────────────────────
test('仕様どおりの最小応答：順序を保ち、全行 cancelable=true', function() {
  const out = A.buildPreparedList([
    { requestId: 'SR001', item: 'タオル', memo: '2階に補充' },
    { requestId: 'SR002', item: 'ゴミ袋', memo: '' }
  ]);
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[0], { requestId: 'SR001', item: 'タオル', memo: '2階に補充', cancelable: true, reason: '' });
  assert.deepStrictEqual(out[1], { requestId: 'SR002', item: 'ゴミ袋', memo: '', cancelable: true, reason: '' });
});

test('requestId か item が無い行は除外する', function() {
  const out = A.buildPreparedList([
    { requestId: '', item: 'x' },
    { requestId: 'SR1', item: '' },
    { item: 'y' },
    { requestId: 'SR2', item: 'タオル' }
  ]);
  assert.deepStrictEqual(out.map(function(r) { return r.requestId; }), ['SR2']);
});

test('null・空は空配列、memo 欠落は空文字', function() {
  assert.deepStrictEqual(A.buildPreparedList(null), []);
  assert.deepStrictEqual(A.buildPreparedList([]), []);
  const out = A.buildPreparedList([{ requestId: 'SR1', item: 'タオル' }]);
  assert.strictEqual(out[0].memo, '');
});

test('将来フラグ対応：繰り越し済み/納品済みは cancelable=false と reason を付ける', function() {
  const out = A.buildPreparedList([
    { requestId: 'SR1', item: 'A', skipCount: 1 },
    { requestId: 'SR2', item: 'B', status: 'DELIVERED' },
    { requestId: 'SR3', item: 'C', cancelable: false, reason: 'carried_over' },
    { requestId: 'SR4', item: 'D' }
  ]);
  assert.deepStrictEqual(out.map(function(r) { return [r.requestId, r.cancelable, r.reason]; }), [
    ['SR1', false, 'carried_over'],
    ['SR2', false, 'not_pending'],
    ['SR3', false, 'carried_over'],
    ['SR4', true,  '']
  ]);
});

// ── supplyNonCancelableReason ────────────────────────────────────────
test('PENDING / フラグ無しは取り消し可（空文字）', function() {
  assert.strictEqual(A.supplyNonCancelableReason({ status: 'PENDING' }), '');
  assert.strictEqual(A.supplyNonCancelableReason({}), '');
  assert.strictEqual(A.supplyNonCancelableReason(null), '');
});

test('繰り越し済みの検出（skipCount>0・skippedAt・carriedOver）', function() {
  assert.strictEqual(A.supplyNonCancelableReason({ skipCount: 2 }), 'carried_over');
  assert.strictEqual(A.supplyNonCancelableReason({ skippedAt: '2026-11-20' }), 'carried_over');
  assert.strictEqual(A.supplyNonCancelableReason({ carriedOver: true }), 'carried_over');
  assert.strictEqual(A.supplyNonCancelableReason({ skipCount: 0 }), '');
});

test('納品済み（DELIVERED）は not_pending、他の非 PENDING は carried_over 扱い', function() {
  assert.strictEqual(A.supplyNonCancelableReason({ status: 'DELIVERED' }), 'not_pending');
  assert.strictEqual(A.supplyNonCancelableReason({ status: 'SOMETHING' }), 'carried_over');
});

console.log('  (' + passed + ' passed)');
