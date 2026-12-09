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

runFetchTests().then(function () {
  console.log('\n' + passed + ' 件 OK');
}).catch(function (e) {
  console.error('  ✗ フェイク fetch テストで例外'); console.error('    ' + (e && e.stack ? e.stack : e));
  process.exitCode = 1;
});
