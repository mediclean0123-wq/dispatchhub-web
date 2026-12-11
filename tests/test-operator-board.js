'use strict';

/**
 * operator-board.js（オペレーター②の共通モジュール・段階2）の純関数ユニットテスト。
 *  - operator.html から切り出した純関数を、モジュールを直接 require して検証する。
 *  - init({mount, getIdToken, apiBase}) の依存注入（保持）も確認する。
 * 実装は operator.html から不変で移設しているので、挙動が従来と同じことの固定でもある。
 */

const assert = require('assert');
const path = require('path');
const OB = require(path.join(__dirname, '..', 'operator-board.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── legCardText_（2行カードの本文：cleaner：from → to、待ちは注記）──
test('legCardText_: 基本形は「cleaner：from → to」', () => {
  assert.strictEqual(OB.legCardText_('清掃員A', '物件X', '物件Y', ''), '清掃員A：物件X → 物件Y');
});
test('legCardText_: dependsOn があれば注記を付ける', () => {
  assert.strictEqual(OB.legCardText_('A', 'X', 'Y', 'auto'), 'A：X → Y（清掃が終わりしだい出発）');
});
test('legCardText_: 欠損は空文字で埋める（throw しない）', () => {
  assert.strictEqual(OB.legCardText_(null, null, null, false), '： → ');
});

// ── cleanerColor_ / cleanerColorIndex_（名前から固定色）──
test('cleanerColorIndex_: 空名は -1、cleanerColor_ は ""', () => {
  assert.strictEqual(OB.cleanerColorIndex_(''), -1);
  assert.strictEqual(OB.cleanerColorIndex_(null), -1);
  assert.strictEqual(OB.cleanerColor_(''), '');
});
test('cleanerColor_: 同じ名前はいつも同じ色（決定的）', () => {
  assert.strictEqual(OB.cleanerColor_('田中'), OB.cleanerColor_('田中'));
  const i = OB.cleanerColorIndex_('田中');
  assert.ok(i >= 0 && i < OB.CLEANER_COLORS.length);
  assert.strictEqual(OB.cleanerColor_('田中'), OB.CLEANER_COLORS[i]);
});
test('cleanerColor_: 前後空白は詰めて同一視', () => {
  assert.strictEqual(OB.cleanerColor_(' 佐藤 '), OB.cleanerColor_('佐藤'));
});

// ── driverChoices_（運転者の選択肢・一意化・current 印・今の運転者を先頭）──
test('driverChoices_: 一意化し current を付ける', () => {
  const r = OB.driverChoices_(['A', 'B', 'A'], 'B');
  assert.deepStrictEqual(r, [{ name: 'B', current: true }, { name: 'A', current: false }]);
});
test('driverChoices_: 今の運転者が候補に無くても先頭に入る', () => {
  const r = OB.driverChoices_(['A', 'C'], 'B');
  assert.strictEqual(r[0].name, 'B');
  assert.strictEqual(r[0].current, true);
  assert.deepStrictEqual(r.map(x => x.name), ['B', 'A', 'C']);
});
test('driverChoices_: 空・空白・null を除く', () => {
  const r = OB.driverChoices_(['', ' ', null, 'A'], '');
  assert.deepStrictEqual(r, [{ name: 'A', current: false }]);
});

// ── vehicleOrderIds_（レーンの表示順 vehicleId 配列）──
test('vehicleOrderIds_: vehicleId を順に抜き、空は除く', () => {
  const r = OB.vehicleOrderIds_([{ vehicleId: '車A' }, { vehicleId: '' }, { vehicleId: ' 車B ' }, {}]);
  assert.deepStrictEqual(r, ['車A', '車B']);
});
test('vehicleOrderIds_: 空配列・null は []', () => {
  assert.deepStrictEqual(OB.vehicleOrderIds_(null), []);
  assert.deepStrictEqual(OB.vehicleOrderIds_([]), []);
});

// ── anchorAfterItem_ / chainAnchors_（押し出し式アンカー）──
test('anchorAfterItem_: 先頭は head、以降は直前の種類/参照', () => {
  assert.deepStrictEqual(OB.anchorAfterItem_(null), { type: 'head', ref: '', sub: 1 });
  assert.deepStrictEqual(OB.anchorAfterItem_({ kind: 'leg', ref: 'L1' }, 2), { type: 'leg', ref: 'L1', sub: 2 });
});
test('chainAnchors_: 先頭=head、次は直前タスクの後ろ', () => {
  const r = OB.chainAnchors_([
    { key: 'leg:1', kind: 'leg', ref: 'L1' },
    { key: 'move:9', kind: 'move', ref: 'M9' }
  ]);
  assert.deepStrictEqual(r[0].anchor, { type: 'head', ref: '', sub: 1 });
  assert.deepStrictEqual(r[1].anchor, { type: 'leg', ref: 'L1', sub: 1 });
  assert.strictEqual(r[1].key, 'move:9');
});

// ── applyRowAnchor_（行にアンカー/持ち主/seq を当て込む・元は壊さない）──
test('applyRowAnchor_: アンカー・持ち主・seq を当て込み、元行は不変', () => {
  const row = { legId: 'L1', driver: '旧', memo: 'm' };
  const out = OB.applyRowAnchor_(row, { type: 'leg', ref: 'L0', sub: 3 }, '新運転者', 'driver', 5);
  assert.strictEqual(out.anchorType, 'leg');
  assert.strictEqual(out.anchorRef, 'L0');
  assert.strictEqual(out.anchorSub, 3);
  assert.strictEqual(out.source, 'manual');
  assert.strictEqual(out.driver, '新運転者');
  assert.strictEqual(out.seq, 5);
  assert.strictEqual(out.memo, 'm');
  assert.strictEqual(row.driver, '旧', '元行を壊していない');
  assert.ok(!('anchorType' in row), '元行に副作用がない');
});
test('applyRowAnchor_: owner 空・seq null は上書きしない', () => {
  const out = OB.applyRowAnchor_({ driver: '据置' }, { type: 'head', ref: '', sub: 1 }, '', 'driver', null);
  assert.strictEqual(out.driver, '据置');
  assert.ok(!('seq' in out));
});

// ── buildBatchPayload_（下書き→saveOperatorBatch payload 翻訳）──
function realFixture() {
  return {
    vehicles: [{ vehicleId: '車A', driver: 'ドライバーA' }],
    crew: [{ uid: 'U1', propertyName: 'A01', cleaner: '清掃員X' }],
    route: [{ vehicleId: '車A', slot: 'AM', stopSeq: 1, propertyName: 'A01' }],
    movements: [{ moveId: 'MV1', vehicleOrDriver: 'ドライバーA', kind: 'リネン積込', status: '', source: 'auto' }],
    legs: [{ legId: 'L1', cleaner: '清掃員X', fromPlace: 'A01', toPlace: 'A02', driver: 'ドライバーA', seq: 1, status: '' }]
  };
}
test('buildBatchPayload_: 下書きの列をアンカー・持ち主・seq に翻訳', () => {
  const real = realFixture();
  const draft = {
    order: ['車A'],
    columns: { '車A': ['move:MV1', 'leg:L1'] },
    items: {
      'move:MV1': { key: 'move:MV1', kind: 'move', ref: 'MV1' },
      'leg:L1':   { key: 'leg:L1',   kind: 'leg',  ref: 'L1' }
    }
  };
  const baseline = { columns: { '車A': ['move:MV1', 'leg:L1'] } };
  const p = OB.buildBatchPayload_(draft, baseline, real, []);
  assert.ok(p.taskLink, 'taskLink がある');
  assert.strictEqual(p.taskLink.movements.length, 1);
  assert.strictEqual(p.legs.length, 1);
  // move は先頭 head、leg はその後ろ（move の後ろ）＝seq1
  assert.strictEqual(p.taskLink.movements[0].anchorType, 'head');
  assert.strictEqual(p.taskLink.movements[0].vehicleOrDriver, 'ドライバーA');
  assert.strictEqual(p.legs[0].anchorType, 'move');
  assert.strictEqual(p.legs[0].seq, 1);
  assert.strictEqual(p.legs[0].driver, 'ドライバーA');
});
test('buildBatchPayload_: baseline にあって下書きに無い行は削除（配列から除く）', () => {
  const real = realFixture();
  const draft = { order: ['車A'], columns: { '車A': ['move:MV1'] }, items: { 'move:MV1': { key: 'move:MV1', kind: 'move', ref: 'MV1' } } };
  const baseline = { columns: { '車A': ['move:MV1', 'leg:L1'] } };
  const p = OB.buildBatchPayload_(draft, baseline, real, []);
  assert.strictEqual(p.legs.length, 0, 'L1 は下書きから消えたので削除される');
});
test('buildBatchPayload_: driverChanges があれば列の持ち主を差し替え、payload に載せる', () => {
  const real = realFixture();
  const draft = { order: ['車A'], columns: { '車A': ['leg:L1'] }, items: { 'leg:L1': { key: 'leg:L1', kind: 'leg', ref: 'L1' } } };
  const baseline = { columns: { '車A': ['leg:L1'] } };
  const p = OB.buildBatchPayload_(draft, baseline, real, [{ vehicleId: '車A', driver: '新運転者' }]);
  assert.strictEqual(p.legs[0].driver, '新運転者');
  assert.deepStrictEqual(p.driverChanges, [{ vehicleId: '車A', driver: '新運転者' }]);
});
test('buildBatchPayload_: 新規候補（cand:）は新しいレッグ行として足す（legId 空）', () => {
  const real = realFixture();
  const draft = {
    order: ['車A'],
    columns: { '車A': ['cand:c1'] },
    items: { 'cand:c1': { key: 'cand:c1', kind: 'leg', ref: '', cleaner: '清掃員Z', fromPlace: 'B1', toPlace: 'B2', waiting: true } }
  };
  const baseline = { columns: {} };
  const p = OB.buildBatchPayload_(draft, baseline, real, []);
  const added = p.legs.filter(l => l.legId === '' && l.cleaner === '清掃員Z');
  assert.strictEqual(added.length, 1);
  assert.strictEqual(added[0].dependsOn, 'auto', 'waiting は dependsOn=auto');
  assert.strictEqual(added[0].source, 'manual');
});

// ── init（依存注入：保持と正規化）──
test('init: mount/getIdToken/apiBase を保持し getDeps_ で返す', () => {
  const el = { id: 'timeline' };
  const d = OB.init({ mount: el, getIdToken: function () { return 'TOK'; }, apiBase: 'https://x/exec' });
  assert.strictEqual(d.mount, el);
  assert.strictEqual(typeof d.getIdToken, 'function');
  assert.strictEqual(d.getIdToken(), 'TOK');
  assert.strictEqual(d.apiBase, 'https://x/exec');
  assert.strictEqual(OB.getDeps_().apiBase, 'https://x/exec');
});
test('init: 不正・欠損は安全な既定（null / 空文字）に正規化', () => {
  const d = OB.init({});
  assert.strictEqual(d.mount, null);
  assert.strictEqual(d.getIdToken, null);
  assert.strictEqual(d.apiBase, '');
  OB.init({ getIdToken: 'not-a-fn' });
  assert.strictEqual(OB.getDeps_().getIdToken, null, '関数でなければ null');
});

console.log('\n' + passed + ' tests passed.');
