'use strict';

/**
 * ドライバー画面「今日の予定」の清掃員の移動（レッグ）の表示文言テスト（fix/driver-leg-label）。
 *   - 文言は「{清掃員名}の移動：{出発} → {到着}」。清掃員名が空のときだけ「清掃員の移動：{出発} → {到着}」。
 *   - 誰の・どこからどこへの移動かが分かるようにする（従来は「清掃員の移動：物件〔…〕」で不明だった）。
 *   - 清掃員の移動以外の動きは従来どおり「{kind}：物件〔{物件}〕」のまま。
 * 表示文言だけのテスト。kind の内部値「清掃員の移動」は変えない。名前はすべて架空ラベル。
 */

const assert = require('assert');
const { legLabel_, normalizeBoard_ } = require('./_webroot').webRequire('driver-ops.js');

let passed = 0;
const pending = [];
function test(name, fn) { pending.push({ name, fn }); }

// timeline の move 項目の label を kind で引く
function moveLabel_(v, kind) {
  var hit = v.timeline.filter(function (t) { return t.type === 'move' && t.kind === kind; })[0];
  return hit ? hit.label : null;
}

console.log('\nlegLabel_：清掃員の移動の表示文言');

test('清掃員名あり → 「{名}の移動：{出発} → {到着}」', function () {
  assert.strictEqual(
    legLabel_({ cleaner: 'アシス', fromPlace: '倉庫', toPlace: 'UM スぺマホテル錦糸町4F' }),
    'アシスの移動：倉庫 → UM スぺマホテル錦糸町4F');
});

test('清掃員名が空 → 「清掃員の移動：{出発} → {到着}」のまま', function () {
  assert.strictEqual(
    legLabel_({ cleaner: '', fromPlace: '倉庫', toPlace: 'UM スぺマホテル錦糸町4F' }),
    '清掃員の移動：倉庫 → UM スぺマホテル錦糸町4F');
  // cleaner 未指定も空扱い
  assert.strictEqual(
    legLabel_({ fromPlace: 'RootsA', toPlace: 'RootsB' }),
    '清掃員の移動：RootsA → RootsB');
});

test('出発地・到着先が無ければ接尾辞「の移動」だけ（→ は出さない）', function () {
  assert.strictEqual(legLabel_({ cleaner: 'アシス' }), 'アシスの移動');
  assert.strictEqual(legLabel_({}), '清掃員の移動');
});

console.log('\nnormalizeBoard_：今日の予定のレッグ行');

test('清掃員の移動は timeline でも「{名}の移動：{出発} → {到着}」', function () {
  var board = {
    date: '2026-12-11', driver: 'ドラ太',
    cars: [{ vehicleId: 'V01', slot: 'AM', stops: [] }],
    movements: [{
      taskKey: 'leg:2026-12-11:L1', kind: '清掃員の移動',
      cleaner: 'アシス', fromPlace: '倉庫', toPlace: 'UM スぺマホテル錦糸町4F',
      propertyCode: 'UM スぺマホテル錦糸町4F', status: '指示済み', updatedAt: 'v1'
    }]
  };
  var v = normalizeBoard_(board);
  assert.strictEqual(moveLabel_(v, '清掃員の移動'), 'アシスの移動：倉庫 → UM スぺマホテル錦糸町4F');
});

test('清掃員の移動以外の動きは従来どおり「{kind}：物件〔{物件}〕」', function () {
  var board = {
    date: '2026-12-11', driver: 'ドラ太',
    cars: [{ vehicleId: 'V01', slot: 'AM', stops: [] }],
    movements: [{ taskKey: 'move:2026-12-11:MV-1', kind: 'リネン搬入', propertyCode: 'A02', status: '指示済み', updatedAt: 'v1' }]
  };
  var v = normalizeBoard_(board);
  assert.strictEqual(moveLabel_(v, 'リネン搬入'), 'リネン搬入：物件〔A02〕');
});

(async function () {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log('  ✓ ' + t.name); }
    catch (e) { console.error('  ✗ ' + t.name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed');
})();
