'use strict';

/**
 * operator.html の「軽微な整え」で足した純関数のテスト（feat/operator-minor-fixes）。
 * 対象：
 *  - taskTypeClass_      : タスク種類の色クラス（移動 / 倉庫に戻る / リネン搬入）
 *  - cleanerColorIndex_  : 清掃員名→固定パレットの index（名前のハッシュ・乱数にしない）
 *  - cleanerColor_       : 清掃員名→色（空名は ''）
 *  - shortPropName_      : 物件名を表示用に短く（【…】(…)「Max数字」を削る。元名は保つ前提）
 *  - vehicleLabelParts_  : ドライバー列の見出し（車名を主・VehicleId を補助）
 *
 * test-operator-adapter.js と同じ方式でインライン <script> の module.exports を取り出す。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'operator.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', 'OperatorBoard', m[1])(mod, require(path.join(__dirname, '..', 'operator-board.js')));
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\ntaskTypeClass_（タスク種類の色）');
test('レッグ（清掃員の移動）は type-move', function () {
  assert.strictEqual(A.taskTypeClass_({ kind: 'leg' }), 'type-move');
});
test('倉庫に戻る（moveKind）は type-return', function () {
  assert.strictEqual(A.taskTypeClass_({ kind: 'move', moveKind: '倉庫に戻る', taskType: '移動' }), 'type-return');
});
test('リネン搬入・リネン積込（taskType=搬入）は type-linen', function () {
  assert.strictEqual(A.taskTypeClass_({ kind: 'move', moveKind: 'リネン搬入', taskType: '搬入' }), 'type-linen');
  assert.strictEqual(A.taskTypeClass_({ kind: 'move', moveKind: 'リネン積込', taskType: '搬入' }), 'type-linen');
});
test('ふつうの移動は type-move', function () {
  assert.strictEqual(A.taskTypeClass_({ kind: 'move', moveKind: '移動', taskType: '移動' }), 'type-move');
});
test('その他（分類なし）は色クラスなし', function () {
  assert.strictEqual(A.taskTypeClass_({ kind: 'move', moveKind: '駐車対応', taskType: 'その他' }), '');
  assert.strictEqual(A.taskTypeClass_({}), '');
});

console.log('\ncleanerColorIndex_ / cleanerColor_（清掃員の色）');
test('同じ名前はいつも同じ index（乱数にしない）', function () {
  const a = A.cleanerColorIndex_('清掃員A');
  const b = A.cleanerColorIndex_('清掃員A');
  assert.strictEqual(a, b);
});
test('index はパレットの範囲内（0..長さ-1）', function () {
  ['清掃員A', '清掃員B', '清掃員C', 'Taro', '山田'].forEach(function (n) {
    const i = A.cleanerColorIndex_(n);
    assert.ok(i >= 0 && i < A.CLEANER_COLORS.length, n + ' の index が範囲内');
  });
});
test('空名・null は index=-1／色は空文字', function () {
  assert.strictEqual(A.cleanerColorIndex_(''), -1);
  assert.strictEqual(A.cleanerColorIndex_(null), -1);
  assert.strictEqual(A.cleanerColor_(''), '');
  assert.strictEqual(A.cleanerColor_('   '), '');
});
test('cleanerColor_ はパレットの色（# で始まる）を返す', function () {
  const c = A.cleanerColor_('清掃員A');
  assert.ok(/^#/.test(c), '色コードを返す');
  assert.ok(A.CLEANER_COLORS.indexOf(c) >= 0, 'パレットの中の色');
});

console.log('\nshortPropName_（物件名の短縮・表示用）');
test('例：【…】(…)「Max数字」を削る', function () {
  assert.strictEqual(A.shortPropName_('物件A【Aaa】(旅館業)Max6'), '物件A');
});
test('空白を含む長い名前：前半だけ残す', function () {
  assert.strictEqual(A.shortPropName_('IK 宿家 物件B【Bbb】(旅館業)Max6'), 'IK 宿家 物件B');
});
test('全角カッコ（…）も削る', function () {
  assert.strictEqual(A.shortPropName_('物件C（旅館業）'), '物件C');
});
test('削るものが無ければそのまま（前後の空白だけ詰める）', function () {
  assert.strictEqual(A.shortPropName_('  物件D  '), '物件D');
});
test('削りすぎて空になったら元の名前（trim）を返す', function () {
  assert.strictEqual(A.shortPropName_('【全部タグ】'), '【全部タグ】');
});
test('空・null は空文字', function () {
  assert.strictEqual(A.shortPropName_(''), '');
  assert.strictEqual(A.shortPropName_(null), '');
});

console.log('\nvehicleLabelParts_（車名を主・V01 を補助）');
test('車名があれば車名を主・ID を補助に', function () {
  assert.deepStrictEqual(A.vehicleLabelParts_({ vehicleId: 'V01', vehicleName: '白タント' }),
    { primary: '白タント', aux: 'V01' });
});
test('車名が無ければ ID だけを主（補助なし）＝今までどおり', function () {
  assert.deepStrictEqual(A.vehicleLabelParts_({ vehicleId: 'V01' }),
    { primary: 'V01', aux: '' });
  assert.deepStrictEqual(A.vehicleLabelParts_({ vehicleId: 'V01', vehicleName: '' }),
    { primary: 'V01', aux: '' });
});
test('車名と ID が同じなら補助を出さない', function () {
  assert.deepStrictEqual(A.vehicleLabelParts_({ vehicleId: '車A', vehicleName: '車A' }),
    { primary: '車A', aux: '' });
});

console.log('\n' + passed + ' 件 OK（operator 軽微な整え）');
