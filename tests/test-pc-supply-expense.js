'use strict';

const assert = require('assert');
const S = require('./_webroot').webRequire('pc-supply-expense.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + (e && e.stack ? e.stack : e)); process.exitCode = 1; }
}

console.log('pc-supply-expense.js（純関数テスト）');

const ROWS = [
  { date: '2026-12-10', property: '物件A', category: '備品',     body: 'トイレット', amount: 1100, staff: '田中', billing: '請求先X' },
  { date: '2026-12-03', property: '物件B', category: '固定備品', body: 'マット',     amount: 2200, staff: '佐藤', billing: '請求先Y' },
  { date: '2026-12-20', property: '物件C', category: '追加請求', body: '追加',       amount: 3300, staff: '鈴木', billing: '請求先Z' },
  { date: '2026-12-15', property: '物件D', category: '処分費用', body: '処分',       amount: 500,  staff: '高橋', billing: '' }
];

test('addMonth_：月をまたいで前後に動く', () => {
  assert.strictEqual(S.addMonth_('2026-12', 1), '2027-01');
  assert.strictEqual(S.addMonth_('2027-01', -1), '2026-12');
  assert.strictEqual(S.addMonth_('2026-03', -5), '2025-10');
});

test('nonEmptyKeys_：全行が空の列は返さない（空列を隠す判定）', () => {
  // billing は物件Dだけ空だが他は値あり → 残る。全行で空の列だけ落ちる。
  assert.deepStrictEqual(
    S.nonEmptyKeys_(ROWS, ['date', 'property', 'category', 'body', 'staff', 'billing']),
    ['date', 'property', 'category', 'body', 'staff', 'billing']);
  // staff と billing が全行空 → 落ちる
  const rows2 = [
    { date: '2026-12-01', property: 'A', category: '備品', body: '', amount: 100, staff: '', billing: '' },
    { date: '2026-12-02', property: 'B', category: '備品', body: '', amount: 200, staff: '  ', billing: '' }
  ];
  assert.deepStrictEqual(S.nonEmptyKeys_(rows2, ['date', 'property', 'category', 'body', 'staff', 'billing']),
    ['date', 'property', 'category']);
  assert.deepStrictEqual(S.nonEmptyKeys_([], ['date', 'staff']), []);
});

test('sumAmount_：金額合計（数値でないものは0扱い）', () => {
  assert.strictEqual(S.sumAmount_(ROWS), 1100 + 2200 + 3300 + 500);
  assert.strictEqual(S.sumAmount_([{ amount: null }, { amount: '' }, { amount: 100 }]), 100);
  assert.strictEqual(S.sumAmount_([]), 0);
});

test('distinctCategories_：出てきた順で重複なく', () => {
  assert.strictEqual(S.distinctCategories_(ROWS).join(','), '備品,固定備品,追加請求,処分費用');
});

test('sortByDate_：日付昇順に安定ソート', () => {
  assert.strictEqual(S.sortByDate_(ROWS).map(r => r.date).join(','),
    '2026-12-03,2026-12-10,2026-12-15,2026-12-20');
});

test('filterByCategories_：表示カテゴリーだけに絞る', () => {
  const r = S.filterByCategories_(ROWS, ['備品', '固定備品']);
  assert.strictEqual(r.length, 2);
  assert.strictEqual(S.sumAmount_(r), 3300);
});

test('initialVisible_：既定は 備品・固定備品 のうち当月に出てくるもの', () => {
  assert.strictEqual(S.initialVisible_(ROWS, ['備品', '固定備品']).join(','), '備品,固定備品');
});

test('initialVisible_：既定が当月に無ければ当月の全カテゴリーにフォールバック', () => {
  const only = [{ date: '2026-12-01', category: '追加請求', amount: 100 }];
  assert.strictEqual(S.initialVisible_(only, ['備品', '固定備品']).join(','), '追加請求');
});

console.log('\n' + passed + ' テスト成功');
