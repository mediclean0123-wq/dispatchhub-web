'use strict';

/**
 * オペレーター画面 段階T2（番号入力の下書き＋移動候補プール）のテスト。
 *  (A) 純関数：下書き columns[] の操作（押し出し式・別ドライバー移動）と、候補プールの
 *      距離並べ・エリア別まとめ・未反映件数。
 *  (B) 契約（実ファイル）：ドラッグのコードを削除した／ギャップは小さな「＋」だけ／番号入力・
 *      下書き帯・候補チップの UI 部品がある／新しい純関数を export している。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('operator.html'), 'utf8');
const htmlBoard = html + '\n/*--- operator-board.js（②は共通モジュールへ移設・段階3）---*/\n' + fs.readFileSync(require('./_webroot').webPath('operator-board.js'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', 'OperatorBoard', m[1])(mod, require('./_webroot').webRequire('operator-board.js'));
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// T2 のデモと同じ形の当日データ（車3台・清掃員3人・レッグ1本配置済み）
function sampleReal() {
  return {
    vehicles: [{ vehicleId: '車A', driver: 'ドライバーA' }, { vehicleId: '車B', driver: 'ドライバーB' }, { vehicleId: '車C', driver: 'ドライバーC' }],
    assignments: [
      { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1 },
      { propertyName: 'A02', uid: 'U2', staff: '清掃員Y', order: 1 },
      { propertyName: 'B01', uid: 'U3', staff: '清掃員Z', order: 1 },
      { propertyName: 'B02', uid: 'U4', staff: '清掃員Z', order: 2 },
      { propertyName: 'C01', uid: 'U5', staff: '清掃員Y', order: 2 },
      { propertyName: 'A03', uid: 'U6', staff: '清掃員Y', order: 3 }
    ],
    route: [
      { vehicleId: '車A', slot: 'AM', stopSeq: 1, propertyName: 'A01' },
      { vehicleId: '車A', slot: 'AM', stopSeq: 2, propertyName: 'A02' },
      { vehicleId: '車C', slot: 'PM', stopSeq: 1, propertyName: 'C01' }
    ],
    legs: [{ legId: 'L1', cleaner: '清掃員Y', fromPlace: 'A02', toPlace: 'C01', driver: 'ドライバーA', source: 'auto',
             anchorType: 'stop', anchorRef: '車A|AM|2', anchorSub: 1 }],
    movements: [{ moveId: 'MV1', vehicleOrDriver: 'ドライバーA', kind: 'リネン積込', propertyCode: 'A01',
                  anchorType: 'head', anchorRef: '', anchorSub: 1, source: 'auto' }]
  };
}
var GEO = [
  { name: 'A01', lat: 35.710, lng: 139.802, area: '墨田' }, { name: 'A02', lat: 35.712, lng: 139.806, area: '墨田' },
  { name: 'A03', lat: 35.700, lng: 139.812, area: '墨田' }, { name: 'B01', lat: 35.672, lng: 139.817, area: '江東' },
  { name: 'B02', lat: 35.669, lng: 139.823, area: '江東' }, { name: 'C01', lat: 35.714, lng: 139.780, area: '台東' }
];

console.log('\nT2-A1：距離（haversineKm_）');
test('同じ点は0・離れるほど大きい・座標欠けは null', function () {
  assert.strictEqual(Math.round(A.haversineKm_({ lat: 35, lng: 139 }, { lat: 35, lng: 139 })), 0);
  assert.ok(A.haversineKm_({ lat: 35, lng: 139 }, { lat: 35.5, lng: 139 }) > 50);
  assert.strictEqual(A.haversineKm_({ lat: 35, lng: 139 }, { lat: null, lng: 139 }), null);
  assert.strictEqual(A.haversineKm_(null, { lat: 1, lng: 1 }), null);
});

console.log('\nT2-A2：下書き columns[] を timeline から作る（停車は含めない）');
test('leg/move だけを列の順番配列にする・owner が付く', function () {
  var tl = A.buildVehicleTimeline_(sampleReal());
  var d = A.buildDraftFromTimeline_(tl);
  assert.deepStrictEqual(d.columns['車A'], ['move:MV1', 'leg:L1']);
  assert.deepStrictEqual(d.columns['車B'], []);
  assert.deepStrictEqual(d.columns['車C'], []);
  assert.strictEqual(d.items['leg:L1'].owner, '車A');
  assert.strictEqual(d.items['leg:L1'].kind, 'leg');
  assert.ok(Object.keys(d.items).every(function (k) { return d.items[k].kind !== 'stop'; }), '停車は入れない');
});

console.log('\nT2-A3：下書きの操作（押し出し式・番号並べ替え・別ドライバー移動）');
test('draftReorder_：列内で番号どおりに動くと間が1つずつずれる（入れ替えではない）', function () {
  var d = { order: ['車A'], columns: { '車A': ['a', 'b', 'c'] }, items: { a: { owner: '車A' }, b: { owner: '車A' }, c: { owner: '車A' } } };
  A.draftReorder_(d, '車A', 'a', 2);   // a を3番目へ
  assert.deepStrictEqual(d.columns['車A'], ['b', 'c', 'a']);
  A.draftReorder_(d, '車A', 'a', 0);   // a を1番目へ
  assert.deepStrictEqual(d.columns['車A'], ['a', 'b', 'c']);
});
test('draftPlace_（別ドライバー）：元の列から外れ（詰まる）、行き先の列に入り owner が変わる', function () {
  var tl = A.buildVehicleTimeline_(sampleReal());
  var d = A.buildDraftFromTimeline_(tl);
  A.draftPlace_(d, '車C', 'leg:L1', null, null);   // L1 を 車A → 車C の末尾へ
  assert.deepStrictEqual(d.columns['車A'], ['move:MV1']);   // 外れて詰まる
  assert.deepStrictEqual(d.columns['車C'], ['leg:L1']);
  assert.strictEqual(A.draftOwnerOf_(d, 'leg:L1'), '車C');
});
test('draftPlace_（新規候補）：items に登録して指定位置へ挿入', function () {
  var d = { order: ['車C'], columns: { '車C': [] }, items: {} };
  A.draftPlace_(d, '車C', 'cand:x', 0, { key: 'cand:x', kind: 'leg', owner: '車C', isNew: true });
  assert.deepStrictEqual(d.columns['車C'], ['cand:x']);
  assert.strictEqual(d.items['cand:x'].isNew, true);
});
test('draftRemoveKey_：どの列からも外す（候補に戻す＝詰め）', function () {
  var d = { columns: { '車A': ['a', 'b'] }, items: {} };
  A.draftRemoveKey_(d, 'a');
  assert.deepStrictEqual(d.columns['車A'], ['b']);
});

console.log('\nT2-A4：候補プール（配置済み/未配置・倉庫→最初の物件・エリアの純関数は保持）');
test('buildMovePool_：配置済みは leg:<id>、未配置は cand:<…>／倉庫→最初の物件も出る（T2c）', function () {
  var pool = A.buildMovePool_(sampleReal());
  var byKey = {}; pool.forEach(function (c) { byKey[c.key] = c; });
  assert.ok(byKey['leg:L1'], '配置済み L1 は leg:L1');
  assert.strictEqual(byKey['leg:L1'].placedDriver, 'ドライバーA');
  assert.ok(byKey['cand:清掃員Y|C01|A03'] && byKey['cand:清掃員Y|C01|A03'].isNew, '未配置 C01→A03');
  assert.ok(byKey['cand:清掃員Z|B01|B02'], '未配置 B01→B02');
  assert.ok(byKey['cand:清掃員Y|倉庫|A02'], 'T2c：倉庫→最初の物件（清掃員Y）');
  assert.ok(byKey['cand:清掃員Z|倉庫|B01'], 'T2c：倉庫→最初の物件（清掃員Z）');
});
// enrich/sort/group（エリア・近い順）は純関数として残すが、T2c の候補プール UI では使わない
// （清掃員ごと＝groupCandsByCleaner_ に置き換え。test-operator-carrier-t2b.js を参照）。
test('enrichPoolCand_：行き先のエリア・座標を添える', function () {
  var c = A.enrichPoolCand_({ key: 'k', fromPlace: 'A02', toPlace: 'C01' }, GEO);
  assert.strictEqual(c.area, '台東');            // 行き先 C01 のエリア
  assert.ok(c.from && c.from.lat === 35.712);
});
test('sortCandsByDistance_：直前の行き先（起点）から近い順・座標なしは末尾', function () {
  var pool = A.buildMovePool_(sampleReal()).map(function (c) { return A.enrichPoolCand_(c, GEO); });
  var sorted = A.sortCandsByDistance_(pool, A.geoOf_(GEO, 'C01'));   // 起点＝C01
  assert.strictEqual(sorted[0].fromPlace, 'C01');   // C01 発が最短（距離0）
  // 座標なしは末尾
  var withNo = sorted.concat([A.enrichPoolCand_({ key: 'z', fromPlace: '倉庫', toPlace: '倉庫' }, GEO)]);
  var s2 = A.sortCandsByDistance_(withNo, A.geoOf_(GEO, 'C01'));
  assert.strictEqual(s2[s2.length - 1].key, 'z');
});
test('groupCandsByArea_：エリア別にまとめ、近いエリアが上・未分類は最後', function () {
  var pool = A.buildMovePool_(sampleReal()).map(function (c) { return A.enrichPoolCand_(c, GEO); });
  var sorted = A.sortCandsByDistance_(pool, A.geoOf_(GEO, 'C01'));
  var groups = A.groupCandsByArea_(sorted);
  assert.deepStrictEqual(groups.map(function (g) { return g.area; }), ['墨田', '台東', '江東']);
  // 未分類（area 空）は最後
  var g2 = A.groupCandsByArea_([{ area: '' }, { area: '台東' }]);
  assert.strictEqual(g2[g2.length - 1].area, '');
});

console.log('\nT2-A5：未反映件数（draftDiff_）');
test('別ドライバー移動＋新規追加で件数が増え、破棄（基準へ戻す）で0', function () {
  var tl = A.buildVehicleTimeline_(sampleReal());
  var base = A.buildDraftFromTimeline_(tl);
  var d = A.cloneDraft_(base);
  assert.strictEqual(A.draftDiff_(d, base).count, 0);
  A.draftPlace_(d, '車C', 'leg:L1', null, null);                          // 移動（owner 変化）＝1
  A.draftPlace_(d, '車C', 'cand:新', null, { key: 'cand:新', kind: 'leg', owner: '車C', isNew: true }); // 新規＝1
  assert.strictEqual(A.draftDiff_(d, base).count, 2);
  var discarded = A.cloneDraft_(base);
  assert.strictEqual(A.draftDiff_(discarded, base).count, 0);
});

console.log('\nT2-B：実ファイルの契約（ドラッグ撤去・ギャップ＋・UI 部品・export）');
test('ドラッグ（車テーブル）のコードは削除した', function () {
  ['attachItemDrag_', 'attachColumnDrop_', 'tlApplyDrop', 'tlDropBeforeItem', 'tlDropAtEnd', 'commitReorderBoth_', 'openMoveTaskForm', 'openAddTaskSheet'].forEach(function (name) {
    assert.ok(html.indexOf(name) < 0, name + ' が残っている');
  });
  assert.ok(html.indexOf('S.drag') < 0, 'S.drag（車テーブルのドラッグ状態）が残っている');
  assert.ok(!/\.tl-item\.dragging/.test(html), '.tl-item.dragging の CSS が残っている');
});
test('ギャップは小さな「＋」だけ（A→B の候補プレビュー文・連結は出さない）', function () {
  assert.ok(html.indexOf('＋ ここに追加') < 0, '旧「＋ ここに追加」が残っている');
  assert.ok(html.indexOf('tl-conn-move') < 0, 'ギャップの移動プレビュー（tl-conn-move）が残っている');
  assert.ok(/className = 'tl-add-gap'; add\.textContent = '＋'/.test(htmlBoard), 'ギャップの「＋」ボタン');
});
test('番号入力・下書き帯・候補チップ/プールの UI 部品がある', function () {
  assert.ok(/class="tl-num"|className = 'tl-num'|\.tl-num\b/.test(htmlBoard), '順番の番号入力（tl-num）');
  assert.ok(htmlBoard.indexOf('id="draft-bar"') >= 0 && /\.draft-bar\b/.test(htmlBoard), '下書き帯（draft-bar）');
  assert.ok(/\.chip\b/.test(htmlBoard) && htmlBoard.indexOf('pool-pick') >= 0, 'エリアチップ＋候補（pool-pick）');
  assert.ok(htmlBoard.indexOf('function openMovePool_') >= 0, '候補プールを開く openMovePool_');
});
test('T2 の純関数を export している', function () {
  ['haversineKm_', 'geoOf_', 'buildDraftFromTimeline_', 'draftPlace_', 'draftReorder_', 'draftRemoveKey_',
   'draftOwnerOf_', 'buildMovePool_', 'enrichPoolCand_', 'sortCandsByDistance_', 'groupCandsByArea_', 'draftDiff_'
  ].forEach(function (fn) { assert.strictEqual(typeof A[fn], 'function', fn); });
});

console.log('\n' + passed + ' 件 OK');
