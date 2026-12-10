'use strict';

/**
 * board.html レーン B1（board.html だけ・コード.js を待たない）の純関数テスト。
 *
 * 対象（cleaninghub docs/plans/2026-12-10-board-lane-notes.md §6 の B1）：
 *  ⑦/①(web ガード) buildVehicleChip_ : エリア外（outOfArea=true）は車割りチップも印も出さない（空を返す）
 *  ④B             busyHoursDisplay_ / BUSY_UNRG_LEGEND : 未登録があると「＊」を付け、凡例文言を返す
 *  ⑤(色)          staffColorClass_  : shared-utils.js の名前ハッシュ固定パレット（u-cleaner-N）に寄せる
 *  ⑤(用語)        画面の「担当者」→「清掃員」／基盤（shared-ui.css・shared-utils.js）の取り込み
 *
 * 方針：公開リポジトリなので社内情報は使わない（例は「物件A／清掃員1／車名」の一般名のみ）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// インライン <script>（src 無し）を取り出して module.exports を得る（test-operator-three-step.js と同じ方式）。
const html = fs.readFileSync(path.join(__dirname, '..', 'board.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', m[1])(mod);
const B = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// 一般名のダミー入力（社内情報は入れない）
const VEH = [{ slot: 'ALL', isDriver: false, vehicleName: '車名', members: ['清掃員1'] }];

// ── ⑦/①：エリア外は車割りチップも印も出さない ──────────────────────────
test('buildVehicleChip_：outOfArea=true は空を返す（車があっても出さない）', function () {
  assert.strictEqual(B.buildVehicleChip_(VEH, true), '');
});

test('buildVehicleChip_：エリア内（outOfArea=false/未指定）は車があればチップを出す', function () {
  const inArea = B.buildVehicleChip_(VEH, false);
  assert.ok(inArea.indexOf('prog-veh-chip') >= 0, 'チップが出る');
  assert.ok(inArea.indexOf('清掃員1') >= 0, '同乗者名が入る');
  // 第2引数を省略しても従来どおり（後方互換）
  assert.strictEqual(B.buildVehicleChip_(VEH), B.buildVehicleChip_(VEH, false));
});

test('buildVehicleChip_：車が無ければ（エリア内でも）空', function () {
  assert.strictEqual(B.buildVehicleChip_([], false), '');
  assert.strictEqual(B.buildVehicleChip_(null, false), '');
});

// ── ④B：所要時間の「＊（未登録）」と凡例 ───────────────────────────────
test('busyHoursDisplay_：登録なし(0)は "-"、未登録もなければ ＊ を付けない', function () {
  assert.strictEqual(B.busyHoursDisplay_(0, 0), '-');
  assert.strictEqual(B.busyHoursDisplay_(3, 0), '3h');
  assert.ok(B.busyHoursDisplay_(3, 0).indexOf('＊') < 0, '未登録0件なら ＊ なし');
});

test('busyHoursDisplay_：未登録があれば末尾に ＊ を付ける（時間の有無に関わらず）', function () {
  const a = B.busyHoursDisplay_(3, 2);
  assert.ok(a.indexOf('3h') === 0 && a.indexOf('busy-unrg-mark') >= 0 && a.indexOf('＊') >= 0);
  const b = B.busyHoursDisplay_(0, 1);
  assert.ok(b.indexOf('-') === 0 && b.indexOf('＊') >= 0, '時間未登録でも ＊ は付く');
});

test('BUSY_UNRG_LEGEND：「＊」の意味（所要時間が未登録）を説明する文言', function () {
  assert.strictEqual(typeof B.BUSY_UNRG_LEGEND, 'string');
  assert.ok(B.BUSY_UNRG_LEGEND.indexOf('＊') >= 0);
  assert.ok(B.BUSY_UNRG_LEGEND.indexOf('所要時間') >= 0 && B.BUSY_UNRG_LEGEND.indexOf('未登録') >= 0);
});

// ── ⑤(色)：清掃員色は shared-utils.js の名前ハッシュに寄せる ─────────────
test('staffColorClass_：基盤（SharedUtils）が無ければ "" を返す（暫定＝色なし）', function () {
  delete global.SharedUtils;
  assert.strictEqual(B.staffColorClass_('清掃員1'), '');
});

test('staffColorClass_：基盤があれば SharedUtils.cleanerColorClass に一致（u-cleaner-1..8）', function () {
  const SU = require(path.join(__dirname, '..', 'shared-utils.js'));
  global.SharedUtils = SU;
  assert.strictEqual(B.staffColorClass_('清掃員1'), SU.cleanerColorClass('清掃員1'));
  assert.ok(/^u-cleaner-[1-8]$/.test(B.staffColorClass_('清掃員1')), 'u-cleaner-N 形式');
  assert.strictEqual(B.staffColorClass_(''), '', '空名は色なし');
  // 同じ名前は常に同じ色（乱数にしない）
  assert.strictEqual(B.staffColorClass_('清掃員2'), B.staffColorClass_('清掃員2'));
  delete global.SharedUtils;
});

// ── 取り込み・用語（board.html のソースに対する対照テスト）──────────────
test('基盤取り込み：head で shared-ui.css と shared-utils.js を読み込む', function () {
  assert.ok(/<link[^>]+shared-ui\.css/.test(html), 'shared-ui.css を読み込む');
  assert.ok(/<script[^>]+shared-utils\.js/.test(html), 'shared-utils.js を読み込む');
});

test('⑤用語：振り分け確認メッセージは「清掃員」に統一（「担当者」を使わない）', function () {
  const line = html.split('\n').filter(function (l) { return l.indexOf('アルバムが届きます') >= 0; })[0];
  assert.ok(line, '確認メッセージ行がある');
  assert.ok(line.indexOf('清掃員') >= 0, '「清掃員」を含む');
  assert.ok(line.indexOf('担当者') < 0, '「担当者」を含まない');
});

// ── 公開リポジトリ：テストに社内情報を入れない（自己点検）──────────────
test('社内情報の非混入：出力は一般名（物件A／清掃員N／車名）のみ', function () {
  const out = B.buildVehicleChip_(VEH, false);
  assert.ok(/清掃員1/.test(out) && /車名/.test(out), '一般名だけで組み立てられる');
});

console.log('\n' + passed + ' passed');
