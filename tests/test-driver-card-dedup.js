'use strict';

/**
 * バッチD（ドライバー画面・web だけで直せる分）の純関数テスト。
 * - D-1: instructionCardLines_ … 「いまの指示」カードの本文と補助行を二重に出さない。
 *        cardText があるとき movement の旧「指示」文（detail）は出さない。停車のメモは残す。
 * - D-4: mapTargetProperty_ … 地図は「行き先の物件」を対象にする（出発地・倉庫ではない）。
 * 社内情報は入れない（清掃員1／物件A／倉庫）。
 */

const assert = require('assert');
const {
  instructionCardLines_, mapTargetProperty_, mapUrl_, normalizeBoard_
} = require('./_webroot').webRequire('driver-ops.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// 空でない preface/main/detail の中に同じ文字列が無い（＝二重表示していない）ことを確かめる。
function assertNoDuplicateLines(lines) {
  var vals = [lines.preface, lines.main, lines.detail]
    .map(function (s) { return String(s || '').replace(/\s+/g, ' ').trim(); })
    .filter(function (s) { return s !== ''; });
  var seen = {};
  vals.forEach(function (s) {
    assert.ok(!seen[s], '同じ文字列が2回出ている：' + s);
    seen[s] = true;
  });
}

console.log('\nD-1 instructionCardLines_（見出しと小行の二重表示を防ぐ）');

test('cardText（移動）があると旧「指示」文（detail）は出さない＝本文だけ', function () {
  var instr = { label: '物件へ移動', detail: '物件〔物件A〕へ移動', detailKind: 'instruction',
                taskType: '移動', preface: '', cardText: '「物件A」へ移動' };
  var lines = instructionCardLines_(instr);
  assert.strictEqual(lines.main, '「物件A」へ移動');
  assert.strictEqual(lines.detail, '');       // 重複する旧指示文は出さない
  assertNoDuplicateLines(lines);
});

test('cardText（搬入）＋前置きがあると preface と本文を出し、旧指示文は出さない', function () {
  var instr = { label: 'リネン搬入', detail: '物件〔物件A〕へリネンを搬入', detailKind: 'instruction',
                taskType: '搬入', preface: '倉庫でリネンを取る', cardText: '「物件A」へリネンを搬入' };
  var lines = instructionCardLines_(instr);
  assert.strictEqual(lines.preface, '倉庫でリネンを取る');
  assert.strictEqual(lines.main, '「物件A」へリネンを搬入');
  assert.strictEqual(lines.detail, '');
  assertNoDuplicateLines(lines);
});

test('「その他」（cardText 無効）は従来どおり label＋detail を出す（別内容で二重ではない）', function () {
  var instr = { label: '駐車対応', detail: '近くのコインパーキングへ移動して駐車', detailKind: 'instruction',
                taskType: 'その他', preface: '', cardText: '' };
  var lines = instructionCardLines_(instr);
  assert.strictEqual(lines.main, '駐車対応');
  assert.strictEqual(lines.detail, '近くのコインパーキングへ移動して駐車');
  assertNoDuplicateLines(lines);
});

test('停車のメモ（detailKind=memo）は cardText があっても残す（別内容のため）', function () {
  var instr = { label: '物件〔物件A〕', detail: '鍵は玄関前のボックス', detailKind: 'memo',
                taskType: '移動', preface: '', cardText: '「物件A」へ送る' };
  var lines = instructionCardLines_(instr);
  assert.strictEqual(lines.main, '「物件A」へ送る');
  assert.strictEqual(lines.detail, '鍵は玄関前のボックス');
  assertNoDuplicateLines(lines);
});

test('本文と detail がたまたま同じ文字列なら detail を落とす', function () {
  var lines = instructionCardLines_({ label: '物件〔物件A〕', detail: '物件〔物件A〕', detailKind: 'memo' });
  assert.strictEqual(lines.main, '物件〔物件A〕');
  assert.strictEqual(lines.detail, '');
  assertNoDuplicateLines(lines);
});

test('古い GAS（cardText 無し）は従来どおり label＋detail（二重でなければ両方出す）', function () {
  var instr = { label: '物件へ移動', detail: '物件〔物件A〕へ移動', detailKind: 'instruction' };
  var lines = instructionCardLines_(instr);
  assert.strictEqual(lines.main, '物件へ移動');
  assert.strictEqual(lines.detail, '物件〔物件A〕へ移動');
  assertNoDuplicateLines(lines);
});

test('instr が null でも落ちない', function () {
  assert.deepStrictEqual(instructionCardLines_(null), { preface: '', main: '', detail: '' });
});

test('normalizeBoard_ 経由（移動）でも二重表示にならない', function () {
  var board = { ok: true, date: '2026-12-10', driver: '清掃員1', cars: [{
    stops: [], movements: [{ taskKey: 'move:MV-1', kind: '物件へ移動', instruction: '物件〔物件A〕へ移動',
      propertyCode: '物件A', status: '指示済み', lat: 35.6, lng: 139.7, updatedAt: 'm1',
      taskType: '移動', preface: '', cardText: '「物件A」へ移動' }] }] };
  var instr = normalizeBoard_(board).instruction;
  var lines = instructionCardLines_(instr);
  assert.strictEqual(lines.detail, '');
  assertNoDuplicateLines(lines);
});

console.log('\nD-4 mapTargetProperty_（地図は行き先の物件を開く）');

test('指示の行き先 property をそのまま地図対象にする', function () {
  var prop = { nickname: '物件A', address: '東京都テスト1-2-3', lat: 35.6, lng: 139.7 };
  assert.strictEqual(mapTargetProperty_({ property: prop }), prop);
});

test('property が無ければ null（地図ボタンは出さない）', function () {
  assert.strictEqual(mapTargetProperty_({ property: null }), null);
  assert.strictEqual(mapTargetProperty_(null), null);
});

test('行き先の座標で地図 URL を作り、指示の mapUrl と一致する（行き先で一本化）', function () {
  var board = { ok: true, date: '2026-12-10', driver: '清掃員1', cars: [{
    stops: [{ taskKey: 'route:V1:AM:1', stopSeq: 1, propertyName: '物件A', status: '指示済み',
      property: { address: '東京都テスト1-2-3' }, lat: 35.123, lng: 139.456 }],
    movements: [] }] };
  var instr = normalizeBoard_(board).instruction;
  var url = mapUrl_(mapTargetProperty_(instr));
  assert.ok(url.indexOf('35.123') >= 0 && url.indexOf('139.456') >= 0, '行き先の座標を使う');
  assert.strictEqual(url, instr.mapUrl);
});

console.log('\n' + passed + ' passed');
