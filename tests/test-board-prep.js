'use strict';

/**
 * board-prep.js の純関数テスト（管理ボードの「準備」①清掃員アサイン）。
 * 完成形 §6 #6・画面仕様 §12-3 で管理ボードへ移す「自動提案（空欄のみ）」「休み入力」の中身。
 * 保存 API（saveAssignments ほか）は既存を再利用するため、ここでは純関数だけを確かめる。
 */

const assert = require('assert');
const BP = require('./_webroot').webRequire('board-prep.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\nsuggestionsToMap');

test('suggestions[] を propertyName キーのマップに畳む', function () {
  const map = BP.suggestionsToMap([
    { propertyName: 'P1', suggestedStaff: 'C1', reason: 'r1' },
    { propertyName: 'P2', suggestedStaff: 'C2' }
  ]);
  assert.deepStrictEqual(map, {
    P1: { staff: 'C1', reason: 'r1' },
    P2: { staff: 'C2', reason: '' }
  });
});

test('null・propertyName 無しは無視する', function () {
  const map = BP.suggestionsToMap([null, { suggestedStaff: 'C1' }, { propertyName: 'P1', suggestedStaff: 'C1' }]);
  assert.deepStrictEqual(Object.keys(map), ['P1']);
});

test('空入力でも空マップ', function () {
  assert.deepStrictEqual(BP.suggestionsToMap(), {});
  assert.deepStrictEqual(BP.suggestionsToMap(null), {});
});

console.log('\ncomputeSuggestionFills（空欄のみ・勝手に割り当てない）');

test('空欄かつ提案ありの行だけ埋める', function () {
  const items = [
    { propertyName: 'P1', staff: '' },        // 空欄＋提案 → 埋める
    { propertyName: 'P2', staff: 'X' },       // 既存あり → 触らない
    { propertyName: 'P3', staff: '' },        // 空欄だが提案なし → 埋めない
    { propertyName: 'P4', staff: '   ' }      // 空白のみ＝空欄扱い → 埋める
  ];
  const map = { P1: { staff: 'C1' }, P2: { staff: 'C9' }, P4: { staff: 'C4' } };
  const fills = BP.computeSuggestionFills(items, map);
  assert.deepStrictEqual(fills, [
    { propertyName: 'P1', staff: 'C1' },
    { propertyName: 'P4', staff: 'C4' }
  ]);
});

test('既存担当は絶対に上書きしない（提案があっても）', function () {
  const items = [{ propertyName: 'P1', staff: 'KEEP' }];
  const fills = BP.computeSuggestionFills(items, { P1: { staff: 'OTHER' } });
  assert.deepStrictEqual(fills, []);
});

test('提案の staff が空なら埋めない', function () {
  const items = [{ propertyName: 'P1', staff: '' }];
  const fills = BP.computeSuggestionFills(items, { P1: { staff: '' } });
  assert.deepStrictEqual(fills, []);
});

console.log('\nbuildAssignRows（saveAssignments の rows）');

test('全行を {propertyName,uid,staff,order} に整える（既定値補完）', function () {
  const rows = BP.buildAssignRows([
    { propertyName: 'P1', uid: 'u1', staff: 'C1', order: 2 },
    { propertyName: 'P2' }
  ]);
  assert.deepStrictEqual(rows, [
    { propertyName: 'P1', uid: 'u1', staff: 'C1', order: 2 },
    { propertyName: 'P2', uid: '', staff: '', order: 0 }
  ]);
});

console.log('\nabsencesToSet / absentNames');

test('指定日だけを集合にする', function () {
  const set = BP.absencesToSet([
    { date: '2026-12-11', staffName: 'C1' },
    { date: '2026-12-12', staffName: 'C2' },
    { date: '2026-12-11', staffName: 'C3' }
  ], '2026-12-11');
  assert.deepStrictEqual(set, { C1: true, C3: true });
});

test('date 省略時は全件', function () {
  const set = BP.absencesToSet([{ date: 'a', staffName: 'C1' }, { date: 'b', staffName: 'C2' }]);
  assert.deepStrictEqual(set, { C1: true, C2: true });
});

test('absentNames は true の名前だけ返す', function () {
  const names = BP.absentNames({ C1: true, C2: true });
  assert.deepStrictEqual(names.slice().sort(), ['C1', 'C2']);
});

console.log('\ntoggleAbsence（純粋・元を変えない）');

test('absent=true で追加、false で削除。元の集合は不変', function () {
  const base = { C1: true };
  const added = BP.toggleAbsence(base, 'C2', true);
  assert.deepStrictEqual(added, { C1: true, C2: true });
  assert.deepStrictEqual(base, { C1: true }); // 元は変わらない

  const removed = BP.toggleAbsence(added, 'C1', false);
  assert.deepStrictEqual(removed, { C2: true });
  assert.deepStrictEqual(added, { C1: true, C2: true }); // 元は変わらない
});

console.log('\nactiveCleanerNames');

test('active:false を除外し、重複を順序維持で1つにする', function () {
  const names = BP.activeCleanerNames([
    { name: 'C1', active: true },
    { name: 'C2' },               // active 未指定は出す
    { name: 'C3', active: false },// 休止は除外
    { name: 'C1' }                // 重複
  ]);
  assert.deepStrictEqual(names, ['C1', 'C2']);
});

test('文字列の素のリストも受ける', function () {
  assert.deepStrictEqual(BP.activeCleanerNames(['C1', 'C2', 'C1']), ['C1', 'C2']);
});

console.log('\nsuggestionsToMapFull（候補①②③つき）');

test('suggestedStaff＋runnerUps を重複除去・最大3人の candidates に畳む', function () {
  const map = BP.suggestionsToMapFull([
    { propertyName: 'P1', suggestedStaff: 'C1', reason: 'r1', runnerUps: ['C2', 'C3', 'C4'] },
    { propertyName: 'P2', suggestedStaff: 'C9' }
  ]);
  assert.deepStrictEqual(map.P1, { staff: 'C1', reason: 'r1', runnerUps: ['C2', 'C3', 'C4'], candidates: ['C1', 'C2', 'C3'] });
  assert.deepStrictEqual(map.P2, { staff: 'C9', reason: '', runnerUps: [], candidates: ['C9'] });
});

test('候補は提案と次点の重複を1つにする', function () {
  const map = BP.suggestionsToMapFull([{ propertyName: 'P1', suggestedStaff: 'C1', runnerUps: ['C1', 'C2'] }]);
  assert.deepStrictEqual(map.P1.candidates, ['C1', 'C2']);
});

test('空入力でも空マップ', function () {
  assert.deepStrictEqual(BP.suggestionsToMapFull(), {});
});

console.log('\ninitPicks（①を初期選択・空欄のみ）');

test('空欄かつ提案ありの行に①（suggestedStaff）を初期選択する', function () {
  const items = [
    { propertyName: 'P1', staff: '' },     // 空欄＋提案 → ①
    { propertyName: 'P2', staff: 'X' },    // 既存あり → 選択しない
    { propertyName: 'P3', staff: '' }      // 空欄だが提案なし → 選択しない
  ];
  const map = BP.suggestionsToMapFull([
    { propertyName: 'P1', suggestedStaff: 'C1', runnerUps: ['C2'] },
    { propertyName: 'P2', suggestedStaff: 'C9' }
  ]);
  assert.deepStrictEqual(BP.initPicks(items, map), { P1: 'C1' });
});

console.log('\ntogglePick（選び替え・外す・純粋）');

test('別の候補を押すと選び替え、元は変えない', function () {
  const base = { P1: 'C1' };
  const next = BP.togglePick(base, 'P1', 'C2');
  assert.deepStrictEqual(next, { P1: 'C2' });
  assert.deepStrictEqual(base, { P1: 'C1' });
});

test('選択中の候補をもう一度押すと外れる（空欄に戻る）', function () {
  assert.deepStrictEqual(BP.togglePick({ P1: 'C1' }, 'P1', 'C1'), {});
});

test('未選択の行で押すと選択される', function () {
  assert.deepStrictEqual(BP.togglePick({}, 'P1', 'C1'), { P1: 'C1' });
});

console.log('\npickFills（決定で保存する分＝選択中の空欄だけ）');

test('選ばれている空欄の行だけ {propertyName,staff}。既存担当・外した行は含めない', function () {
  const items = [
    { propertyName: 'P1', staff: '' },        // 選択あり → 保存
    { propertyName: 'P2', staff: 'KEEP' },    // 既存あり → 含めない
    { propertyName: 'P3', staff: '' }         // 外した（picks に無い）→ 含めない
  ];
  const picks = { P1: 'C1', P2: 'OTHER' };
  assert.deepStrictEqual(BP.pickFills(items, picks), [{ propertyName: 'P1', staff: 'C1' }]);
});

test('picks が空なら何も保存しない', function () {
  assert.deepStrictEqual(BP.pickFills([{ propertyName: 'P1', staff: '' }], {}), []);
});

console.log('\ncurrentAssignedRows（再提案の currentRows）');

test('担当がある行だけ {uid,staff}（空欄・空白は除く）', function () {
  const rows = BP.currentAssignedRows([
    { propertyName: 'P1', uid: 'u1', staff: 'C1' },
    { propertyName: 'P2', uid: 'u2', staff: '' },
    { propertyName: 'P3', uid: 'u3', staff: '   ' }
  ]);
  assert.deepStrictEqual(rows, [{ uid: 'u1', staff: 'C1' }]);
});

console.log('\n' + passed + ' passed');
