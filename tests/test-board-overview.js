'use strict';

/**
 * ③ 全体予定（読み取り専用）の「段（tier）の決定」純関数テスト。
 * 計画：cleaninghub docs/plans/2026-12-28-driver-morning-flow.md §3-3、
 *       docs/plans/2026-12-28-board-assign-tab.md（③をアサインタブに置く）。
 *
 * 清掃員を列に並べ、清掃先を順番（Assignments.Order）に縦へ。清掃先の間の移動
 * （TransportLeg）を担当ドライバーの色・出発順（①②③）で示す。段は「清掃員の順番」
 * と「ドライバーの順番」が上から下へ流れるように決め、矛盾（循環）は上向きの線＋警告で逃がす。
 *
 * 描画（SVG・実機の見た目）は黒木が確認する。ここは Node で担保できる純関数の挙動。
 */

const assert = require('assert');
const OB = require('./_webroot').webRequire('operator-board.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function section(s) { console.log(s); }

function col(model, cleaner) {
  return model.columns.filter(function (c) { return c.cleaner === cleaner; })[0];
}
function stop(model, cleaner, prop) {
  var c = col(model, cleaner);
  return c && c.stops.filter(function (s) { return s.propertyName === prop; })[0];
}

section('\n③ 全体予定：列・段・ドライバーの区間');

test('担当のついた清掃員だけが列になり、清掃先は order 順に縦（tier=並び順）', function () {
  var assignments = [
    { propertyName: 'P1', uid: 'u1', staff: '田中', order: 1 },
    { propertyName: 'P4', uid: 'u4', staff: '田中', order: 2 },
    { propertyName: 'P2', uid: 'u2', staff: '山田', order: 1 },
    { propertyName: 'P5', uid: 'u5', staff: '山田', order: 2 },
    { propertyName: 'P9', uid: 'u9', staff: '',     order: 1 }   // 担当未定 → 出さない
  ];
  var m = OB.buildOverviewModel_(assignments, []);
  assert.strictEqual(m.columns.length, 2, '担当つき2人だけが列');
  assert.deepStrictEqual(m.columns.map(function (c) { return c.cleaner; }), ['田中', '山田']);
  assert.deepStrictEqual(col(m, '田中').stops.map(function (s) { return s.propertyName; }), ['P1', 'P4'], '田中は order 順');
  // 移動が無ければ段は清掃員の並びそのまま
  assert.strictEqual(stop(m, '田中', 'P1').tier, 0);
  assert.strictEqual(stop(m, '田中', 'P4').tier, 1);
});

test('ドライバーの seq で着地 stop が下へ流れる段になる／番号①②③が付く', function () {
  var assignments = [
    { propertyName: 'P1', uid: 'u1', staff: '田中', order: 1 },
    { propertyName: 'P4', uid: 'u4', staff: '田中', order: 2 },
    { propertyName: 'P2', uid: 'u2', staff: '山田', order: 1 },
    { propertyName: 'P5', uid: 'u5', staff: '山田', order: 2 }
  ];
  var legs = [
    { legId: 'L1', cleaner: '田中', fromPlace: '倉庫', toPlace: 'P1', driver: 'D1', seq: 1 },
    { legId: 'L2', cleaner: '山田', fromPlace: '倉庫', toPlace: 'P2', driver: 'D1', seq: 2 },
    { legId: 'L3', cleaner: '田中', fromPlace: 'P1',  toPlace: 'P4', driver: 'D1', seq: 3 }
  ];
  var m = OB.buildOverviewModel_(assignments, legs);
  // 段：P1=0, P2=1(D1で P1→P2), P4=2(清掃員で P1→P4 かつ D1 で P2→P4), P5=2(清掃員)
  assert.strictEqual(stop(m, '田中', 'P1').tier, 0, 'P1 は最上段');
  assert.strictEqual(stop(m, '山田', 'P2').tier, 1, 'P2 は D1 で P1 の下');
  assert.strictEqual(stop(m, '田中', 'P4').tier, 2, 'P4 は P1(清掃員)・P2(D1) の両方より下');
  // 番号：3つの別区間 → ①②③
  var nums = m.driverSegments.filter(function (s) { return s.driver === 'D1'; })
    .sort(function (a, b) { return a.leg.seq - b.leg.seq; }).map(function (s) { return s.number; });
  assert.deepStrictEqual(nums, [1, 2, 3], 'D1 の区間は ①②③');
  assert.strictEqual(m.warnings.length, 0, '矛盾なし');
});

test('相乗り（連続して同じ from→to）は同じ番号にまとめる', function () {
  var assignments = [
    { propertyName: 'P1', uid: 'u1', staff: '田中', order: 1 },
    { propertyName: 'P1b', uid: 'u1b', staff: '佐藤', order: 1 }
  ];
  // 同じ 倉庫→P1 を2回（田中・佐藤を相乗り）→ 番号は同じ 1。次に別の P1→P4 は 2。
  var legs = [
    { legId: 'L1', cleaner: '田中', fromPlace: '倉庫', toPlace: 'P1',  driver: 'D1', seq: 1 },
    { legId: 'L2', cleaner: '佐藤', fromPlace: '倉庫', toPlace: 'P1b', driver: 'D1', seq: 2 }
  ];
  // 注：相乗り判定は from→to キーが連続で同じとき。ここでは toPlace が別なのでキーは別。
  // 相乗りを厳密に見るため from→to が完全一致のケースを別に作る。
  var legs2 = [
    { legId: 'A', cleaner: '田中',  fromPlace: '倉庫', toPlace: 'P1', driver: 'D1', seq: 1 },
    { legId: 'B', cleaner: '佐藤', fromPlace: '倉庫', toPlace: 'P1', driver: 'D1', seq: 2 }
  ];
  var assignments2 = [
    { propertyName: 'P1', uid: 'u1', staff: '田中', order: 1 },
    { propertyName: 'P1', uid: 'u2', staff: '佐藤', order: 1 }
  ];
  var m = OB.buildOverviewModel_(assignments2, legs2);
  var segs = m.driverSegments.filter(function (s) { return s.driver === 'D1'; });
  assert.strictEqual(segs.length, 2, '2区間ぶんの区間オブジェクト');
  assert.deepStrictEqual(segs.map(function (s) { return s.number; }), [1, 1], '同じ 倉庫→P1 は同番号');
});

test('清掃員順とドライバー順が矛盾（循環）→ 落ちずに警告を返す', function () {
  var assignments = [
    { propertyName: 'P1', uid: 'u1', staff: '田中', order: 1 },
    { propertyName: 'P2', uid: 'u2', staff: '田中', order: 2 }
  ];
  // ドライバーは P2 を先、P1 を後に回る（清掃員順 P1→P2 と逆）→ 循環
  var legs = [
    { legId: 'L1', cleaner: '田中', fromPlace: '倉庫', toPlace: 'P2', driver: 'D1', seq: 1 },
    { legId: 'L2', cleaner: '田中', fromPlace: 'P2',  toPlace: 'P1', driver: 'D1', seq: 2 }
  ];
  var m = OB.buildOverviewModel_(assignments, legs);
  assert.ok(m.warnings.length >= 1, '矛盾を警告として返す');
  // 段は有限（無限ループしない）
  assert.ok(typeof stop(m, '田中', 'P1').tier === 'number' && isFinite(stop(m, '田中', 'P1').tier), '段は有限');
});

test('leg の driver 未定でも落ちない（色線は出さない・stop は出る）', function () {
  var assignments = [{ propertyName: 'P1', uid: 'u1', staff: '田中', order: 1 }];
  var legs = [{ legId: 'L1', cleaner: '田中', fromPlace: '倉庫', toPlace: 'P1', driver: '', seq: 1 }];
  var m = OB.buildOverviewModel_(assignments, legs);
  assert.strictEqual(m.driverSegments.length, 0, 'driver 未定は色線の区間に入れない');
  assert.ok(stop(m, '田中', 'P1'), 'stop は出る');
  assert.ok(stop(m, '田中', 'P1').inLeg, 'leg は stop に対応づく（未定の表示用）');
});

section('\n③ をアサインタブに結線（board.html のソース確認）');

const fs = require('fs');
const BOARD = fs.readFileSync(require('./_webroot').webPath('board.html'), 'utf8');

test('アサインタブの切り替えに ③ 全体予定 があり、読み取り専用の入れ物（#overview）がある', function () {
  assert.ok(BOARD.indexOf('id="btn-prep-mode-3"') >= 0, '③ の切り替えボタン');
  assert.ok(BOARD.indexOf('③ 全体予定') >= 0, '③ のラベル');
  assert.ok(BOARD.indexOf('id="prep-mode-3"') >= 0, '③ のセクション');
  assert.ok(BOARD.indexOf('id="overview"') >= 0, '③ の描画先（overview）');
});

test('③ は operator-board.js の renderOverview_ で描く（書き込み API は呼ばない）', function () {
  assert.ok(/OperatorBoard\.renderOverview_\(/.test(BOARD), 'renderOverview_ を呼ぶ');
  // ③ の分岐で saveAssignments / saveOperatorBatch / saveTransportLeg を呼ばない（読み取り専用）
  const s = BOARD.indexOf('function applyPrepMode');
  const e = BOARD.indexOf('function updatePrepModeFlag');
  const body = BOARD.slice(s, e);
  assert.ok(!/save(Assignments|OperatorBatch|TransportLeg)/.test(body), '③の分岐で書き込みはしない');
});

test('operator-board.js は renderOverview_ / buildOverviewModel_ / assignTiers_ を公開する', function () {
  assert.ok(typeof OB.renderOverview_ === 'function', 'renderOverview_ を公開');
  assert.ok(typeof OB.buildOverviewModel_ === 'function', 'buildOverviewModel_ を公開');
  assert.ok(typeof OB.assignTiers_ === 'function', 'assignTiers_ を公開');
});

console.log('\n' + passed + ' tests passed.');
