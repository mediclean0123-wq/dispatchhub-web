'use strict';

/**
 * pc-assign.js の「今日は休み」（欠勤トグル）の純関数テスト。
 * - filterSuggestionsByAbsent_：休みの人を割り当てた自動提案を候補から捨てる
 * - absentArrayFromSet_：excludeStaff に送る名前配列を作る
 * - absentStorageKey_ / read / write：日付ごとに localStorage に保存・復元する
 * - 保存できない（localStorage が投げる）環境でも例外を出さず空集合で動く
 */

const assert = require('assert');
const {
  filterSuggestionsByAbsent_,
  absentArrayFromSet_,
  absentStorageKey_,
  parseAbsentArray_,
  readAbsentFromStorage_,
  writeAbsentToStorage_,
  attendBarFromSuggestion_
} = require('./_webroot').webRequire('pc-assign.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// localStorage 互換のモック（key→value の Map）
function fakeStorage() {
  var m = {};
  return {
    getItem: function(k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
    setItem: function(k, v) { m[k] = String(v); },
    _dump: m
  };
}
// 必ず投げる storage（保存できない環境を模す）
var throwingStorage = {
  getItem: function() { throw new Error('blocked'); },
  setItem: function() { throw new Error('blocked'); }
};

console.log('\nfilterSuggestionsByAbsent_（休みの人を候補から外す）');

test('休みの人を割り当てた提案は捨てる', function () {
  var map = {
    'P1': { staff: '山田', reason: '前回同じ' },
    'P2': { staff: '佐藤', reason: 'エリア近い' },
    'P3': { staff: '鈴木', reason: '' }
  };
  var out = filterSuggestionsByAbsent_(map, { '佐藤': true });
  assert.ok(out.P1 && out.P3, '休みでない人の提案は残る');
  assert.ok(!Object.prototype.hasOwnProperty.call(out, 'P2'), '佐藤の提案は消える');
});

test('複数人が休みでもすべて外す', function () {
  var map = { 'P1': { staff: '山田' }, 'P2': { staff: '佐藤' }, 'P3': { staff: '鈴木' } };
  var out = filterSuggestionsByAbsent_(map, { '山田': true, '鈴木': true });
  assert.deepStrictEqual(Object.keys(out), ['P2']);
});

test('休みが無ければそのまま', function () {
  var map = { 'P1': { staff: '山田' } };
  assert.deepStrictEqual(filterSuggestionsByAbsent_(map, {}), map);
});

test('空マップ・空集合でも壊れない', function () {
  assert.deepStrictEqual(filterSuggestionsByAbsent_({}, { '山田': true }), {});
  assert.deepStrictEqual(filterSuggestionsByAbsent_({ 'P1': { staff: '山田' } }, {}),
                         { 'P1': { staff: '山田' } });
});

console.log('\nabsentArrayFromSet_（excludeStaff の名前配列）');

test('true の名前だけを配列にする', function () {
  var arr = absentArrayFromSet_({ '山田': true, '佐藤': true });
  assert.strictEqual(arr.length, 2);
  assert.ok(arr.indexOf('山田') >= 0 && arr.indexOf('佐藤') >= 0);
});

test('false/未設定は含めない。空集合は空配列', function () {
  assert.deepStrictEqual(absentArrayFromSet_({ '山田': false }), []);
  assert.deepStrictEqual(absentArrayFromSet_({}), []);
});

console.log('\n日付ごとの保存・復元');

test('日付が違えばキーが違う（その日の分だけ読む）', function () {
  assert.notStrictEqual(absentStorageKey_('2026-12-04'), absentStorageKey_('2026-12-05'));
});

test('書いて読むと同じ集合に戻る（round-trip）', function () {
  var st = fakeStorage();
  var ok = writeAbsentToStorage_(st, '2026-12-04', { '山田': true, '佐藤': true });
  assert.strictEqual(ok, true);
  var names = readAbsentFromStorage_(st, '2026-12-04');
  assert.strictEqual(names.length, 2);
  assert.ok(names.indexOf('山田') >= 0 && names.indexOf('佐藤') >= 0);
});

test('日付ごとに別々に保存される（切り替えると別の人が出る）', function () {
  var st = fakeStorage();
  writeAbsentToStorage_(st, '2026-12-04', { '山田': true });
  writeAbsentToStorage_(st, '2026-12-05', { '佐藤': true });
  assert.deepStrictEqual(readAbsentFromStorage_(st, '2026-12-04'), ['山田']);
  assert.deepStrictEqual(readAbsentFromStorage_(st, '2026-12-05'), ['佐藤']);
});

test('まだ保存の無い日付は空配列', function () {
  var st = fakeStorage();
  assert.deepStrictEqual(readAbsentFromStorage_(st, '2026-12-09'), []);
});

console.log('\n保存できない・壊れた環境でも動く');

test('localStorage が読み込みで投げても空配列（例外を出さない）', function () {
  assert.deepStrictEqual(readAbsentFromStorage_(throwingStorage, '2026-12-04'), []);
});

test('localStorage が保存で投げても false を返すだけ（例外を出さない）', function () {
  assert.strictEqual(writeAbsentToStorage_(throwingStorage, '2026-12-04', { '山田': true }), false);
});

test('storage が無く（null）ても動く', function () {
  assert.deepStrictEqual(readAbsentFromStorage_(null, '2026-12-04'), []);
  assert.strictEqual(writeAbsentToStorage_(null, '2026-12-04', { '山田': true }), false);
});

test('壊れた JSON を読んでも空配列', function () {
  assert.deepStrictEqual(parseAbsentArray_('{壊れ'), []);
  assert.deepStrictEqual(parseAbsentArray_('null'), []);
  assert.deepStrictEqual(parseAbsentArray_('123'), []);
  assert.deepStrictEqual(parseAbsentArray_(''), []);
});

test('配列の中の非文字列・空文字は除く', function () {
  assert.deepStrictEqual(parseAbsentArray_(JSON.stringify(['山田', 1, '', null, '佐藤'])),
                         ['山田', '佐藤']);
});

// ── attendBarFromSuggestion_：出勤者バーの候補＝roster・休みはチェックなし（計画 2026-12-14）──
console.log('\nattendBarFromSuggestion_');

test('roster があれば候補は roster（休みの人も含む）・出勤者 attendees だけチェック', function () {
  // roster＝C1〜C4（候補）。attendees＝C1,C2,C4（C3 は休み）。
  var r = { roster: ['C1', 'C2', 'C3', 'C4'], attendees: ['C1', 'C2', 'C4'] };
  var ab = attendBarFromSuggestion_(r, ['C1', 'C2', 'C3', 'C4', 'C9'], {});
  assert.deepStrictEqual(ab.candidates, ['C1', 'C2', 'C3', 'C4'], '候補は roster そのまま（C9 は出さない）');
  assert.deepStrictEqual(ab.attendanceSet, { C1: true, C2: true, C4: true }, 'C3（休み）はチェックなし');
});

test('全員休み（attendees 空配列）でも候補は roster・チェックはゼロ', function () {
  var r = { roster: ['C1', 'C2'], attendees: [] };
  var ab = attendBarFromSuggestion_(r, [], {});
  assert.deepStrictEqual(ab.candidates, ['C1', 'C2']);
  assert.deepStrictEqual(ab.attendanceSet, {});
});

test('roster があり attendees が無い（undefined）なら absentSet で休みを外してチェック', function () {
  var r = { roster: ['C1', 'C2', 'C3'] };  // attendees なし
  var ab = attendBarFromSuggestion_(r, [], { C2: true });
  assert.deepStrictEqual(ab.candidates, ['C1', 'C2', 'C3']);
  assert.deepStrictEqual(ab.attendanceSet, { C1: true, C3: true }, 'C2（休み）はチェックなし');
});

test('roster が無い古い返事は今までどおり（attendees を候補にして全員チェック）', function () {
  var r = { attendees: ['C1', 'C2'] };  // roster なし
  var ab = attendBarFromSuggestion_(r, ['C1', 'C2', 'C3'], { C3: true });
  assert.deepStrictEqual(ab.candidates, ['C1', 'C2']);
  assert.deepStrictEqual(ab.attendanceSet, { C1: true, C2: true });
});

test('roster も attendees も無い古い返事は cleaners−休みで全員チェック', function () {
  var r = {};  // roster も attendees も無い
  var ab = attendBarFromSuggestion_(r, ['C1', 'C2', 'C3'], { C2: true });
  assert.deepStrictEqual(ab.candidates, ['C1', 'C3'], '休みの C2 は候補から外れる（従来どおり）');
  assert.deepStrictEqual(ab.attendanceSet, { C1: true, C3: true });
});

console.log('\n' + passed + ' passed');
