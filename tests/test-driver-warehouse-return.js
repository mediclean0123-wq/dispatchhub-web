'use strict';

/**
 * driver-ops.js の「倉庫に戻る」（ドライバー自身が押す）テスト。
 * 契約：dispatchhub（GAS）docs/reports/2026-12-10-driver-card-and-return.md §F
 *   driverReturnToWarehouse { date, reason, memo, vehicleId?, idToken }
 *     → 成功 { ok, date, vehicleId, moveId, kind:'倉庫に戻る', returnReason }
 *     → bad_reason / forbidden / ambiguous_vehicle(+vehicles) / bad_request / unauthorized / lock_timeout
 * web に実バックエンドは無いので、リクエスト組み立て・応答解釈は純関数で、
 * API 経路は fetch スタブ、挙動はモック（makeMock_）で検証する。
 */

const assert = require('assert');
const {
  WAREHOUSE_RETURN_REASONS, RETURN_REASON_VALUES,
  isReturnReason_, isReturnOtherReason_, buildReturnRequest_,
  isReturnAmbiguous_, returnAmbiguousVehicles_,
  returnSuccessMessage_, returnErrorMessage_,
  returnVehiclesOf_, mergeReturnVehicles_,
  normalizeBoard_, buildMockResponse_, makeMock_, makeApi_
} = require('./_webroot').webRequire('driver-ops.js');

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
  return makeApi_({ useMock: false, fetchFn: fetchFn, apiUrl: 'https://example.test/exec',
    getIdToken: function () { return 'TOK123'; } });
}

console.log('\n理由の5択（GAS の WAREHOUSE_RETURN_REASONS と同じ並び・同じ線上値）');
test('5択・並び・線上値が契約どおり', function () {
  assert.deepStrictEqual(RETURN_REASON_VALUES,
    ['ごみがいっぱい', 'リネンを取りにいく', '備品を取りにいく', '清掃員を下ろしにいく', 'その他']);
  assert.strictEqual(WAREHOUSE_RETURN_REASONS.length, 5);
});
test('ラベルは英語を主に日本語を添える（スタッフ向け文言）', function () {
  WAREHOUSE_RETURN_REASONS.forEach(function (r) {
    assert.ok(/[A-Za-z]/.test(r.label), '英語が含まれる: ' + r.label);
    assert.ok(r.label.indexOf(r.value) >= 0, '日本語（線上値）が添えられる: ' + r.label);
    assert.ok(r.label.indexOf(' / ') >= 0, '「英語 / 日本語」の形: ' + r.label);
  });
});
test('isReturnReason_：5択だけ真、空や未知は偽', function () {
  assert.strictEqual(isReturnReason_('ごみがいっぱい'), true);
  assert.strictEqual(isReturnReason_('その他'), true);
  assert.strictEqual(isReturnReason_(''), false);
  assert.strictEqual(isReturnReason_('倉庫で休憩'), false);
  assert.strictEqual(isReturnReason_(null), false);
  assert.strictEqual(isReturnReason_(undefined), false);
});
test('isReturnOtherReason_：その他だけ真', function () {
  assert.strictEqual(isReturnOtherReason_('その他'), true);
  assert.strictEqual(isReturnOtherReason_('ごみがいっぱい'), false);
  assert.strictEqual(isReturnOtherReason_(''), false);
});

console.log('\nリクエスト組み立て（buildReturnRequest_）');
test('action/date/reason/memo/idToken が乗る', function () {
  var b = buildReturnRequest_({ date: '2026-12-10', reason: 'ごみがいっぱい', memo: '' }, 'TOK');
  assert.strictEqual(b.action, 'driverReturnToWarehouse');
  assert.strictEqual(b.date, '2026-12-10');
  assert.strictEqual(b.reason, 'ごみがいっぱい');
  assert.strictEqual(b.memo, '');
  assert.strictEqual(b.idToken, 'TOK');
});
test('vehicleId 指定ありなら乗る', function () {
  var b = buildReturnRequest_({ date: 'D', reason: 'その他', memo: '買い出し', vehicleId: 'V01' }, 'TOK');
  assert.strictEqual(b.vehicleId, 'V01');
  assert.strictEqual(b.memo, '買い出し');
});
test('vehicleId 省略（空/未指定）ならキーごと落とす（1台なら GAS が自動選択）', function () {
  assert.ok(!('vehicleId' in buildReturnRequest_({ date: 'D', reason: 'その他' }, 'TOK')));
  assert.ok(!('vehicleId' in buildReturnRequest_({ date: 'D', reason: 'その他', vehicleId: '' }, 'TOK')));
  assert.ok(!('vehicleId' in buildReturnRequest_({ date: 'D', reason: 'その他', vehicleId: null }, 'TOK')));
});

console.log('\n応答解釈（成功・エラー・ambiguous）');
test('returnSuccessMessage_：英語主・日本語添え・理由を括弧で添える', function () {
  var m = returnSuccessMessage_({ ok: true, returnReason: 'ごみがいっぱい' });
  assert.ok(/Return to warehouse/.test(m));
  assert.ok(/倉庫に戻る/.test(m));
  assert.ok(m.indexOf('ごみがいっぱい') >= 0);
  // 理由が無くても落ちない
  assert.ok(returnSuccessMessage_({ ok: true }).length > 0);
});
test('returnErrorMessage_：種別ごとに英語主・日本語添え', function () {
  assert.ok(/reason/i.test(returnErrorMessage_({ ok: false, error: 'bad_reason' })));
  assert.ok(/理由/.test(returnErrorMessage_({ ok: false, error: 'bad_reason' })));
  assert.ok(/driver/i.test(returnErrorMessage_({ ok: false, error: 'forbidden' })));
  assert.ok(/運転者/.test(returnErrorMessage_({ ok: false, error: 'forbidden' })));
  assert.ok(/vehicle/i.test(returnErrorMessage_({ ok: false, error: 'ambiguous_vehicle' })));
  assert.ok(/車/.test(returnErrorMessage_({ ok: false, error: 'ambiguous_vehicle' })));
  assert.ok(/bad_request/.test(returnErrorMessage_({ ok: false, error: 'bad_request' })));
  assert.ok(/unauthorized/.test(returnErrorMessage_({ ok: false, error: 'unauthorized' })));
  assert.ok(/try again/i.test(returnErrorMessage_({ ok: false, error: 'lock_timeout' })));
  assert.ok(/zzz/.test(returnErrorMessage_({ ok: false, error: 'zzz' })));   // 既定は種別を添える
});
test('returnErrorMessage_：idToken などの秘密は出さない', function () {
  var m = returnErrorMessage_({ ok: false, error: 'unauthorized', idToken: 'SECRET' });
  assert.ok(m.indexOf('SECRET') < 0);
});
test('isReturnAmbiguous_ / returnAmbiguousVehicles_', function () {
  assert.strictEqual(isReturnAmbiguous_({ ok: false, error: 'ambiguous_vehicle', vehicles: ['V01', 'V02'] }), true);
  assert.strictEqual(isReturnAmbiguous_({ ok: false, error: 'forbidden' }), false);
  assert.strictEqual(isReturnAmbiguous_({ ok: true }), false);
  assert.deepStrictEqual(returnAmbiguousVehicles_({ vehicles: ['V01', 'V02'] }), ['V01', 'V02']);
  assert.deepStrictEqual(returnAmbiguousVehicles_({}), []);
});

console.log('\n車の一覧（returnVehiclesOf_・normalizeBoard_.vehicles・mergeReturnVehicles_）');
test('returnVehiclesOf_：cars → {vehicleId, vehicleName}（重複 id は1つに）', function () {
  var vs = returnVehiclesOf_({ cars: [
    { vehicleId: 'V01', vehicleName: '車A' },
    { vehicleId: 'V02', vehicleName: '車B' },
    { vehicleId: 'V01', vehicleName: '車A' }
  ] });
  assert.deepStrictEqual(vs, [{ vehicleId: 'V01', vehicleName: '車A' }, { vehicleId: 'V02', vehicleName: '車B' }]);
  assert.deepStrictEqual(returnVehiclesOf_({}), []);
  assert.deepStrictEqual(returnVehiclesOf_(null), []);
});
test('normalizeBoard_ の view に vehicles が付く（1台のモック）', function () {
  var v = normalizeBoard_(buildMockResponse_('linen'));
  assert.deepStrictEqual(v.vehicles, [{ vehicleId: 'V01', vehicleName: '車A' }]);
});
test('twocars モック：2台・各車に停車1件・vehicles は2台', function () {
  var board = buildMockResponse_('twocars');
  assert.strictEqual(board.cars.length, 2);
  var v = normalizeBoard_(board);
  assert.deepStrictEqual(v.vehicles.map(function (c) { return c.vehicleId; }), ['V01', 'V02']);
});
test('mergeReturnVehicles_：ambiguous の id 配列にボードの車名を補完', function () {
  var merged = mergeReturnVehicles_(['V01', 'V02'], [{ vehicleId: 'V01', vehicleName: '車A' }]);
  assert.deepStrictEqual(merged,
    [{ vehicleId: 'V01', vehicleName: '車A' }, { vehicleId: 'V02', vehicleName: '' }]);
});

console.log('\nモック経路（makeMock_.returnToWarehouse）');
test('成功：movements に「倉庫に戻る」を1件足し、既存の停車は消さない', async function () {
  var mock = makeMock_('linen');
  var api = makeApi_({ useMock: true, mock: mock });
  var before = await api.getMine('2026-12-10');
  var stopsBefore = before.cars[0].stops.length;
  var movesBefore = before.cars[0].movements.length;
  var res = await api.returnToWarehouse({ date: '2026-12-10', reason: 'ごみがいっぱい', memo: '' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.kind, '倉庫に戻る');
  assert.strictEqual(res.returnReason, 'ごみがいっぱい');
  assert.strictEqual(res.vehicleId, 'V01');       // 1台なので自動選択
  assert.ok(res.moveId);
  var after = await api.getMine('2026-12-10');
  assert.strictEqual(after.cars[0].stops.length, stopsBefore, '停車は消さない（既存行は不変）');
  assert.strictEqual(after.cars[0].movements.length, movesBefore + 1, '動きが1件増える');
  var added = after.cars[0].movements[after.cars[0].movements.length - 1];
  assert.strictEqual(added.kind, '倉庫に戻る');
  assert.ok(added.cardText.indexOf('ごみがいっぱい') >= 0);
});
test('追記後、normalizeBoard_ のタイムライン末尾に「倉庫に戻る」が出る', async function () {
  var mock = makeMock_('linen');
  var api = makeApi_({ useMock: true, mock: mock });
  await api.returnToWarehouse({ date: 'D', reason: 'リネンを取りにいく', memo: '' });
  var v = normalizeBoard_(await api.getMine('D'));
  var last = v.timeline[v.timeline.length - 1];
  assert.strictEqual(last.type, 'move');
  assert.strictEqual(last.kind, '倉庫に戻る');
});
test('bad_reason：5択にない理由は弾く（追記しない）', async function () {
  var mock = makeMock_('linen');
  var api = makeApi_({ useMock: true, mock: mock });
  var res = await api.returnToWarehouse({ date: 'D', reason: '倉庫で休憩', memo: '' });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error, 'bad_reason');
  var v = normalizeBoard_(await api.getMine('D'));
  assert.ok(!v.timeline.some(function (t) { return t.kind === '倉庫に戻る'; }), '弾いた分は追記されない');
});
test('ambiguous_vehicle：2台で vehicleId 省略 → 候補を返す（追記しない）', async function () {
  var mock = makeMock_('twocars');
  var api = makeApi_({ useMock: true, mock: mock });
  var res = await api.returnToWarehouse({ date: 'D', reason: 'ごみがいっぱい', memo: '' });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error, 'ambiguous_vehicle');
  assert.deepStrictEqual(res.vehicles, ['V01', 'V02']);
});
test('2台でも vehicleId を付ければ、その車に追記して成功', async function () {
  var mock = makeMock_('twocars');
  var api = makeApi_({ useMock: true, mock: mock });
  var res = await api.returnToWarehouse({ date: 'D', reason: 'ごみがいっぱい', memo: '', vehicleId: 'V02' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.vehicleId, 'V02');
  var after = await api.getMine('D');
  var carV02 = after.cars.filter(function (c) { return c.vehicleId === 'V02'; })[0];
  assert.strictEqual(carV02.movements.length, 1);
  assert.strictEqual(carV02.movements[0].kind, '倉庫に戻る');
});
test('forbidden：自分の車でない vehicleId は弾く', async function () {
  var mock = makeMock_('twocars');
  var api = makeApi_({ useMock: true, mock: mock });
  var res = await api.returnToWarehouse({ date: 'D', reason: 'ごみがいっぱい', memo: '', vehicleId: 'V99' });
  assert.strictEqual(res.ok, false);
  assert.strictEqual(res.error, 'forbidden');
});

console.log('\n実 API 経路（fetch スタブ）');
test('returnToWarehouse：?api=1 に POST、ボディが契約どおり（vehicleId なし）', async function () {
  var f = fetchStub([{ ok: true, date: '2026-12-10', vehicleId: 'V01', moveId: 'MV-1', kind: '倉庫に戻る', returnReason: 'ごみがいっぱい' }]);
  var res = await realApi(f).returnToWarehouse({ date: '2026-12-10', reason: 'ごみがいっぱい', memo: '' });
  assert.ok(f.calls[0].url.indexOf('?api=1') > 0);
  assert.strictEqual(f.calls[0].options.method, 'POST');
  assert.deepStrictEqual(f.calls[0].body, {
    action: 'driverReturnToWarehouse', date: '2026-12-10', reason: 'ごみがいっぱい', memo: '', idToken: 'TOK123'
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.returnReason, 'ごみがいっぱい');
});
test('returnToWarehouse：vehicleId 付きなら body に乗る（その他はメモも）', async function () {
  var f = fetchStub([{ ok: true, vehicleId: 'V02', returnReason: 'その他' }]);
  await realApi(f).returnToWarehouse({ date: 'D', reason: 'その他', memo: '買い出し', vehicleId: 'V02' });
  assert.strictEqual(f.calls[0].body.vehicleId, 'V02');
  assert.strictEqual(f.calls[0].body.memo, '買い出し');
  assert.strictEqual(f.calls[0].body.reason, 'その他');
});
test('ambiguous_vehicle 応答：車を選んで vehicleId を付けて再送', async function () {
  var f = fetchStub([
    { ok: false, error: 'ambiguous_vehicle', vehicles: ['V01', 'V02'] },
    { ok: true, vehicleId: 'V01', returnReason: 'ごみがいっぱい' }
  ]);
  var api = realApi(f);
  var r1 = await api.returnToWarehouse({ date: 'D', reason: 'ごみがいっぱい', memo: '' });
  assert.strictEqual(isReturnAmbiguous_(r1), true);
  var choices = mergeReturnVehicles_(returnAmbiguousVehicles_(r1), []);
  var r2 = await api.returnToWarehouse({ date: 'D', reason: 'ごみがいっぱい', memo: '', vehicleId: choices[0].vehicleId });
  assert.strictEqual(r2.ok, true);
  assert.ok(!('vehicleId' in f.calls[0].body), '1回目は vehicleId 省略');
  assert.strictEqual(f.calls[1].body.vehicleId, 'V01', '2回目は選んだ車を付ける');
});

(async function () {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log('  ✓ ' + t.name); }
    catch (e) { console.error('  ✗ ' + t.name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed');
})();
