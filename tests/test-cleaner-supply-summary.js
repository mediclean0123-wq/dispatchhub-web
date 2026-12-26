'use strict';

/**
 * cleaner.html 一覧の「今日の持ち出し備品」まとめの純関数テスト。
 * cleaner.html はインライン <script> に純関数を定義し、末尾で
 *   - LIFF 起動は typeof document/liff のガードで Node では走らせない
 *   - module.exports で純関数だけ公開
 * としている。
 *
 * 対象：
 *  - buildSupplySummary    : 全担当物件の PENDING 備品を品目ごとに集計（count=件数・properties=物件名）
 *  - buildSupplyByProperty : 物件ごとの PENDING 備品（一覧と同じ Order 順・品目は出現順）
 *  - countPendingSupplies  : 1物件の PENDING 件数（DELIVERED・繰り越しは数えない）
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

function sr(item, status) { return { requestId: 'r', item: item, status: status }; }

// ── buildSupplySummary ───────────────────────────────────────────────
test('品目ごとに件数を数え、物件名を出現順に並べる', function() {
  const rows = [
    { propertyName: 'MO 南大塚',   supplyRequests: [sr('ゴミ袋(45L)', 'PENDING'), sr('歯ブラシ', 'PENDING')] },
    { propertyName: 'TK 墨田601',  supplyRequests: [sr('ゴミ袋(45L)', 'PENDING')] },
    { propertyName: 'MY ミューズ八広', supplyRequests: [sr('ゴミ袋(45L)', 'PENDING')] }
  ];
  const out = A.buildSupplySummary(rows);
  // ゴミ袋 ×3 が先頭（件数が多い）、歯ブラシ ×1
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[0], { item: 'ゴミ袋(45L)', count: 3, properties: ['MO 南大塚', 'TK 墨田601', 'MY ミューズ八広'] });
  assert.deepStrictEqual(out[1], { item: '歯ブラシ', count: 1, properties: ['MO 南大塚'] });
});

test('PENDING 以外（DELIVERED・繰り越し）は数えない', function() {
  const rows = [
    { propertyName: 'A', supplyRequests: [sr('タオル', 'PENDING'), sr('タオル', 'DELIVERED'), sr('石鹸', 'CARRIED')] }
  ];
  const out = A.buildSupplySummary(rows);
  assert.strictEqual(out.length, 1);
  assert.deepStrictEqual(out[0], { item: 'タオル', count: 1, properties: ['A'] });
});

test('同じ物件で同じ品目が複数 PENDING → 件数は増え、物件名は1回だけ', function() {
  const rows = [
    { propertyName: 'A', supplyRequests: [sr('ゴミ袋', 'PENDING'), sr('ゴミ袋', 'PENDING')] }
  ];
  const out = A.buildSupplySummary(rows);
  assert.deepStrictEqual(out[0], { item: 'ゴミ袋', count: 2, properties: ['A'] });
});

test('件数が同じなら品目名の昇順', function() {
  const rows = [
    { propertyName: 'A', supplyRequests: [sr('バナナ', 'PENDING'), sr('アップル', 'PENDING')] }
  ];
  const out = A.buildSupplySummary(rows);
  assert.deepStrictEqual(out.map(function(s) { return s.item; }), ['アップル', 'バナナ']);
});

test('PENDING が無い・行が無い・空名は空配列', function() {
  assert.deepStrictEqual(A.buildSupplySummary([]), []);
  assert.deepStrictEqual(A.buildSupplySummary(null), []);
  assert.deepStrictEqual(A.buildSupplySummary([{ propertyName: 'A', supplyRequests: [sr('x', 'DELIVERED')] }]), []);
  assert.deepStrictEqual(A.buildSupplySummary([{ propertyName: 'A', supplyRequests: [sr('', 'PENDING')] }]), []);
});

test('supplyRequests 欠落の行でも落ちない', function() {
  const out = A.buildSupplySummary([{ propertyName: 'A' }, { propertyName: 'B', supplyRequests: [sr('紙', 'PENDING')] }]);
  assert.deepStrictEqual(out, [{ item: '紙', count: 1, properties: ['B'] }]);
});

// ── buildSupplyByProperty ────────────────────────────────────────────
test('物件ごと：rows の並び順（Order 順）を保ち、品目は出現順に並べる', function() {
  const rows = [
    { propertyName: 'MO 南大塚',  supplyRequests: [sr('カビハイター', 'PENDING')] },
    { propertyName: 'TK 墨田601', supplyRequests: [sr('キッチンペーパー', 'PENDING'), sr('養生テープ', 'PENDING'), sr('お茶', 'PENDING')] }
  ];
  const out = A.buildSupplyByProperty(rows);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(out[0].propertyName, 'MO 南大塚');
  assert.deepStrictEqual(out[0].items, [{ item: 'カビハイター', count: 1 }]);
  assert.strictEqual(out[1].propertyName, 'TK 墨田601');
  assert.deepStrictEqual(out[1].items.map(function(i) { return i.item; }), ['キッチンペーパー', '養生テープ', 'お茶']);
});

test('物件ごと：PENDING 以外は除外し、同一品目の複数は count を加算', function() {
  const rows = [
    { propertyName: 'A', supplyRequests: [sr('お茶', 'PENDING'), sr('お茶', 'PENDING'), sr('タオル', 'DELIVERED'), sr('石鹸', 'CARRIED')] }
  ];
  const out = A.buildSupplyByProperty(rows);
  assert.strictEqual(out.length, 1);
  assert.deepStrictEqual(out[0].items, [{ item: 'お茶', count: 2 }]);
});

test('物件ごと：PENDING が無い物件は出さない・空名/欠落でも落ちない', function() {
  const rows = [
    { propertyName: 'A', supplyRequests: [sr('x', 'DELIVERED')] },
    { propertyName: 'B' },
    { propertyName: 'C', supplyRequests: [sr('', 'PENDING'), sr('紙', 'PENDING')] }
  ];
  const out = A.buildSupplyByProperty(rows);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].propertyName, 'C');
  assert.deepStrictEqual(out[0].items, [{ item: '紙', count: 1 }]);
});

test('物件ごと：空・null は空配列', function() {
  assert.deepStrictEqual(A.buildSupplyByProperty([]), []);
  assert.deepStrictEqual(A.buildSupplyByProperty(null), []);
});

// ── countPendingSupplies ─────────────────────────────────────────────
test('PENDING だけ数える', function() {
  assert.strictEqual(A.countPendingSupplies([sr('a', 'PENDING'), sr('b', 'PENDING'), sr('c', 'DELIVERED'), sr('d', 'CARRIED')]), 2);
});

test('null・undefined・空は 0', function() {
  assert.strictEqual(A.countPendingSupplies(null), 0);
  assert.strictEqual(A.countPendingSupplies(undefined), 0);
  assert.strictEqual(A.countPendingSupplies([]), 0);
});

console.log('  (' + passed + ' passed)');
