'use strict';

/**
 * 共通 UI 基盤（shared-ui.css / shared-utils.js）のテスト。
 *
 * - shared-utils.js … 日付・時刻の整形（JST・24時間）と、清掃員の名前→固定色の割り当て、
 *   状態語・タスク種類の正本（1系統）を純関数として検証する。
 * - shared-ui.css  … 設計の正本（UI 統一ガイド §2）で決めたトークンと共通クラスが
 *   実在するかをテキストとして検証する（社内情報が混ざっていないことも確認）。
 *
 * どちらも新規ファイルで、既存画面は読み込まないため、ここが通っても既存画面は一切変わらない。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const SU = require('./_webroot').webRequire('shared-utils.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── 日付：fmtDate（yyyy-MM-dd(曜)）────────────────────────────────
console.log('\nfmtDate');
test('yyyy-mm-dd に曜日を付ける', function () {
  assert.strictEqual(SU.fmtDate('2026-12-10'), '2026-12-10(木)');
  assert.strictEqual(SU.fmtDate('2026-12-13'), '2026-12-13(日)');
  assert.strictEqual(SU.fmtDate('2027-01-01'), '2027-01-01(金)');
});
test('形が合わない入力はそのまま返す', function () {
  assert.strictEqual(SU.fmtDate('2026/12/10'), '2026/12/10');
  assert.strictEqual(SU.fmtDate(''), '');
  assert.strictEqual(SU.fmtDate(null), '');
});

// ── 時刻：fmtTime（HH:mm・JST）／fmtClock（HH:mm:ss・JST）──────────
console.log('\nfmtTime / fmtClock（JST・24時間）');
test('ISO を JST の HH:mm にする', function () {
  // 2026-12-10T00:30:00Z = JST 09:30
  assert.strictEqual(SU.fmtTime('2026-12-10T00:30:00Z'), '09:30');
  // 2026-12-10T15:00:00Z = 翌 JST 00:00
  assert.strictEqual(SU.fmtTime('2026-12-10T15:00:00Z'), '00:00');
});
test('fmtClock は JST の HH:mm:ss', function () {
  assert.strictEqual(SU.fmtClock('2026-12-10T00:30:05Z'), '09:30:05');
});
test('空・不正な値は空文字', function () {
  assert.strictEqual(SU.fmtTime(''), '');
  assert.strictEqual(SU.fmtTime('xxx'), '');
  assert.strictEqual(SU.fmtClock(null), '');
});
test('Date を渡しても同じ結果', function () {
  var d = new Date('2026-12-10T00:30:00Z');
  assert.strictEqual(SU.fmtTime(d), '09:30');
});

// ── 日付：ymd（JST の yyyy-mm-dd）─────────────────────────────────
console.log('\nymd（JST の yyyy-mm-dd）');
test('ISO を JST の yyyy-mm-dd にする（日付またぎ）', function () {
  assert.strictEqual(SU.ymd('2026-12-10T15:30:00Z'), '2026-12-11'); // JST では翌日
  assert.strictEqual(SU.ymd('2026-12-10T00:00:00Z'), '2026-12-10');
});

// ── 清掃員の色：名前ハッシュで固定（乱数にしない）──────────────────
console.log('\ncleanerColorIndex（名前→固定色）');
test('同じ名前は常に同じ番号（1..paletteSize）', function () {
  var a = SU.cleanerColorIndex('清掃員1');
  var b = SU.cleanerColorIndex('清掃員1');
  assert.strictEqual(a, b);
  assert.ok(a >= 1 && a <= SU.CLEANER_PALETTE_SIZE, '範囲は 1..' + SU.CLEANER_PALETTE_SIZE);
});
test('違う名前は（基本的に）別の番号に散る', function () {
  var seen = {};
  ['清掃員1', '清掃員2', '清掃員3', '清掃員4'].forEach(function (n) {
    seen[SU.cleanerColorIndex(n)] = true;
  });
  assert.ok(Object.keys(seen).length >= 2, '複数の色に割り当てられる');
});
test('空名は 0（色なし）', function () {
  assert.strictEqual(SU.cleanerColorIndex(''), 0);
  assert.strictEqual(SU.cleanerColorIndex(null), 0);
});
test('cleanerColorClass / cleanerColorVar は番号に対応', function () {
  var i = SU.cleanerColorIndex('清掃員1');
  assert.strictEqual(SU.cleanerColorClass('清掃員1'), 'u-cleaner-' + i);
  assert.strictEqual(SU.cleanerColorVar('清掃員1'), 'var(--cleaner-' + i + ')');
  assert.strictEqual(SU.cleanerColorClass(''), '');
  assert.strictEqual(SU.cleanerColorVar(''), '');
});

// ── 状態語：1系統に統一（正本）────────────────────────────────────
console.log('\nstatusLabel（状態語を1系統に）');
test('キー→正本の言葉', function () {
  assert.strictEqual(SU.statusLabel('todo'), '未指示');
  assert.strictEqual(SU.statusLabel('assigned'), '指示済み');
  assert.strictEqual(SU.statusLabel('moving'), '移動中');
  assert.strictEqual(SU.statusLabel('arrived'), '到着');
  assert.strictEqual(SU.statusLabel('done'), '完了');
  assert.strictEqual(SU.statusLabel('problem'), '問題'); // 画面ごとの追加状態
});
test('未知のキーは空文字', function () {
  assert.strictEqual(SU.statusLabel('xxx'), '');
});
test('STATUS_KEYS は正本の並び', function () {
  assert.deepStrictEqual(SU.STATUS_KEYS, ['todo', 'assigned', 'moving', 'arrived', 'done', 'problem']);
});

// ── タスク種類：正本（移動／倉庫に戻る／リネン搬入）───────────────
console.log('\ntaskTypeLabel（タスク種類）');
test('キー→正本の言葉', function () {
  assert.strictEqual(SU.taskTypeLabel('move'), '移動タスク');
  assert.strictEqual(SU.taskTypeLabel('return'), '倉庫に戻る');
  assert.strictEqual(SU.taskTypeLabel('linen'), 'リネン搬入');
});

// ── 物件名の短縮表示 ─────────────────────────────────────────────
console.log('\nshortPropertyName（物件名の注記を落とす）');
test('【…】・(…)・Max数字・業態注記を削る（例は一般名）', function () {
  assert.strictEqual(SU.shortPropertyName('物件A【Aaa】(旅館業)Max6'), '物件A');
  assert.strictEqual(SU.shortPropertyName('物件B（旅館業）'), '物件B');
  assert.strictEqual(SU.shortPropertyName('物件C Max10'), '物件C');
});
test('全角かっこも半角かっこも削る', function () {
  assert.strictEqual(SU.shortPropertyName('物件D（補足）'), '物件D');
  assert.strictEqual(SU.shortPropertyName('物件E(補足)'), '物件E');
});
test('前後・連続する空白を整える', function () {
  assert.strictEqual(SU.shortPropertyName('  物件F  '), '物件F');
  assert.strictEqual(SU.shortPropertyName('物件G【x】  棟'), '物件G 棟');
});
test('注記だけで空になるときは元の名前を返す', function () {
  assert.strictEqual(SU.shortPropertyName('【Aaa】'), '【Aaa】');
  assert.strictEqual(SU.shortPropertyName(''), '');
  assert.strictEqual(SU.shortPropertyName(null), '');
});

// ── 車の表示ラベル ───────────────────────────────────────────────
console.log('\nvehicleLabel（{primary, secondary}）');
test('車名があれば primary=車名・secondary=vehicleId', function () {
  assert.deepStrictEqual(SU.vehicleLabel({ vehicleId: 'V-01', vehicleName: '白い軽' }),
    { primary: '白い軽', secondary: 'V-01' });
});
test('車名が無ければ primary=vehicleId', function () {
  assert.deepStrictEqual(SU.vehicleLabel({ vehicleId: 'V-02' }),
    { primary: 'V-02', secondary: '' });
  assert.deepStrictEqual(SU.vehicleLabel({ vehicleId: 'V-03', vehicleName: '' }),
    { primary: 'V-03', secondary: '' });
});
test('空・未指定でも落ちない', function () {
  assert.deepStrictEqual(SU.vehicleLabel({}), { primary: '', secondary: '' });
  assert.deepStrictEqual(SU.vehicleLabel(null), { primary: '', secondary: '' });
});

// ── shared-ui.css：トークンと共通クラスが実在する ─────────────────
console.log('\nshared-ui.css（トークン・共通クラス）');
var css = fs.readFileSync(require('./_webroot').webPath('shared-ui.css'), 'utf8');

test(':root に3軸の色トークンがある（状態・種類・清掃員）', function () {
  ['--st-todo', '--st-assigned', '--st-moving', '--st-arrived', '--st-done', '--st-problem']
    .forEach(function (t) { assert.ok(css.indexOf(t) >= 0, '状態トークン ' + t); });
  ['--type-move', '--type-return', '--type-linen']
    .forEach(function (t) { assert.ok(css.indexOf(t) >= 0, '種類トークン ' + t); });
  for (var i = 1; i <= 8; i++) {
    assert.ok(css.indexOf('--cleaner-' + i) >= 0, '清掃員トークン --cleaner-' + i);
  }
});
test('ヘッダーのトークン（現場系=緑／事務系=紺）', function () {
  assert.ok(css.indexOf('--header-field') >= 0, '--header-field');
  assert.ok(css.indexOf('--header-office') >= 0, '--header-office');
});
test('余白・文字の共通トークン', function () {
  ['--fs', '--gap', '--card-pad'].forEach(function (t) {
    assert.ok(css.indexOf(t) >= 0, t);
  });
});
test('カード・バッジ・ボタン・ステッパーの共通クラス', function () {
  ['.u-card', '.u-badge-seq', '.u-badge-count',
    '.u-btn', '.u-btn--save', '.u-btn--reflect', '.u-btn--add', '.u-btn--cancel', '.u-btn--danger',
    '.u-stepper', '.u-step', '.u-cleaner-1']
    .forEach(function (c) { assert.ok(css.indexOf(c) >= 0, 'クラス ' + c); });
});
test('状態ごとのカード装飾クラスがある', function () {
  SU.STATUS_KEYS.forEach(function (k) {
    assert.ok(css.indexOf('.u-card--' + k) >= 0, '.u-card--' + k);
  });
});

// ── 公開リポジトリの衛生：社内情報を入れない ─────────────────────
console.log('\n社内情報を含めない（公開リポジトリ）');
var utilsSrc = fs.readFileSync(require('./_webroot').webPath('shared-utils.js'), 'utf8');
test('物件名・住所・個人名などを直接書かない（一般名のみ）', function () {
  // ガイド §0 の約束：例は「物件A」「清掃員1」など一般名で書く。
  // 実在しそうな社内固有名（番地・電話番号・特定の氏名）を素朴に検出する。
  var banned = [/\d{2,4}-\d{2,4}-\d{3,4}/, /東京都|マンション\d|号室/];
  [css, utilsSrc].forEach(function (src) {
    banned.forEach(function (re) {
      assert.ok(!re.test(src), '疑わしいパターンが無い: ' + re);
    });
  });
});

console.log('\n' + passed + ' passed');
