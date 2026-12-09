'use strict';

/**
 * operator.html の純関数テスト（実 API 接続のアダプタ層）。
 * operator.html はインライン <script> で IIFE を実行するが、boot() は
 * typeof document !== 'undefined' のときだけ走るので、Node では boot せず
 * module.exports だけが取れる。ここではその純関数を実 API 形のデータで確かめる。
 *
 * 対象（DispatchHub src/OperatorBoard.js / TaskLink.js と形を合わせる）：
 *  - buildRequestBody_      : idToken を毎回付ける／URL は含めない
 *  - buildDerivedCandidates_: ボードからドライバー/清掃員候補を導出（当面の暫定）
 *  - candidatesFromApi_     : getOperatorCandidates の応答を候補3種に正規化
 *  - deriveAttention_       : 未割当・リネン指示済みを要対応に（当番の考え方は廃止）
 *  - boardFromReal_         : getOperatorBoard+候補 → 描画モデル（車×slot で停車をまとめる）
 *  - applyStopEdit_         : 停車の状態/メモを route に当て込む（総入れ替え保存用）
 *  - upsertMovement_        : 物件なし動きの追加/編集
 *  - findGeoProp_           : getPropertyGeo の props を物件名で引く
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// インライン <script>（src 無し）を取り出して module.exports を得る
const html = fs.readFileSync(path.join(__dirname, '..', 'operator.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
// Node グローバル（Promise/Date/JSON）はそのまま使える。document/window/liff/fetch は未定義でよい（guard 済み）。
new Function('module', m[1])(mod);
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// 実 API 形の getOperatorBoard サンプル（src/OperatorBoard.js の返り値の形）
function sampleReal() {
  return {
    ok: true,
    date: '2026-12-08',
    updatedAt: 'TOK-1',
    vehicles: [
      { vehicleId: '車A', slot: 'AM', driver: 'ドライバーA', passengers: ['清掃員W'] },
      { vehicleId: '車B', slot: 'AM', driver: 'ドライバーB', passengers: [] },
      { vehicleId: '車A', slot: 'PM', driver: 'ドライバーA', passengers: [] }
    ],
    crew: [{ uid: 'U1', propertyName: 'A01', cleaner: '清掃員X', role: 'LEAD', cleanerOrder: 1 }],
    route: [
      { vehicleId: '車A', slot: 'AM', stopSeq: 2, cleaner: '清掃員Y', uid: 'U2', propertyName: 'A02', isLinenCutoff: false, manualOverride: false, status: '', memo: '' },
      { vehicleId: '車A', slot: 'AM', stopSeq: 1, cleaner: '清掃員X', uid: 'U1', propertyName: 'A01', isLinenCutoff: true,  manualOverride: true,  status: '移動中', memo: 'ここに15個' },
      { vehicleId: '車B', slot: 'AM', stopSeq: 1, cleaner: '',        uid: 'U4', propertyName: 'B02', isLinenCutoff: false, manualOverride: false, status: '', memo: '' }
    ],
    movements: [
      { vehicleOrDriver: 'ドライバーA', kind: 'リネン積込', propertyCode: 'A01', status: '完了', memo: '', orderedBy: 'P', orderedAt: 't1', doneAt: 't2' }
    ],
    linenTasks: [
      { propertyCode: 'A01', status: '指示済み', assignedDriver: 'ドライバーA' },
      { propertyCode: 'Z99', status: '搬入済み', assignedDriver: 'ドライバーB' }
    ],
    loadByVehicle: { '車A': [{ propertyCode: 'A01' }] }
  };
}

console.log('\nbuildRequestBody_');
test('idToken を毎回付ける／action は保つ／URL は含めない', function () {
  var body = A.buildRequestBody_({ action: 'getOperatorBoard', date: '2026-12-08' }, 'TOKEN-X');
  assert.strictEqual(body.idToken, 'TOKEN-X');
  assert.strictEqual(body.action, 'getOperatorBoard');
  assert.strictEqual(body.date, '2026-12-08');
  var keys = Object.keys(body).join(',');
  assert.ok(keys.indexOf('href') < 0 && keys.indexOf('location') < 0, 'URL 由来のキーは無いこと');
});
test('idToken は後勝ちで必ず上書きされる', function () {
  var body = A.buildRequestBody_({ action: 'x', idToken: 'OLD' }, 'NEW');
  assert.strictEqual(body.idToken, 'NEW');
});

console.log('\nbuildDerivedCandidates_');
test('ドライバー=車の運転者、清掃員=crew/route から重複なしで導出', function () {
  var c = A.buildDerivedCandidates_(sampleReal());
  assert.deepStrictEqual(c.driverCandidates, ['ドライバーA', 'ドライバーB']);
  assert.deepStrictEqual(c.helperCandidates, ['清掃員X', '清掃員Y']);
  assert.ok(c.operatorCandidates.indexOf('ドライバーA') >= 0 && c.operatorCandidates.indexOf('清掃員X') >= 0);
});
test('空・null でも落ちない', function () {
  var c = A.buildDerivedCandidates_(null);
  assert.deepStrictEqual(c.driverCandidates, []);
});

console.log('\ncandidatesFromApi_');
test('契約の candidates[] → 候補3種（canDrive/canCleanHelp/canOperate）', function () {
  var c = A.candidatesFromApi_({ ok: true, candidates: [
    { name: 'D1', canDrive: true,  canCleanHelp: false, canOperate: false },
    { name: 'H1', canDrive: false, canCleanHelp: true,  canOperate: false },
    { name: 'O1', canDrive: false, canCleanHelp: false, canOperate: true  },
    { name: 'M1', canDrive: true,  canCleanHelp: true,  canOperate: true  }
  ]});
  assert.deepStrictEqual(c.driverCandidates, ['D1', 'M1']);
  assert.deepStrictEqual(c.helperCandidates, ['H1', 'M1']);
  assert.deepStrictEqual(c.operatorCandidates, ['O1', 'M1']);
});
test('staff の能力フラグ → 候補3種', function () {
  var c = A.candidatesFromApi_({ ok: true, staff: [
    { name: 'D', canDrive: true },
    { name: 'H', canCleanHelp: true },
    { name: 'O', canOperate: true }
  ]});
  assert.deepStrictEqual(c.driverCandidates, ['D']);
  assert.deepStrictEqual(c.helperCandidates, ['H']);
  assert.deepStrictEqual(c.operatorCandidates, ['O']);
});
test('drivers/helpers/operators の配列形も受ける', function () {
  var c = A.candidatesFromApi_({ ok: true, drivers: ['a'], helpers: ['b'], operators: ['c'] });
  assert.deepStrictEqual(c, { driverCandidates: ['a'], helperCandidates: ['b'], operatorCandidates: ['c'] });
});
test('ok:false や未知の形は null（導出にフォールバック）', function () {
  assert.strictEqual(A.candidatesFromApi_({ ok: false }), null);
  assert.strictEqual(A.candidatesFromApi_({ ok: true }), null);
  assert.strictEqual(A.candidatesFromApi_(null), null);
});

console.log('\nderiveAttention_');
test('未割当・リネン指示済みが出る／搬入済みは出ない（当番は廃止で出さない）', function () {
  var items = A.deriveAttention_(sampleReal());
  var ids = items.map(function (x) { return x.id; });
  assert.ok(ids.indexOf('onduty') < 0, '当番は廃止したので onduty は出さない');
  assert.ok(ids.some(function (id) { return id.indexOf('unassigned:') === 0; }), '未割当');
  assert.ok(ids.indexOf('linen:A01') >= 0, 'リネン指示済み');
  assert.ok(ids.indexOf('linen:Z99') < 0, '搬入済みは要対応に出さない');
});

console.log('\nboardFromReal_');
test('車×slot ごとに停車を StopSeq 順でまとめる', function () {
  var b = A.boardFromReal_(sampleReal());
  assert.strictEqual(b.vehicles.length, 3);           // 車A/AM・車B/AM・車A/PM
  var vA = b.vehicles[0];
  assert.strictEqual(vA.name, '車A');
  assert.strictEqual(vA.slot, 'AM');
  assert.deepStrictEqual(vA.stops.map(function (s) { return s.propName; }), ['A01', 'A02']); // seq 順
  assert.strictEqual(vA.stops[0].status, '移動中');
  assert.strictEqual(vA.stops[0].memo, 'ここに15個');
  assert.strictEqual(vA.stops[0].linen, true);
  assert.strictEqual(vA.stops[0].manual, true);
});
test('未割当の停車は unassigned=true', function () {
  var b = A.boardFromReal_(sampleReal());
  var vB = b.vehicles.filter(function (v) { return v.name === '車B'; })[0];
  assert.strictEqual(vB.stops[0].unassigned, true);
});
test('loadByVehicle が車の積載（搬入前）に入る', function () {
  var b = A.boardFromReal_(sampleReal());
  var vA = b.vehicles[0];
  assert.deepStrictEqual(vA.load, ['A01']);
});
test('movements に index が付く／operatorOnDuty は持たない（当番は廃止）', function () {
  var b = A.boardFromReal_(sampleReal());
  assert.strictEqual(b.movements[0].index, 0);
  assert.strictEqual(b.movements[0].kind, 'リネン積込');
  assert.ok(!('operatorOnDuty' in b), 'operatorOnDuty フィールドは持たない');
  assert.strictEqual(b.updatedAt, 'TOK-1');
});

console.log('\napplyStopEdit_');
test('一致する停車だけ状態/メモを変え manualOverride を立てる', function () {
  var route = sampleReal().route;
  var out = A.applyStopEdit_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 2 }, '完了', 'done');
  var hit = out.filter(function (s) { return s.vehicleId === '車A' && s.stopSeq === 2; })[0];
  assert.strictEqual(hit.status, '完了');
  assert.strictEqual(hit.memo, 'done');
  assert.strictEqual(hit.manualOverride, true);
  // ほかの行は変わらない
  var other = out.filter(function (s) { return s.vehicleId === '車B'; })[0];
  assert.strictEqual(other.status, '');
});

test('メモに貼り付けた URL は trim されずそのまま保存される（item2）', function () {
  var url = 'https://example.com/a?b=1&c=2#x';
  var out = A.applyStopEdit_(sampleReal().route, { vehicleId: '車B', slot: 'AM', stopSeq: 1 }, '', '  ' + url + '  ');
  var hit = out.filter(function (s) { return s.vehicleId === '車B'; })[0];
  assert.strictEqual(hit.memo, '  ' + url + '  ');   // 前後の空白も含めてそのまま
});

console.log('\nreorderStops_（停車の並び替え：StopSeq を隣と入れ替え）');
test('down で車A/AM の A01↔A02 が入れ替わる（stopSeq を交換・順序が逆に）', function () {
  var route = sampleReal().route;   // 車A/AM: A01(seq1) → A02(seq2)
  var out = A.reorderStops_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 1 }, 'down');
  var b = A.boardFromReal_({ vehicles: sampleReal().vehicles, route: out });
  var vA = b.vehicles.filter(function (v) { return v.name === '車A' && v.slot === 'AM'; })[0];
  assert.deepStrictEqual(vA.stops.map(function (s) { return s.propName; }), ['A02', 'A01']);
});
test('up は down の逆（A02 を上へ）で同じ結果', function () {
  var route = sampleReal().route;
  var out = A.reorderStops_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 2 }, 'up');
  var b = A.boardFromReal_({ vehicles: sampleReal().vehicles, route: out });
  var vA = b.vehicles.filter(function (v) { return v.name === '車A' && v.slot === 'AM'; })[0];
  assert.deepStrictEqual(vA.stops.map(function (s) { return s.propName; }), ['A02', 'A01']);
});
test('動かした2件は manualOverride=true が立つ', function () {
  var out = A.reorderStops_(sampleReal().route, { vehicleId: '車A', slot: 'AM', stopSeq: 1 }, 'down');
  out.filter(function (s) { return s.vehicleId === '車A' && s.slot === 'AM'; })
     .forEach(function (s) { assert.strictEqual(s.manualOverride, true); });
});
test('端（先頭で up・末尾で down）は元の route をそのまま返す（参照が同じ＝変化なし）', function () {
  var route = sampleReal().route;
  assert.strictEqual(A.reorderStops_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 1 }, 'up'), route);
  assert.strictEqual(A.reorderStops_(route, { vehicleId: '車A', slot: 'AM', stopSeq: 2 }, 'down'), route);
});
test('別の車/slot の停車は巻き込まない', function () {
  var out = A.reorderStops_(sampleReal().route, { vehicleId: '車A', slot: 'AM', stopSeq: 1 }, 'down');
  var vb = out.filter(function (s) { return s.vehicleId === '車B'; })[0];
  assert.strictEqual(vb.stopSeq, 1);
  assert.strictEqual(vb.manualOverride, false);
});

// URL リンク化は共通モジュール linkify.js に移動（tests/test-linkify.js で検証）。

console.log('\nupsertMovement_');
test('index 無しは末尾に追加', function () {
  var mv = sampleReal().movements;
  var out = A.upsertMovement_(mv, { vehicleOrDriver: 'ドライバーB', kind: 'ガソリン', status: '指示済み', memo: '' });
  assert.strictEqual(out.length, mv.length + 1);
  assert.strictEqual(out[out.length - 1].kind, 'ガソリン');
  assert.strictEqual(out[out.length - 1].propertyCode, '');
});
test('index 指定は上書き（orderedBy/doneAt は保つ）', function () {
  var mv = sampleReal().movements;
  var out = A.upsertMovement_(mv, { index: 0, vehicleOrDriver: 'ドライバーA', kind: 'リネン積込', propCode: 'A01', status: '到着', memo: 'x' });
  assert.strictEqual(out.length, mv.length);
  assert.strictEqual(out[0].status, '到着');
  assert.strictEqual(out[0].orderedBy, 'P');   // 既存の記録を保つ
  assert.strictEqual(out[0].doneAt, 't2');
});
test('リネン回収＝物件は任意（指定すれば残る）', function () {
  var out = A.upsertMovement_([], { vehicleOrDriver: 'ドライバーA', kind: 'リネン回収', propCode: 'A02', status: '指示済み', memo: '' });
  assert.strictEqual(out[0].kind, 'リネン回収');
  assert.strictEqual(out[0].propertyCode, 'A02');   // 任意の物件は保持
});
test('駐車対応＝物件なし（propCode を入れても必ず空になる）', function () {
  var out = A.upsertMovement_([], { vehicleOrDriver: 'ドライバーA', kind: '駐車対応', propCode: 'A02', status: '指示済み', memo: 'パーキングで待機' });
  assert.strictEqual(out[0].kind, '駐車対応');
  assert.strictEqual(out[0].propertyCode, '');      // 物件は強制的に空
  assert.strictEqual(out[0].memo, 'パーキングで待機');  // メモは残る
});

console.log('\nfindGeoProp_');
test('完全一致 → 部分一致 → null', function () {
  var geo = [{ name: 'A01', address: 'x' }, { name: 'B01棟', address: 'y' }];
  assert.strictEqual(A.findGeoProp_(geo, 'A01', 'A01').address, 'x');
  assert.strictEqual(A.findGeoProp_(geo, 'B01', '').name, 'B01棟');  // 部分一致
  assert.strictEqual(A.findGeoProp_(geo, 'ZZZ', ''), null);
  assert.strictEqual(A.findGeoProp_([], 'A01', 'A01'), null);
});

console.log('\nMOVEMENT_KINDS は GAS の15種と一致');
test('15種・順序（リネン回収/駐車対応を業務終了の前に追加）', function () {
  assert.deepStrictEqual(A.MOVEMENT_KINDS, ['移動', '倉庫に戻る', '近くで待機', 'リネン積込', 'リネン搬入',
    '物を渡す', '買い物', 'ゴミ回収', 'コインランドリー', 'ガソリン', 'チェック', '鍵コード受け渡し',
    'リネン回収', '駐車対応', '業務終了']);
  // 新2種は '業務終了' の直前・この順
  var i = A.MOVEMENT_KINDS;
  assert.strictEqual(i[i.length - 1], '業務終了');
  assert.strictEqual(i[i.length - 2], '駐車対応');
  assert.strictEqual(i[i.length - 3], 'リネン回収');
  // 既存13種の相対順は不変
  assert.ok(i.indexOf('リネン搬入') < i.indexOf('リネン回収'));
});

// ── フェイク fetch で OperatorApi.getCandidates の本番経路を確かめる ──
// ── 当日用（O1〜O4）：割り当て・順番・レッグの純関数 ──────────────────
function sampleAsg() {
  return [
    { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1 },
    { propertyName: 'A02', uid: 'U2', staff: '清掃員Y', order: 1 },
    { propertyName: 'C01', uid: 'U5', staff: '清掃員Y', order: 2 },
    { propertyName: 'B02', uid: 'U4', staff: '',        order: 1 }
  ];
}

console.log('\nnormalizeAssignments_ / buildCleanerLanes_');
test('normalizeAssignments_：型をそろえ、物件も UID も無い行は捨てる', function () {
  var out = A.normalizeAssignments_([{ propertyName: ' A01 ', uid: 'U1', staff: ' 清掃員X ', order: '2' }, { propertyName: '', uid: '' }]);
  assert.strictEqual(out.length, 1);
  assert.deepStrictEqual(out[0], { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 2 });
});
test('buildCleanerLanes_：担当ごとに order 昇順、未割当は最後', function () {
  var lanes = A.buildCleanerLanes_(sampleAsg());
  assert.deepStrictEqual(lanes.map(function (l) { return l.staff; }), ['清掃員X', '清掃員Y', '']);
  var y = lanes[1];
  assert.deepStrictEqual(y.items.map(function (i) { return i.propertyName; }), ['A02', 'C01']);
});

console.log('\nboardFromReal_（当日フィールドを足す）');
test('assignments・cleanerLanes・cleanerCandidates・legs・トークンを surface する', function () {
  var real = {
    ok: true, date: '2026-12-09', updatedAt: 'T1',
    vehicles: [], route: [], movements: [], linenTasks: [],
    assignments: sampleAsg(), assignmentsUpdatedAt: 'A5',
    cleanerCandidates: [{ name: '清掃員X', canReport: true, active: true, canClean: true },
                        { name: '清掃員W', canReport: false, active: false, canClean: true }],
    legs: [{ legId: 'L1', cleaner: '清掃員Y', fromPlace: 'A02', toPlace: 'C01', driver: 'ドライバーA', seq: 1, status: '', memo: '', dependsOn: '', source: 'auto' }],
    legsUpdatedAt: 'G3'
  };
  var b = A.boardFromReal_(real);
  assert.strictEqual(b.assignmentsUpdatedAt, 'A5');
  assert.strictEqual(b.legsUpdatedAt, 'G3');
  assert.strictEqual(b.assignments.length, 4);
  assert.strictEqual(b.cleanerLanes.length, 3);
  assert.deepStrictEqual(b.cleanerCandidates.map(function (c) { return c.name; }), ['清掃員X', '清掃員W']);
  assert.strictEqual(b.cleanerCandidates[1].active, false);   // Active=FALSE は一覧に残すが印を付ける
  assert.strictEqual(b.legs.length, 1);
});
test('当日フィールドが無い応答でも落ちない（空配列・空トークン）', function () {
  var b = A.boardFromReal_({ ok: true, date: 'd', vehicles: [], route: [], movements: [], linenTasks: [] });
  assert.deepStrictEqual(b.assignments, []);
  assert.deepStrictEqual(b.legs, []);
  assert.strictEqual(b.assignmentsUpdatedAt, '');
  assert.strictEqual(b.legsUpdatedAt, '');
});

console.log('\napplyAssignmentStaff_ / reorderAssignmentInLane_ / applyLaneOrder_');
test('applyAssignmentStaff_：uid 一致の担当だけ変える（order は保つ・他は不変）', function () {
  var out = A.applyAssignmentStaff_(sampleAsg(), { uid: 'U2' }, '清掃員Z');
  var u2 = out.filter(function (a) { return a.uid === 'U2'; })[0];
  assert.strictEqual(u2.staff, '清掃員Z');
  assert.strictEqual(u2.order, 1);
  assert.strictEqual(out.filter(function (a) { return a.uid === 'U1'; })[0].staff, '清掃員X');
});
test('reorderAssignmentInLane_：清掃員Y の C01 を上へ → order が 1..N で振り直る', function () {
  var out = A.reorderAssignmentInLane_(sampleAsg(), '清掃員Y', { uid: 'U5' }, 'up');
  var y = out.filter(function (a) { return a.staff === '清掃員Y'; }).sort(function (a, b) { return a.order - b.order; });
  assert.deepStrictEqual(y.map(function (a) { return a.propertyName; }), ['C01', 'A02']);
  assert.deepStrictEqual(y.map(function (a) { return a.order; }), [1, 2]);
  // 他レーンは不変
  assert.strictEqual(out.filter(function (a) { return a.uid === 'U1'; })[0].order, 1);
});
test('reorderAssignmentInLane_：端（先頭で up）は元配列をそのまま返す', function () {
  var asg = sampleAsg();
  assert.strictEqual(A.reorderAssignmentInLane_(asg, '清掃員Y', { uid: 'U2' }, 'up'), asg);
});
test('applyLaneOrder_：ドラッグ順（uid 配列）で order を振り直す', function () {
  var out = A.applyLaneOrder_(sampleAsg(), '清掃員Y', ['U5', 'U2']);
  var y = out.filter(function (a) { return a.staff === '清掃員Y'; });
  assert.strictEqual(y.filter(function (a) { return a.uid === 'U5'; })[0].order, 1);
  assert.strictEqual(y.filter(function (a) { return a.uid === 'U2'; })[0].order, 2);
});

console.log('\nlegs：applyLegDriver_ / reorderLegInLane_');
function sampleLegs() {
  return [
    { legId: 'L1', cleaner: '清掃員Y', fromPlace: 'A02', toPlace: 'C01', driver: 'ドライバーA', seq: 1, status: '', memo: '', dependsOn: '', source: 'auto' },
    { legId: 'L2', cleaner: '清掃員Y', fromPlace: 'C01', toPlace: 'D01', driver: '',           seq: 2, status: '', memo: '', dependsOn: '', source: 'auto' },
    { legId: 'L9', cleaner: '清掃員X', fromPlace: '倉庫', toPlace: 'A01', driver: 'ドライバーB', seq: 1, status: '', memo: '直行', dependsOn: '', source: 'manual' }
  ];
}
test('applyLegDriver_：legId 一致のレッグだけドライバーを変える', function () {
  var out = A.applyLegDriver_(sampleLegs(), 'L2', 'ドライバーB');
  assert.strictEqual(out.filter(function (l) { return l.legId === 'L2'; })[0].driver, 'ドライバーB');
  assert.strictEqual(out.filter(function (l) { return l.legId === 'L1'; })[0].driver, 'ドライバーA');
});
test('reorderLegInLane_：清掃員Y 内で L2 を上へ → seq が 1..N で振り直る（X レーンは不変）', function () {
  var out = A.reorderLegInLane_(sampleLegs(), '清掃員Y', 'L2', 'up');
  var y = out.filter(function (l) { return l.cleaner === '清掃員Y'; }).sort(function (a, b) { return a.seq - b.seq; });
  assert.deepStrictEqual(y.map(function (l) { return l.legId; }), ['L2', 'L1']);
  assert.deepStrictEqual(y.map(function (l) { return l.seq; }), [1, 2]);
  assert.strictEqual(out.filter(function (l) { return l.legId === 'L9'; })[0].seq, 1);
});

console.log('\nbuildLegCandidatesFromAssignments_（契約 §3）/ mergeLegsForSave_');
test('清掃員ごとに連続対を auto 候補にし、既存 auto の legId/driver を引き継ぐ', function () {
  var asg = [
    { propertyName: 'A02', uid: 'U2', staff: '清掃員Y', order: 1 },
    { propertyName: 'C01', uid: 'U5', staff: '清掃員Y', order: 2 },
    { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1 }   // 1件だけ＝対なし
  ];
  var res = A.buildLegCandidatesFromAssignments_(asg, sampleLegs());
  assert.strictEqual(res.candidates.length, 1);                 // Y の A02→C01 のみ（X は1件で対なし）
  var c = res.candidates[0];
  assert.strictEqual(c.fromPlace, 'A02'); assert.strictEqual(c.toPlace, 'C01');
  assert.strictEqual(c.legId, 'L1');                            // 既存 auto を引き継ぐ
  assert.strictEqual(c.driver, 'ドライバーA');
  assert.strictEqual(c.source, 'auto');
  assert.deepStrictEqual(res.excludedManual.map(function (l) { return l.legId; }), ['L9']); // manual は除外
});
test('同じ場所への移動（A→A）は候補を作らない', function () {
  var asg = [
    { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1 },
    { propertyName: 'A01', uid: 'U1b', staff: '清掃員X', order: 2 }
  ];
  assert.deepStrictEqual(A.buildLegCandidatesFromAssignments_(asg, []).candidates, []);
});
test('mergeLegsForSave_：auto 候補＋残す manual を1つの配列にする', function () {
  var merged = A.mergeLegsForSave_(
    [{ legId: 'L1', cleaner: '清掃員Y', fromPlace: 'A02', toPlace: 'C01', seq: 1, source: 'auto' }],
    [{ legId: 'L9', cleaner: '清掃員X', fromPlace: '倉庫', toPlace: 'A01', seq: 1, source: 'manual' }]
  );
  assert.strictEqual(merged.length, 2);
  assert.deepStrictEqual(merged.map(function (l) { return l.source; }), ['auto', 'manual']);
});

// ── 車ごとの縦タイムライン（契約 2026-12-09）────────────────────────
function sampleTimelineReal() {
  return {
    ok: true, date: '2026-12-09',
    vehicles: [{ vehicleId: '車A', driver: 'ドライバーA' }, { vehicleId: '車B', driver: 'ドライバーB' }],
    route: [
      { vehicleId: '車A', slot: 'AM', stopSeq: 1, propertyName: 'A01', status: '移動中' },
      { vehicleId: '車A', slot: 'AM', stopSeq: 2, propertyName: 'A02', status: '' },
      { vehicleId: '車B', slot: 'AM', stopSeq: 1, propertyName: 'B01', status: '' }
    ],
    movements: [
      { moveId: 'M1', vehicleOrDriver: 'ドライバーA', kind: 'リネン搬入', propertyCode: 'A02', status: '',
        anchorType: 'stop', anchorRef: '車A|AM|2', anchorSub: 1, source: 'auto' },
      { moveId: 'M2', vehicleOrDriver: 'ドライバーB', kind: '倉庫に戻る', propertyCode: '', status: '移動中',
        anchorType: '', anchorRef: '', anchorSub: 0, source: 'manual' }   // アンカー空＝末尾
    ],
    legs: [
      { legId: 'L1', cleaner: '清掃員Y', fromPlace: 'A01', toPlace: 'A02', driver: 'ドライバーA', seq: 1,
        status: '', dependsOn: 'auto', source: 'auto', anchorType: 'stop', anchorRef: '車A|AM|1', anchorSub: 1 }
    ]
  };
}

console.log('\nclassifyMovementKind_ / buildVehicleTimeline_（併合）');
test('classifyMovementKind_：段階1の割り当て（保留は その他）', function () {
  assert.deepStrictEqual(A.classifyMovementKind_('リネン積込'), { taskType: '搬入', preface: '倉庫でリネンを取る' });
  assert.deepStrictEqual(A.classifyMovementKind_('チェック'), { taskType: '移動', preface: 'チェック' });
  assert.deepStrictEqual(A.classifyMovementKind_('ゴミ回収'), { taskType: '移動', preface: 'ごみ下ろし' });
  assert.deepStrictEqual(A.classifyMovementKind_('買い物'), { taskType: 'その他', preface: '' });
});
test('buildVehicleTimeline_：items はタスクだけ（停車は出さない）・停車順で並ぶ（新方式）', function () {
  var tl = A.buildVehicleTimeline_(sampleTimelineReal());
  assert.strictEqual(tl.length, 2);                       // 車A・車B
  var a = tl[0];
  assert.strictEqual(a.vehicleId, '車A');
  assert.strictEqual(a.driver, 'ドライバーA');
  // 停車（stop1/stop2）は内部アンカーにだけ使い、出力は L1（A01 の後）→ M1（A02 の後）の2タスク
  assert.deepStrictEqual(a.items.map(function (i) { return i.kind + ':' + i.ref; }), ['leg:L1', 'move:M1']);
  assert.ok(a.items.every(function (i) { return i.kind !== 'stop'; }), '停車は item に出さない');
  assert.strictEqual(a.items[0].preface, '待機');         // dependsOn → 待機
  assert.strictEqual(a.items[0].cleaner, '清掃員Y');      // 誰の移動か
  assert.strictEqual(a.items[0].fromPlace, 'A01');
  assert.strictEqual(a.items[0].toPlace, 'A02');
  assert.strictEqual(a.items[0].waiting, true);
  assert.strictEqual(a.items[1].cardText, '「A02」へリネンを搬入');
  assert.strictEqual(a.items[1].toPlace, 'A02');          // リネン搬入は物件へ
});
test('buildVehicleTimeline_：アンカー空の動きも停車を出さずタスクだけを末尾に', function () {
  var tl = A.buildVehicleTimeline_(sampleTimelineReal());
  var b = tl[1];                                          // 車B：M2（末尾）だけ（B01 は出さない）
  assert.deepStrictEqual(b.items.map(function (i) { return i.kind + ':' + i.ref; }), ['move:M2']);
});

console.log('\nbuildAddCandidates_（＋ここに追加の候補：移動／リネン搬入／倉庫に戻る）');
function sampleAddReal() {
  // 清掃員Y：A01→A02→A03（候補 2本）。A01 完了、A02/A03 未清掃。既存レッグ A01→A02（配置済み）。
  return {
    vehicles: [{ vehicleId: '車A', driver: 'ドライバーA' }],
    assignments: [
      { propertyName: 'A01', uid: 'U1', staff: '清掃員Y', order: 1 },
      { propertyName: 'A02', uid: 'U2', staff: '清掃員Y', order: 2 },
      { propertyName: 'A03', uid: 'U3', staff: '清掃員Y', order: 3 }
    ],
    route: [
      { vehicleId: '車A', slot: 'AM', stopSeq: 1, propertyName: 'A01', status: '完了' },
      { vehicleId: '車A', slot: 'AM', stopSeq: 2, propertyName: 'A02', status: '' },
      { vehicleId: '車A', slot: 'AM', stopSeq: 3, propertyName: 'A03', status: '' }
    ],
    legs: [{ legId: 'L1', cleaner: '清掃員Y', fromPlace: 'A01', toPlace: 'A02', driver: 'ドライバーA', source: 'auto' }],
    movements: [{ moveId: 'M1', kind: 'リネン搬入', propertyCode: 'A02' }]   // A02 は搬入配置済み
  };
}
test('move 候補：未配置の移動だけ（配置済み A01→A02 は除外、A02→A03 が残る）・1件目は含めない', function () {
  var c = A.buildAddCandidates_(sampleAddReal());
  assert.deepStrictEqual(c.move.map(function (m) { return m.fromPlace + '→' + m.toPlace; }), ['A02→A03']);
});
test('linen 候補：未清掃かつ未配置の物件だけ（A01=完了・A02=搬入済みを除外、A03 が残る）', function () {
  var c = A.buildAddCandidates_(sampleAddReal());
  assert.deepStrictEqual(c.linen.map(function (x) { return x.propertyCode; }), ['A03']);
});
test('linen 候補：finishedSet を渡すとそれで未清掃を判定する', function () {
  var real = sampleAddReal();
  real.route.forEach(function (s) { s.status = ''; });   // 停車 status では全部未清掃
  var c = A.buildAddCandidates_(real, { A03: true });     // A03 を完了として渡す
  assert.deepStrictEqual(c.linen.map(function (x) { return x.propertyCode; }), ['A01']); // A02=搬入済み・A03=完了で除外
});
test('warehouseReturn：理由5択を返す', function () {
  assert.deepStrictEqual(A.buildAddCandidates_(sampleAddReal()).warehouseReturn.reasons, A.WAREHOUSE_RETURN_REASONS);
});

console.log('\n軽①：ドライバー未定の車にはタスクを足させない（canAddTask_）');
test('ドライバー未定は不可＋警告、決まっていれば可', function () {
  var ng = A.canAddTask_({ vehicleId: '車C', driver: '' });
  assert.strictEqual(ng.ok, false);
  assert.ok(/ドライバー/.test(ng.message));
  assert.strictEqual(A.canAddTask_({ vehicleId: '車A', driver: 'ドライバーA' }).ok, true);
  assert.strictEqual(A.canAddTask_({ vehicleId: '車C', driver: '  ' }).ok, false);   // 空白のみも未定
  assert.strictEqual(A.canAddTask_({ vehicleId: '車C' }).ok, false);                  // driver 無し
});

console.log('\n＋ここに追加：押した位置の後ろへアンカー（契約 §5・候補→保存）');
test('anchorAfterItem_：直前タスクの後ろ（head／kind:ref, sub:1）', function () {
  assert.deepStrictEqual(A.anchorAfterItem_(null), { type: 'head', ref: '', sub: 1 });
  assert.deepStrictEqual(A.anchorAfterItem_({ kind: 'leg', ref: 'L1' }), { type: 'leg', ref: 'L1', sub: 1 });
});
test('移動候補：押した位置（M1 の後ろ）のアンカーで leg を作る（末尾固定ではない）・待機は自動', function () {
  var anchor = A.anchorAfterItem_({ kind: 'move', ref: 'M1' });
  var legs = A.buildMoveTaskLegs_([], { cleaner: '清掃員Y', fromPlace: 'A02', toPlace: 'C01', driver: 'D', wait: true }, anchor);
  var added = legs[legs.length - 1];
  assert.strictEqual(added.anchorType, 'move');
  assert.strictEqual(added.anchorRef, 'M1');
  assert.strictEqual(added.cleaner, '清掃員Y');
  assert.strictEqual(added.fromPlace, 'A02');
  assert.strictEqual(added.toPlace, 'C01');
  assert.ok(added.dependsOn);             // 待機自動
  assert.strictEqual(added.source, 'manual');
});
test('リネン候補：押した位置（L1 の後ろ）のアンカーで リネン搬入 の movement を作る', function () {
  var anchor = A.anchorAfterItem_({ kind: 'leg', ref: 'L1' });
  var mv = A.buildSupplyTaskMovements_([], { propertyCode: 'A03', vehicleOrDriver: 'D' }, anchor);
  var added = mv[mv.length - 1];
  assert.strictEqual(added.kind, 'リネン搬入');
  assert.strictEqual(added.propertyCode, 'A03');
  assert.strictEqual(added.anchorType, 'leg');
  assert.strictEqual(added.anchorRef, 'L1');
});
test('倉庫に戻る候補：押した位置（先頭 head）のアンカーで 理由つき movement を作る', function () {
  var mv = A.buildWarehouseReturnMovements_([], { returnReason: 'ごみがいっぱい', vehicleOrDriver: 'D' }, A.anchorAfterItem_(null));
  assert.strictEqual(mv[0].kind, '倉庫に戻る');
  assert.strictEqual(mv[0].returnReason, 'ごみがいっぱい');
  assert.strictEqual(mv[0].anchorType, 'head');
});

console.log('\nドラッグ並べ替え・別の車へ：保存は契約どおりアンカー＋持ち主（▲▼ は使わない）');
test('同じ列：ドロップ位置の直前タスクへアンカー、担当は変えない', function () {
  var items = [{ key: 'leg:L1', kind: 'leg', ref: 'L1' }, { key: 'move:M1', kind: 'move', ref: 'M1' }, { key: 'leg:L2', kind: 'leg', ref: 'L2' }];
  var anchor = A.anchorForInsert_(items, 1, 'leg:L2');   // L2 を位置1（L1 の後ろ）へ
  assert.deepStrictEqual(anchor, { type: 'leg', ref: 'L1', sub: 1 });
  var legs = A.applyLegAnchor_([{ legId: 'L2', driver: 'DA', source: 'auto' }], 'L2', anchor, null);
  assert.strictEqual(legs[0].anchorRef, 'L1');
  assert.strictEqual(legs[0].driver, 'DA');       // 同じ列は担当そのまま
  assert.strictEqual(legs[0].source, 'manual');
});
test('別の車へ：持ち主（driver／vehicleOrDriver）を相手に変え、落とした位置へアンカー', function () {
  var legs = A.applyLegAnchor_([{ legId: 'L1', driver: 'DA' }], 'L1', A.anchorForInsert_([], 0, 'leg:L1'), 'DB');
  assert.strictEqual(legs[0].driver, 'DB');
  assert.strictEqual(legs[0].anchorType, 'head');
  var mv = A.applyMoveAnchor_([{ moveId: 'M1', vehicleOrDriver: 'DA' }], 'M1', { type: 'move', ref: 'M9', sub: 1 }, 'DB');
  assert.strictEqual(mv[0].vehicleOrDriver, 'DB');
  assert.strictEqual(mv[0].anchorRef, 'M9');
});

console.log('\nドラッグ並べ替え＝押し出し式（入れ替えではない。reorderList_ / chainAnchors_）');
test('reorderList_：抜いて差し込む（2つの入れ替えにしない）', function () {
  var items = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  assert.deepStrictEqual(A.reorderList_(items, 'a', 2).map(function (i) { return i.key; }), ['b', 'c', 'a']); // 先頭→末尾
  assert.deepStrictEqual(A.reorderList_(items, 'c', 0).map(function (i) { return i.key; }), ['c', 'a', 'b']); // 末尾→先頭
  assert.deepStrictEqual(A.reorderList_(items, 'a', 1).map(function (i) { return i.key; }), ['b', 'a', 'c']); // 中間へ（間は1つずれる）
  assert.deepStrictEqual(A.reorderList_(items, 'b', 1).map(function (i) { return i.key; }), ['a', 'b', 'c']); // 同じ位置＝変化なし
  assert.deepStrictEqual(A.reorderList_(items, 'b', -1).map(function (i) { return i.key; }), ['a', 'c']);     // 抜くだけ（別列へ移動時の元列）
});
test('chainAnchors_：先頭=head、以降は直前タスクの後ろ（チェーン）', function () {
  var ch = A.chainAnchors_([{ key: 'leg:L1', kind: 'leg', ref: 'L1' }, { key: 'move:M1', kind: 'move', ref: 'M1' }]);
  assert.deepStrictEqual(ch[0].anchor, { type: 'head', ref: '', sub: 1 });
  assert.deepStrictEqual(ch[1].anchor, { type: 'leg', ref: 'L1', sub: 1 });
});

// 3件のタスク（チェーン）を、reorderList_→chainAnchors_→併合 で並べ替えると押し出しになる（4ケース）
function dragReorderOrder(startLegs, movedKey, targetIndex) {
  function realOf(lg) { return { vehicles: [{ vehicleId: '車A', driver: 'D' }],
    route: [{ vehicleId: '車A', slot: 'AM', stopSeq: 1, propertyName: 'X' }], movements: [], legs: lg, assignments: [] }; }
  var items = A.buildVehicleTimeline_(realOf(startLegs))[0].items;
  var moved = items.filter(function (i) { return i.key === movedKey; })[0];
  var chain = A.chainAnchors_(A.reorderList_(items, movedKey, targetIndex, { key: moved.key, kind: moved.kind, ref: moved.ref }));
  var map = {}; chain.forEach(function (e) { map[e.ref] = e.anchor; });
  var nl = startLegs.map(function (l) { var a = map[l.legId]; if (!a) return l;
    var c = Object.assign({}, l); c.anchorType = a.type; c.anchorRef = a.ref; c.anchorSub = a.sub; return c; });
  return A.buildVehicleTimeline_(realOf(nl))[0].items.map(function (i) { return i.ref; }).join(',');
}
test('ドラッグ並べ替え（チェーン）：先頭→末尾・末尾→先頭・中間→中間・同位置＝押し出し式になる', function () {
  var legs = [
    { legId: 'L1', cleaner: 'C', fromPlace: 'A', toPlace: 'B', driver: 'D', status: '', source: 'manual', anchorType: 'head', anchorRef: '', anchorSub: 1 },
    { legId: 'L2', cleaner: 'C', fromPlace: 'B', toPlace: 'C', driver: 'D', status: '', source: 'manual', anchorType: 'leg', anchorRef: 'L1', anchorSub: 1 },
    { legId: 'L3', cleaner: 'C', fromPlace: 'C', toPlace: 'E', driver: 'D', status: '', source: 'manual', anchorType: 'leg', anchorRef: 'L2', anchorSub: 1 }
  ];
  assert.strictEqual(dragReorderOrder(legs, 'leg:L1', 2), 'L2,L3,L1');  // 先頭→末尾
  assert.strictEqual(dragReorderOrder(legs, 'leg:L3', 0), 'L3,L1,L2');  // 末尾→先頭
  assert.strictEqual(dragReorderOrder(legs, 'leg:L1', 1), 'L2,L1,L3');  // 中間→中間（間が1つずれる）
  assert.strictEqual(dragReorderOrder(legs, 'leg:L2', 1), 'L1,L2,L3');  // 同じ位置＝変化なし
});
test('computeReorderSave_：画面の状態だけを入力に、保存用の movements/legs を返す純関数（GAS 非依存）', function () {
  var items = [{ key: 'leg:L1', kind: 'leg', ref: 'L1' }, { key: 'leg:L2', kind: 'leg', ref: 'L2' }, { key: 'leg:L3', kind: 'leg', ref: 'L3' }];
  var legsIn = [
    { legId: 'L1', anchorType: 'head', anchorRef: '', anchorSub: 1, source: 'manual' },
    { legId: 'L2', anchorType: 'leg', anchorRef: 'L1', anchorSub: 1, source: 'manual' },
    { legId: 'L3', anchorType: 'leg', anchorRef: 'L2', anchorSub: 1, source: 'manual' }
  ];
  // L1 を末尾へ：L2→head、L3→leg:L2、L1→leg:L3 に変わる（押し出し）
  var r = A.computeReorderSave_({ moved: { key: 'leg:L1', kind: 'leg', ref: 'L1' }, targetItems: items, position: 2, movements: [], legs: legsIn });
  assert.strictEqual(r.legsChanged, true);
  assert.strictEqual(r.movesChanged, false);
  var by = {}; r.legs.forEach(function (l) { by[l.legId] = l; });
  assert.deepStrictEqual([by.L2.anchorType, by.L2.anchorRef], ['head', '']);
  assert.deepStrictEqual([by.L3.anchorType, by.L3.anchorRef], ['leg', 'L2']);
  assert.deepStrictEqual([by.L1.anchorType, by.L1.anchorRef], ['leg', 'L3']);
});
test('computeReorderSave_：同じ位置なら変化なし（保存しない）', function () {
  var items = [{ key: 'leg:L1', kind: 'leg', ref: 'L1' }, { key: 'leg:L2', kind: 'leg', ref: 'L2' }];
  var legsIn = [{ legId: 'L1', anchorType: 'head', anchorRef: '', anchorSub: 1 }, { legId: 'L2', anchorType: 'leg', anchorRef: 'L1', anchorSub: 1 }];
  var r = A.computeReorderSave_({ moved: { key: 'leg:L2', kind: 'leg', ref: 'L2' }, targetItems: items, position: 1, movements: [], legs: legsIn });
  assert.strictEqual(r.legsChanged, false);
  assert.strictEqual(r.movesChanged, false);
});

console.log('\nアンカー計算（reorderAnchor_ / anchorForInsert_）');
test('anchorForInsert_：先頭は head、途中は直前アイテムの後', function () {
  var items = [{ key: 'stop:s1', kind: 'stop', ref: 's1' }, { key: 'move:m1', kind: 'move', ref: 'm1' }];
  assert.deepStrictEqual(A.anchorForInsert_(items, 0, null), { type: 'head', ref: '', sub: 1 });
  assert.deepStrictEqual(A.anchorForInsert_(items, 1, null), { type: 'stop', ref: 's1', sub: 1 });
  assert.deepStrictEqual(A.anchorForInsert_(items, 2, null), { type: 'move', ref: 'm1', sub: 1 });
});
test('anchorForInsert_：移動中アイテムは数えない（除外）', function () {
  var items = [{ key: 'stop:s1', kind: 'stop', ref: 's1' }, { key: 'move:m1', kind: 'move', ref: 'm1' }];
  // m1 を 0 に入れる＝先頭 → s1 を除外しないと… movedKey を除外して prev を見る
  assert.deepStrictEqual(A.anchorForInsert_(items, 1, 'move:m1'), { type: 'stop', ref: 's1', sub: 1 });
});
test('reorderAnchor_：上へ／下へ／端は null', function () {
  var items = [{ key: 'a', kind: 'stop', ref: 'a' }, { key: 'b', kind: 'move', ref: 'b' }, { key: 'c', kind: 'move', ref: 'c' }];
  assert.deepStrictEqual(A.reorderAnchor_(items, 'c', 'up'), { type: 'stop', ref: 'a', sub: 1 });  // c を上へ→a の後
  assert.deepStrictEqual(A.reorderAnchor_(items, 'a', 'down'), { type: 'move', ref: 'b', sub: 1 }); // a を下へ→b の後
  assert.strictEqual(A.reorderAnchor_(items, 'a', 'up'), null);   // 先頭で up
  assert.strictEqual(A.reorderAnchor_(items, 'c', 'down'), null); // 末尾で down
});

console.log('\n保存ペイロード（applyMoveAnchor_ / applyLegAnchor_ / add / init）');
test('applyMoveAnchor_：ref 一致の動きにアンカー・持ち主を当て source=manual', function () {
  var mv = [{ moveId: 'M1', vehicleOrDriver: 'ドライバーA', kind: 'リネン搬入', source: 'auto' }];
  var out = A.applyMoveAnchor_(mv, 'M1', { type: 'stop', ref: '車B|AM|1', sub: 2 }, 'ドライバーB');
  assert.strictEqual(out[0].anchorType, 'stop');
  assert.strictEqual(out[0].anchorRef, '車B|AM|1');
  assert.strictEqual(out[0].anchorSub, 2);
  assert.strictEqual(out[0].vehicleOrDriver, 'ドライバーB');   // 別の車へ＝持ち主変更
  assert.strictEqual(out[0].source, 'manual');
});
test('applyLegAnchor_：ref 一致のレッグにアンカー・担当を当て source=manual（null は据え置き）', function () {
  var legs = [{ legId: 'L1', driver: 'ドライバーA', source: 'auto' }];
  var out = A.applyLegAnchor_(legs, 'L1', { type: 'head', ref: '', sub: 1 }, null);
  assert.strictEqual(out[0].anchorType, 'head');
  assert.strictEqual(out[0].driver, 'ドライバーA');            // null は変えない（同じ列の並べ替え）
  assert.strictEqual(out[0].source, 'manual');
});
test('buildSupplyTaskMovements_：前置き（倉庫・チェック・ごみ）→ 搬入の順で sub が増える', function () {
  var out = A.buildSupplyTaskMovements_([], { propertyCode: 'A01', vehicleOrDriver: 'ドライバーA',
    linenFromDepot: true, prefaceCheck: true, prefaceTrash: true }, { type: 'stop', ref: '車A|AM|1', sub: 1 });
  assert.deepStrictEqual(out.map(function (m) { return m.kind; }), ['リネン積込', 'チェック', 'ゴミ回収', 'リネン搬入']);
  assert.deepStrictEqual(out.map(function (m) { return m.anchorSub; }), [1, 2, 3, 4]);
  out.forEach(function (m) { assert.strictEqual(m.anchorRef, '車A|AM|1'); assert.strictEqual(m.source, 'manual'); });
});
test('buildMoveTaskLegs_：待機は dependsOn を付ける／待機なしは空', function () {
  var withWait = A.buildMoveTaskLegs_([], { cleaner: '清掃員Y', fromPlace: 'A02', toPlace: 'C01', driver: 'D', wait: true }, { type: 'head', ref: '', sub: 1 });
  assert.ok(withWait[0].dependsOn);
  assert.strictEqual(withWait[0].source, 'manual');
  var noWait = A.buildMoveTaskLegs_([], { cleaner: '清掃員Y', fromPlace: 'A02', toPlace: 'C01', driver: 'D', wait: false }, { type: 'head', ref: '', sub: 1 });
  assert.strictEqual(noWait[0].dependsOn, '');
});
test('applyInitAnchors_：ref 一致の行にアンカーを当て、source は保つ', function () {
  var rows = [{ moveId: 'M1', source: 'auto' }, { moveId: 'M2', source: 'manual' }];
  var init = [{ vehicleId: '車A', items: [{ kind: 'move', ref: 'M1', anchor: { type: 'stop', ref: 'S1', sub: 1 } }] }];
  var out = A.applyInitAnchors_(rows, init, 'move', 'moveId');
  assert.strictEqual(out[0].anchorType, 'stop');
  assert.strictEqual(out[0].source, 'auto');       // source は変えない
  assert.strictEqual(out[1].anchorType, undefined); // 初期値に無い行は触らない
});

console.log('\n倉庫に戻る（理由つき・契約 2026-12-09）');
test('理由は5択（その他を含む）', function () {
  assert.deepStrictEqual(A.WAREHOUSE_RETURN_REASONS,
    ['ごみがいっぱい', 'リネンを取りにいく', '備品を取りにいく', '清掃員を下ろしにいく', 'その他']);
  assert.strictEqual(A.isWarehouseReturnReason_('ごみがいっぱい'), true);
  assert.strictEqual(A.isWarehouseReturnReason_('なにか'), false);
  assert.strictEqual(A.isWarehouseReturnReason_(''), false);
});
test('warehouseReturnCardText_：理由あり／その他＋メモ／理由なしは従来', function () {
  assert.strictEqual(A.warehouseReturnCardText_('リネンを取りにいく', ''), '倉庫に戻る（リネンを取りにいく）');
  assert.strictEqual(A.warehouseReturnCardText_('その他', '工具'), '倉庫に戻る（その他：工具）');
  assert.strictEqual(A.warehouseReturnCardText_('その他', ''), '倉庫に戻る（その他）');
  assert.strictEqual(A.warehouseReturnCardText_('', ''), '倉庫へ戻る（荷下ろし）');
});
test('applyWarehouseReturn_：理由あり→cardText 差し替え・preface 空・理由なしは不変', function () {
  var base = { kind: 'move', taskType: '移動', preface: 'ごみ下ろし', cardText: '倉庫へ戻る（荷下ろし）' };
  var out = A.applyWarehouseReturn_(base, 'ごみがいっぱい', '');
  assert.strictEqual(out.cardText, '倉庫に戻る（ごみがいっぱい）');
  assert.strictEqual(out.preface, '');
  assert.strictEqual(out.returnReason, 'ごみがいっぱい');
  assert.strictEqual(out.returnReasonMemo, '');
  // その他はメモを returnReasonMemo に
  var other = A.applyWarehouseReturn_(base, 'その他', '工具');
  assert.strictEqual(other.returnReasonMemo, '工具');
  // 理由なしは素通し（従来表示）
  assert.strictEqual(A.applyWarehouseReturn_(base, '', ''), base);
});
test('buildWarehouseReturnMovements_：Kind=倉庫に戻る・returnReason・その他は memo・source=manual', function () {
  var a = A.buildWarehouseReturnMovements_([], { returnReason: 'ごみがいっぱい', memo: 'x', vehicleOrDriver: 'ドライバーB' },
    { type: 'stop', ref: '車B|AM|1', sub: 2 });
  assert.strictEqual(a[0].kind, '倉庫に戻る');
  assert.strictEqual(a[0].returnReason, 'ごみがいっぱい');
  assert.strictEqual(a[0].memo, '');                 // その他以外はメモを入れない
  assert.strictEqual(a[0].vehicleOrDriver, 'ドライバーB');
  assert.strictEqual(a[0].anchorRef, '車B|AM|1');
  assert.strictEqual(a[0].source, 'manual');
  var b = A.buildWarehouseReturnMovements_([], { returnReason: 'その他', memo: '工具', vehicleOrDriver: 'D' }, { type: 'head', ref: '', sub: 1 });
  assert.strictEqual(b[0].returnReason, 'その他');
  assert.strictEqual(b[0].memo, '工具');             // その他はメモを入れる
});
test('applyReturnReason_：ref 一致の動きの理由を差し替え（その他以外はメモ空）', function () {
  var mv = [{ moveId: 'M9', kind: '倉庫に戻る', returnReason: 'ごみがいっぱい', memo: '', source: 'auto' }];
  var out = A.applyReturnReason_(mv, 'M9', 'その他', '買い出し');
  assert.strictEqual(out[0].returnReason, 'その他');
  assert.strictEqual(out[0].memo, '買い出し');
  assert.strictEqual(out[0].source, 'manual');
  var out2 = A.applyReturnReason_(mv, 'M9', 'リネンを取りにいく', '消える');
  assert.strictEqual(out2[0].memo, '');              // その他以外はメモを空に
});
test('buildVehicleTimeline_：倉庫に戻る＋理由 は cardText 上書き・preface 空、理由なしは従来', function () {
  var tl = A.buildVehicleTimeline_({
    vehicles: [{ vehicleId: '車B', driver: 'D' }],
    route: [{ vehicleId: '車B', slot: 'AM', stopSeq: 1, propertyName: 'B01' }],
    movements: [
      { moveId: 'R1', vehicleOrDriver: 'D', kind: '倉庫に戻る', returnReason: 'ごみがいっぱい', anchorType: 'stop', anchorRef: '車B|AM|1', anchorSub: 1 },
      { moveId: 'R2', vehicleOrDriver: 'D', kind: '倉庫に戻る', returnReason: '', memo: 'あとで', anchorType: 'stop', anchorRef: '車B|AM|1', anchorSub: 2 }
    ], legs: []
  });
  var items = tl[0].items;
  var r1 = items.filter(function (i) { return i.ref === 'R1'; })[0];
  var r2 = items.filter(function (i) { return i.ref === 'R2'; })[0];
  assert.strictEqual(r1.cardText, '倉庫に戻る（ごみがいっぱい）');
  assert.strictEqual(r1.preface, '');
  assert.strictEqual(r2.cardText, '倉庫へ戻る（荷下ろし）');   // 理由なしは従来
  assert.strictEqual(r2.preface, 'ごみ下ろし');
});

// idToken を毎回付ける／action=getOperatorCandidates／URL は <GAS_API_URL>?api=1／応答を解析
console.log('\nOperatorApi.getCandidates（フェイク fetch）');

function runFetchTests() {
  var origFetch = global.fetch;
  var captured = null;
  global.fetch = function (url, opts) {
    captured = { url: url, opts: opts };
    return Promise.resolve({
      ok: true,
      json: function () {
        return Promise.resolve({ ok: true, candidates: [
          { name: 'ドライバーA', canDrive: true,  canCleanHelp: true,  canOperate: true  },
          { name: '清掃員X',     canDrive: false, canCleanHelp: true,  canOperate: false }
        ]});
      }
    });
  };

  A.__test.setUseMock(false);
  A.__test.setCandidatesApi(true);
  A.__test.setApiUrl('https://example.test/exec');
  A.__test.setIdToken('TOKEN-ABC');

  return A.__test.OperatorApi.getCandidates().then(function (res) {
    test('POST 先は <GAS_API_URL>?api=1', function () {
      assert.strictEqual(captured.url, 'https://example.test/exec?api=1');
      assert.strictEqual(captured.opts.method, 'POST');
    });
    test('body に idToken と action=getOperatorCandidates が乗る（date は送らない）', function () {
      var body = JSON.parse(captured.opts.body);
      assert.strictEqual(body.idToken, 'TOKEN-ABC');
      assert.strictEqual(body.action, 'getOperatorCandidates');
      assert.ok(!('date' in body), '契約どおり date は送らない');
    });
    test('応答を candidatesFromApi_ で候補3種に正規化できる', function () {
      var c = A.candidatesFromApi_(res);
      assert.deepStrictEqual(c.driverCandidates, ['ドライバーA']);
      assert.deepStrictEqual(c.helperCandidates, ['ドライバーA', '清掃員X']);
      assert.deepStrictEqual(c.operatorCandidates, ['ドライバーA']);
    });
  }).then(function () {
    // 当日用の3保存系 API が、契約どおりの action と引数で POST されることを確かめる
    var cap2 = null;
    global.fetch = function (url, opts) {
      cap2 = { url: url, opts: opts };
      return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ ok: true }); } });
    };
    return A.__test.OperatorApi.saveAssignments('2026-12-09', [{ propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1 }], 'A5').then(function () {
      test('saveAssignments：action/date/rows/knownUpdatedAt/idToken が乗る', function () {
        var body = JSON.parse(cap2.opts.body);
        assert.strictEqual(cap2.url, 'https://example.test/exec?api=1');
        assert.strictEqual(body.action, 'saveAssignments');
        assert.strictEqual(body.date, '2026-12-09');
        assert.strictEqual(body.knownUpdatedAt, 'A5');
        assert.strictEqual(body.rows[0].staff, '清掃員X');
        assert.strictEqual(body.idToken, 'TOKEN-ABC');
      });
      return A.__test.OperatorApi.saveTransportLeg('2026-12-09', [{ legId: 'L1', cleaner: '清掃員Y', source: 'auto' }], 'G3');
    }).then(function () {
      test('saveTransportLeg：action/date/legs/knownUpdatedAt が乗る', function () {
        var body = JSON.parse(cap2.opts.body);
        assert.strictEqual(body.action, 'saveTransportLeg');
        assert.strictEqual(body.knownUpdatedAt, 'G3');
        assert.strictEqual(body.legs[0].legId, 'L1');
      });
      return A.__test.OperatorApi.getLegReorderCandidates('2026-12-09', [{ propertyName: 'A02', staff: '清掃員Y', order: 1 }]);
    }).then(function () {
      test('getLegReorderCandidates：action/date/assignments が乗る（読み取り）', function () {
        var body = JSON.parse(cap2.opts.body);
        assert.strictEqual(body.action, 'getLegReorderCandidates');
        assert.strictEqual(body.assignments[0].propertyName, 'A02');
      });
      return A.__test.OperatorApi.getTimelineInit('2026-12-09', null);
    }).then(function () {
      test('getTimelineInit：action=getOperatorTimelineInit/date が乗る（読み取り）', function () {
        var body = JSON.parse(cap2.opts.body);
        assert.strictEqual(body.action, 'getOperatorTimelineInit');
        assert.strictEqual(body.date, '2026-12-09');
      });
      return A.__test.OperatorApi.getAddCandidates('2026-12-09', '車A', null);
    }).then(function () {
      test('getAddCandidates：action=getOperatorAddCandidates/date/vehicleId が乗る（読み取り）', function () {
        var body = JSON.parse(cap2.opts.body);
        assert.strictEqual(body.action, 'getOperatorAddCandidates');
        assert.strictEqual(body.date, '2026-12-09');
        assert.strictEqual(body.vehicleId, '車A');
      });
      // 保存：saveTaskLink の movements にアンカー・source・returnReason が素通しで乗る（契約 §6）
      return A.__test.OperatorApi.saveTaskLink('2026-12-09', [], [], [{ moveId: 'M1', kind: '倉庫に戻る', status: '',
        anchorType: 'stop', anchorRef: '車A|AM|2', anchorSub: 1, source: 'manual', returnReason: 'ごみがいっぱい' }], 'T1');
    }).then(function () {
      test('saveTaskLink：movements に anchorType/anchorRef/anchorSub/source/returnReason が素通しで乗る', function () {
        var body = JSON.parse(cap2.opts.body);
        assert.strictEqual(body.action, 'saveTaskLink');
        assert.strictEqual(body.movements[0].anchorType, 'stop');
        assert.strictEqual(body.movements[0].anchorRef, '車A|AM|2');
        assert.strictEqual(body.movements[0].anchorSub, 1);
        assert.strictEqual(body.movements[0].source, 'manual');
        assert.strictEqual(body.movements[0].returnReason, 'ごみがいっぱい');
      });
    });
  }).then(function () {
    // fetch が失敗（例外）しても getCandidates は {ok:false} に落として予備（導出）へ回す
    global.fetch = function () { return Promise.reject(new Error('network')); };
    return A.__test.OperatorApi.getCandidates().then(function (res2) {
      test('fetch 失敗時は {ok:false}（→ ボード導出にフォールバック）', function () {
        assert.strictEqual(res2.ok, false);
      });
    });
  }).then(function () {
    global.fetch = origFetch;
  });
}

// モック経由：倉庫に戻る＋不正な理由は invalid_reason（契約 §4）。USE_MOCK 既定 true のうちに行う。
function mockReturnReasonTest() {
  return A.__test.OperatorApi.getBoard('2026-12-09').then(function () {
    return A.__test.OperatorApi.saveTaskLink('2026-12-09', [], [],
      [{ moveId: '', kind: '倉庫に戻る', status: '', returnReason: 'でたらめ理由' }], null);
  }).then(function (res) {
    test('倉庫に戻る＋5択外の理由は invalid_reason（モック）', function () {
      assert.strictEqual(res.ok, false);
      assert.strictEqual(res.error, 'invalid_reason');
    });
  });
}

mockReturnReasonTest().then(runFetchTests).then(function () {
  console.log('\n' + passed + ' 件 OK');
}).catch(function (e) {
  console.error('  ✗ フェイク fetch テストで例外'); console.error('    ' + (e && e.stack ? e.stack : e));
  process.exitCode = 1;
});
