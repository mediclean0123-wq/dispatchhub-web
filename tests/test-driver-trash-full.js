'use strict';

/**
 * driver-ops.js の「ゴミがいっぱい」トグル（段階3）のテスト。
 * 契約：dispatchhub docs/reports/2026-12-09-driver-trash-full-api-contract.md
 *   getMyDriverOps(date) → cars[].trashFull(boolean) / trashFullAt(string) を追加（後方互換）
 *   setTrashFull(date, full)  ※ドライバー経路は vehicleId を送らない
 *     → { ok:true, date, full, trashFullAt, affected }
 * 純関数・モック・実 API（fetch スタブ）を Node で検証する（web に実バックエンドは無い）。
 */

const assert = require('assert');
const {
  buildSetTrashFullRequest_, trashStateFromCars_, trashButtonView_, formatTrashAt_,
  trashErrorMessage_, normalizeBoard_, buildMockResponse_, makeMock_, makeApi_
} = require('../driver-ops.js');

let passed = 0;
const pending = [];
function test(name, fn) { pending.push({ name, fn }); }

function fetchStub(responses) {
  let i = 0;
  const fn = function (url, options) {
    fn.calls.push({ url: url, options: options, body: JSON.parse(options.body) });
    const r = responses[Math.min(i, responses.length - 1)]; i++;
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(r); } });
  };
  fn.calls = [];
  return fn;
}
function realApi(fetchFn) {
  return makeApi_({ useMock: false, fetchFn: fetchFn, apiUrl: 'https://example.test/exec', getIdToken: function () { return 'TOK123'; } });
}

console.log('\nリクエスト組み立て（契約の純関数）');
test('buildSetTrashFullRequest_：action/date/full/idToken・vehicleId は送らない', function () {
  var b = buildSetTrashFullRequest_('2026-12-09', true, 'TOK');
  assert.deepStrictEqual(b, { action: 'setTrashFull', date: '2026-12-09', full: true, idToken: 'TOK' });
  assert.ok(!('vehicleId' in b), 'ドライバー経路なので vehicleId は送らない');
});
test('buildSetTrashFullRequest_：full は真偽値へ正規化、date 空は空文字', function () {
  assert.strictEqual(buildSetTrashFullRequest_('', 0, 'T').full, false);
  assert.strictEqual(buildSetTrashFullRequest_('', 1, 'T').full, true);
  assert.strictEqual(buildSetTrashFullRequest_(null, false, 'T').date, '');
});

console.log('\ntrashStateFromCars_（cars[] を1つの状態に集約）');
test('どれかの車が満杯なら満杯・時刻は最新（最大）', function () {
  var s = trashStateFromCars_([
    { trashFull: false, trashFullAt: '' },
    { trashFull: true, trashFullAt: '2026-12-09T09:10:00+09:00' },
    { trashFull: true, trashFullAt: '2026-12-09T11:30:00+09:00' }
  ]);
  assert.strictEqual(s.full, true);
  assert.strictEqual(s.at, '2026-12-09T11:30:00+09:00');
});
test('満杯の車が無ければ空き・時刻は空', function () {
  var s = trashStateFromCars_([{ trashFull: false, trashFullAt: '' }]);
  assert.strictEqual(s.full, false);
  assert.strictEqual(s.at, '');
});
test('cars 無し／undefined でも落ちない', function () {
  assert.deepStrictEqual(trashStateFromCars_(), { full: false, at: '' });
  assert.deepStrictEqual(trashStateFromCars_([]), { full: false, at: '' });
});

console.log('\ntrashButtonView_（状態がひと目でわかる表示）');
test('満杯：on・赤クラス・空きに戻すラベル・aria-pressed=true', function () {
  var v = trashButtonView_({ full: true, at: 'x' });
  assert.strictEqual(v.on, true);
  assert.ok(/on/.test(v.cls));
  assert.ok(/満杯/.test(v.stateLabel));
  assert.strictEqual(v.pressed, 'true');
});
test('空き：off・空きラベル・aria-pressed=false', function () {
  var v = trashButtonView_({ full: false, at: '' });
  assert.strictEqual(v.on, false);
  assert.ok(!/\bon\b/.test(v.cls));
  assert.ok(/空き/.test(v.stateLabel));
  assert.strictEqual(v.pressed, 'false');
});

console.log('\nformatTrashAt_（ISO → HH:MM）');
test('ISO 時刻から HH:MM を取り出す／壊れた値は空', function () {
  assert.strictEqual(formatTrashAt_('2026-12-09T09:05:00+09:00'), '09:05');
  assert.strictEqual(formatTrashAt_(''), '');
  assert.strictEqual(formatTrashAt_(null), '');
  assert.strictEqual(formatTrashAt_('2026-12-09'), '');
});

console.log('\ntrashErrorMessage_（失敗の文言・秘密は出さない）');
test('エラー種別ごとの文言／既定は種別を括弧で添える', function () {
  assert.ok(/運転する車/.test(trashErrorMessage_({ ok: false, error: 'forbidden' })));
  assert.ok(/unauthorized/.test(trashErrorMessage_({ ok: false, error: 'unauthorized' })));
  assert.ok(/not_found|見つかりません/.test(trashErrorMessage_({ ok: false, error: 'not_found' })));
  assert.ok(/zzz/.test(trashErrorMessage_({ ok: false, error: 'zzz' })));
  // idToken などの秘密は出さない
  assert.ok(trashErrorMessage_({ ok: false, error: 'forbidden', idToken: 'SECRET' }).indexOf('SECRET') < 0);
});

console.log('\nnormalizeBoard_（trash/hasCar を足しても既存は不変）');
test('cars[].trashFull/trashFullAt を集約して trash に載せる', function () {
  var board = buildMockResponse_('linen');
  board.cars[0].trashFull = true;
  board.cars[0].trashFullAt = '2026-12-09T10:00:00+09:00';
  var v = normalizeBoard_(board);
  assert.strictEqual(v.trash.full, true);
  assert.strictEqual(v.trash.at, '2026-12-09T10:00:00+09:00');
  assert.strictEqual(v.hasCar, true);
});
test('trash フィールドが無い古い応答でも空き扱い・既存の instruction/timeline は不変', function () {
  var board = buildMockResponse_('linen');
  delete board.cars[0].trashFull;
  delete board.cars[0].trashFullAt;
  var v = normalizeBoard_(board);
  assert.deepStrictEqual(v.trash, { full: false, at: '' });
  // 既存の形（段階2まで）は変わらない
  assert.strictEqual(v.instruction.label, 'リネン搬入');
  assert.strictEqual(v.timeline.length, 5);
});
test('車が無ければ hasCar=false（トグルを出さない根拠）', function () {
  var v = normalizeBoard_({ ok: true, date: '2026-12-09' });
  assert.strictEqual(v.hasCar, false);
  assert.deepStrictEqual(v.trash, { full: false, at: '' });
});

console.log('\nモック経路（makeMock_.setTrashFull）');
test('setTrashFull：立てる→getMine に反映・応答は契約の形', async function () {
  var mock = makeMock_('linen');
  var api = makeApi_({ useMock: true, mock: mock });
  var before = normalizeBoard_(await api.getMine('2026-12-09'));
  assert.strictEqual(before.trash.full, false);
  var res = await api.setTrashFull('2026-12-09', true);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.full, true);
  assert.ok(res.trashFullAt && res.trashFullAt.length > 0);
  assert.ok(res.affected >= 1);
  var after = normalizeBoard_(await api.getMine('2026-12-09'));
  assert.strictEqual(after.trash.full, true);
  assert.strictEqual(after.trash.at, res.trashFullAt);
});
test('setTrashFull：下ろす→時刻は空・満杯でない', async function () {
  var api = makeApi_({ useMock: true, mock: makeMock_('linen') });
  await api.setTrashFull('2026-12-09', true);
  var res = await api.setTrashFull('2026-12-09', false);
  assert.strictEqual(res.full, false);
  assert.strictEqual(res.trashFullAt, '');
  var after = normalizeBoard_(await api.getMine('2026-12-09'));
  assert.strictEqual(after.trash.full, false);
});

console.log('\n実 API 経路（fetch スタブ）');
test('setTrashFull：?api=1 に POST、ボディに action/date/full/idToken（vehicleId 無し）', async function () {
  var f = fetchStub([{ ok: true, date: '2026-12-09', full: true, trashFullAt: '2026-12-09T10:00:00+09:00', affected: 1 }]);
  var res = await realApi(f).setTrashFull('2026-12-09', true);
  assert.ok(f.calls[0].url.indexOf('?api=1') > 0);
  assert.strictEqual(f.calls[0].options.method, 'POST');
  assert.deepStrictEqual(f.calls[0].body, { action: 'setTrashFull', date: '2026-12-09', full: true, idToken: 'TOK123' });
  assert.ok(!('vehicleId' in f.calls[0].body), 'ドライバー経路なので vehicleId は送らない');
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.trashFullAt, '2026-12-09T10:00:00+09:00');
});
test('setTrashFull：forbidden を返したらエラー文言が作れる', async function () {
  var f = fetchStub([{ ok: false, error: 'forbidden' }]);
  var res = await realApi(f).setTrashFull('2026-12-09', true);
  assert.strictEqual(res.ok, false);
  assert.ok(trashErrorMessage_(res).length > 0);
});

(async function () {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log('  ✓ ' + t.name); }
    catch (e) { console.error('  ✗ ' + t.name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed');
})();
