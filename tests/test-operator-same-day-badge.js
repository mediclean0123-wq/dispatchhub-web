'use strict';

/**
 * オペレーター画面「同日イン／インなし」バッジの不具合修正＋右寄せ表示のテスト。
 *
 * 不具合：normalizeAssignments_ と担当変更/並べ替え/ドラッグの各関数が sameDayIn を捨てていたため、
 *         GAS が sameDayIn:true を返しても画面は全件「インなし」になっていた。
 *
 * 確認：
 *  1. normalizeAssignments_ / 担当変更 / ▲▼並べ替え / ドラッグ並べ替え の後でも sameDayIn が保たれる。
 *  2. 描画の流れ全体：getOperatorBoard 相当の assignments[].sameDayIn=true が boardFromReal_→cleanerLanes を
 *     通って renderCleanerCard の出力「同日イン（青 op-badge-in）」になる（部品単体では見つからなかった取りこぼし）。
 *  3. バッジは右寄せの要素（.casg-sameday）に入り、文言（同日イン／インなし）は不変。
 *  4. 保存（saveAssignments）に送る内容は従来どおり＝sameDayIn を送らない（送信直前で外す）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = require('./_webroot').webRoot();
const OB = require(path.join(root, 'operator-board.js'));
const html = fs.readFileSync(path.join(root, 'operator.html'), 'utf8');

// operator.html のインライン script を Node で読み込み、純関数＋renderCleanerCard を取り出す。
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', 'OperatorBoard', m[1])(mod, OB);
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

const base = [
  { propertyName: 'A', uid: 'u1', staff: '清掃A', order: 1, sameDayIn: true },
  { propertyName: 'B', uid: 'u2', staff: '清掃A', order: 2, sameDayIn: false },
  { propertyName: 'C', uid: 'u3', staff: '清掃B', order: 1, sameDayIn: true }
];
function byUid(rows) { const o = {}; rows.forEach(function (r) { o[r.uid] = r; }); return o; }

// ── 1. 各操作で sameDayIn が保たれる ───────────────────────────────
console.log('\n同日イン情報が担当変更・並べ替え・ドラッグで落ちない');

test('normalizeAssignments_ は sameDayIn（真偽値）を保つ', function () {
  const r = byUid(OB.normalizeAssignments_(base));
  assert.strictEqual(r.u1.sameDayIn, true);
  assert.strictEqual(r.u2.sameDayIn, false);
  // 真偽値に正規化（未指定は false）
  assert.strictEqual(OB.normalizeAssignments_([{ propertyName: 'X', uid: 'x' }])[0].sameDayIn, false);
});

test('担当変更（applyAssignmentStaff_）でも sameDayIn が残る', function () {
  const out = byUid(A.applyAssignmentStaff_(base, { uid: 'u1' }, '清掃Z'));
  assert.strictEqual(out.u1.staff, '清掃Z', '担当は変わる');
  assert.strictEqual(out.u1.sameDayIn, true, '同日インは残る');
  assert.strictEqual(out.u2.sameDayIn, false);
});

test('▲▼並べ替え（reorderAssignmentInLane_）でも sameDayIn が残る', function () {
  const out = byUid(A.reorderAssignmentInLane_(base, '清掃A', { uid: 'u2' }, 'up'));
  assert.strictEqual(out.u1.sameDayIn, true);
  assert.strictEqual(out.u2.sameDayIn, false);
  assert.ok(out.u2.order < out.u1.order, '順番は入れ替わる');
});

test('ドラッグ並べ替え（applyLaneOrder_）でも sameDayIn が残る', function () {
  const out = byUid(A.applyLaneOrder_(base, '清掃A', ['u2', 'u1']));
  assert.strictEqual(out.u1.sameDayIn, true);
  assert.strictEqual(out.u2.sameDayIn, false);
  assert.strictEqual(out.u2.order, 1, 'ドラッグした順に');
});

// ── 2. 描画の流れ全体（boardFromReal_ → cleanerLanes → renderCleanerCard）──
console.log('\n描画の流れ全体：sameDayIn=true の行は画面に「同日イン」が出る');

test('boardFromReal_ の cleanerLanes が sameDayIn を持ったまま届く（取りこぼしを防ぐ）', function () {
  const real = { date: '2026-12-12', assignments: base, vehicles: [], crew: [], route: [], movements: [], linenTasks: [], legs: [] };
  const b = OB.boardFromReal_(real, {});
  const items = [];
  (b.cleanerLanes || []).forEach(function (lane) { (lane.items || []).forEach(function (it) { items.push(it); }); });
  const r = byUid(items);
  assert.strictEqual(r.u1.sameDayIn, true, 'u1 は同日イン（normalize/lanes を通しても残る）');
  assert.strictEqual(r.u2.sameDayIn, false, 'u2 はインなし');
});

// renderCleanerCard を最小の document スタブで実行し、実際の HTML（バッジ）を確かめる。
function makeEl() {
  const el = { className: '', innerHTML: '', textContent: '', disabled: false, style: {}, dataset: {}, _kids: [] };
  el.setAttribute = function () {};
  el.appendChild = function (c) { el._kids.push(c); return c; };
  el.addEventListener = function () {};
  el.querySelector = function () { return makeEl(); };
  el.classList = { add: function () {}, remove: function () {} };
  return el;
}
function renderCardHtml(a) {
  global.document = { createElement: function () { return makeEl(); } };
  try {
    const b = { cleanerCandidates: [{ name: '清掃A', active: true }], progress: {} };
    const lane = { staff: '清掃A', items: [a] };
    const row = A.renderCleanerCard(b, lane, a, 0);
    // row._kids = [seq, body, actions]。body の innerHTML にバッジ HTML が入る。
    const body = row._kids.filter(function (k) { return /casg-prop/.test(k.innerHTML || ''); })[0];
    return body ? body.innerHTML : '';
  } finally { delete global.document; }
}

test('renderCleanerCard：sameDayIn=true → 「同日イン」（青 op-badge-in）が出る', function () {
  const h = renderCardHtml({ propertyName: 'A', uid: 'u1', staff: '清掃A', order: 1, sameDayIn: true });
  assert.ok(h.indexOf('同日イン') >= 0, '同日インの文言');
  assert.ok(h.indexOf('op-badge-in') >= 0, '青バッジ（op-badge-in）');
  assert.ok(h.indexOf('インなし') < 0, 'インなしは出ない');
});

test('renderCleanerCard：sameDayIn=false → 「インなし」（灰 op-badge-out）が出る', function () {
  const h = renderCardHtml({ propertyName: 'B', uid: 'u2', staff: '清掃A', order: 2, sameDayIn: false });
  assert.ok(h.indexOf('インなし') >= 0, 'インなしの文言');
  assert.ok(h.indexOf('op-badge-out') >= 0, '灰バッジ（op-badge-out）');
});

// ── 3. 右寄せの要素・文言不変 ─────────────────────────────────────
console.log('\nバッジは右寄せの要素（.casg-sameday）・文言は不変');

test('バッジは右寄せクラス .casg-sameday に入り、物件名は .casg-prop-main に分かれる', function () {
  const h = renderCardHtml({ propertyName: 'A', uid: 'u1', staff: '清掃A', order: 1, sameDayIn: true });
  assert.ok(/<span class="casg-prop-main">/.test(h), '物件名は casg-prop-main');
  assert.ok(/casg-sameday/.test(h), '同日イン/インなしは casg-sameday（右寄せ）');
  // CSS で右寄せ（margin-left:auto）。行は折り返さず（nowrap）、物件名だけが残り幅で折り返す
  // ＝バッジは右端に残り、名前の下へ回り込まない（operator-layout-tune）。
  const style = (/<style>([\s\S]*?)<\/style>/.exec(html) || [, ''])[1];
  assert.ok(/\.casg-sameday\s*\{[^}]*margin-left:\s*auto/.test(style), '.casg-sameday は margin-left:auto で右寄せ');
  assert.ok(/\.casg-prop\s*\{[^}]*flex-wrap:\s*nowrap/.test(style), '.casg-prop は nowrap（バッジは名前の下に回らない）');
});

test('文言は従来どおり（同日イン／インなし）', function () {
  assert.ok(html.indexOf('同日イン') >= 0 && html.indexOf('インなし') >= 0, '文言は変えない');
});

// ── 4. 保存に sameDayIn を送らない（API 契約は不変）──────────────
console.log('\n保存（saveAssignments）に sameDayIn を送らない');

test('saveAssignmentsRows は送信直前で sameDayIn を外す（propertyName/uid/staff/order のみ）', function () {
  // 送信内容は operator.html の saveAssignmentsRows が sendRows に絞っている。
  // ここでは「送る行の形」を同じ式で作り、sameDayIn を含まないことを確認する。
  const rows = A.applyAssignmentStaff_(base, { uid: 'u1' }, '清掃Z');
  const sendRows = rows.map(function (a) { return { propertyName: a.propertyName, uid: a.uid, staff: a.staff, order: a.order }; });
  sendRows.forEach(function (r) { assert.ok(!('sameDayIn' in r), '送信行に sameDayIn を含めない'); });
  // operator.html のコードが実際に sendRows で絞っていることも固定する。
  assert.ok(/var sendRows = \(rows \|\| \[\]\)\.map/.test(html), 'saveAssignmentsRows が送信行を絞っている');
  assert.ok(/saveAssignments\(S\.viewDate, sendRows,/.test(html), 'saveAssignments に絞った行を渡す');
});

console.log('\n' + passed + ' passed');
